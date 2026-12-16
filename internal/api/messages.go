package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

type message struct {
	ID              string    `json:"id"`
	ChannelID       string    `json:"channel_id"`
	AuthorID        string    `json:"author_id"`
	Seq             int64     `json:"seq"`
	ClientMessageID string    `json:"client_message_id"`
	Text            string    `json:"text"`
	CreatedAt       time.Time `json:"created_at"`
}

const messageColumns = "id, channel_id, author_id, seq, client_message_id, body, created_at"

func readMessage(row pgx.Row) (message, error) {
	var m message
	err := row.Scan(&m.ID, &m.ChannelID, &m.AuthorID, &m.Seq, &m.ClientMessageID, &m.Text, &m.CreatedAt)
	m.CreatedAt = m.CreatedAt.UTC()
	return m, err
}

func (s *Server) listMessages(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	after, before := query.Get("after_seq"), query.Get("before_seq")
	args := []any{id, current.User.ID}
	filter, order := "", "DESC"
	if after != "" || before != "" {
		value := before
		if after != "" {
			value, filter, order = after, " AND seq > $3", "ASC"
		} else {
			filter = " AND seq < $3"
		}
		cursor, err := strconv.ParseInt(value, 10, 64)
		if err != nil || cursor < 0 || (after != "" && before != "") {
			// Preserve channel_not_found precedence even for malformed cursors.
			err = s.canAccessChannel(r.Context(), id, current.User.ID, "text")
			switch {
			case errors.Is(err, pgx.ErrNoRows):
				fail(w, http.StatusNotFound, "channel_not_found")
			case err != nil:
				s.databaseError(w, r, err)
			default:
				fail(w, http.StatusBadRequest, "invalid_cursor")
			}
			return
		}
		args = append(args, cursor)
	}

	// One snapshot for visibility and history. An accessible empty page gives
	// one NULL row via LEFT JOIN. A missing or hidden channel gives no rows.
	rows, err := s.db.Query(r.Context(), `
        SELECT page.* FROM server_channels c
        JOIN member_access m ON m.space_id=c.space_id
        LEFT JOIN LATERAL (
            SELECT `+messageColumns+` FROM messages
            WHERE channel_id=c.id`+filter+`
            ORDER BY seq `+order+` LIMIT 100
        ) page ON true
        WHERE c.id=$1 AND c.kind='text' AND m.user_id=$2 AND `+channelAccess+`
        ORDER BY page.seq`, args...)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (message, error) {
		if row.RawValues()[0] == nil {
			return message{}, nil
		}
		return readMessage(row)
	})
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if len(items) == 0 {
		fail(w, http.StatusNotFound, "channel_not_found")
		return
	}
	if items[0].ID == "" {
		items = items[:0]
	}
	reply(w, http.StatusOK, items)
}

func (s *Server) createMessage(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var input struct {
		ClientMessageID string `json:"client_message_id"`
		Text            string `json:"text"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if !validUUID(input.ClientMessageID) || !validText(input.Text, 2000) {
		fail(w, http.StatusBadRequest, "invalid_message")
		return
	}
	m, created, err := s.AppendMessage(r.Context(), appendCommand{ChannelID: id, AuthorID: current.User.ID, ClientMessageID: input.ClientMessageID, Text: input.Text})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		fail(w, http.StatusNotFound, "channel_not_found")
	case errors.Is(err, errSendDenied):
		fail(w, http.StatusForbidden, "send_denied")
	case errors.Is(err, errSlowMode):
		fail(w, http.StatusTooManyRequests, "slow_mode")
	case errors.Is(err, errMessageIDReused):
		fail(w, http.StatusConflict, "message_id_reused")
	case err != nil:
		s.databaseError(w, r, err)
	case created:
		reply(w, http.StatusCreated, m)
	default:
		reply(w, http.StatusOK, m)
	}
}

type appendCommand struct {
	ChannelID, AuthorID, ClientMessageID, Text string
}

var errSendDenied = errors.New("role cannot send messages")
var errSlowMode = errors.New("slow mode")
var errMessageIDReused = errors.New("message id reused")

// AppendMessage returns the committed message and whether this call created it.
// A retry after an uncertain commit must keep the original client message ID.
func (s *Server) AppendMessage(ctx context.Context, input appendCommand) (message, bool, error) {
	id := input.ChannelID
	tx, err := begin(ctx, s.db)
	if err != nil {
		return message{}, false, err
	}
	defer rollback(tx)
	var slowMode int
	var canSend bool
	err = tx.QueryRow(ctx, `
		SELECT c.slow_mode_seconds,m.can_send
		FROM server_channels c JOIN member_access m ON m.space_id=c.space_id
		WHERE c.id=$1 AND c.kind='text' AND m.user_id=$2 AND `+channelAccess+` FOR UPDATE OF c`,
		id, input.AuthorID).Scan(&slowMode, &canSend)
	if err != nil {
		return message{}, false, err
	}
	// Use a fresh snapshot after acquiring the lock to see concurrent retries.
	existing, err := readMessage(tx.QueryRow(ctx, "SELECT "+messageColumns+
		" FROM messages WHERE channel_id=$1 AND author_id=$2 AND client_message_id=$3",
		id, input.AuthorID, input.ClientMessageID))
	if err == nil {
		if existing.Text != input.Text {
			return message{}, false, errMessageIDReused
		}
		return existing, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return message{}, false, err
	}
	if !canSend {
		return message{}, false, errSendDenied
	}
	// Check after deduplication while holding the channel lock across replicas.
	if slowMode > 0 {
		var limited bool
		err = tx.QueryRow(ctx, `
			SELECT EXISTS (SELECT 1 FROM messages WHERE channel_id=$1 AND author_id=$2
			AND created_at > statement_timestamp() - make_interval(secs => $3))`, id, input.AuthorID, slowMode).Scan(&limited)
		if err != nil {
			return message{}, false, err
		}
		if limited {
			return message{}, false, errSlowMode
		}
	}
	// Allocate the sequence, insert and notify in one round trip. PostgreSQL
	// publishes the notification only when the transaction commits.
	created, err := readMessage(tx.QueryRow(ctx, `
        WITH advanced AS (
            UPDATE server_channels SET last_seq=last_seq+1 WHERE id=$1
            RETURNING id,last_seq
        ), inserted AS (
            INSERT INTO messages (channel_id,author_id,seq,client_message_id,body,created_at)
            SELECT id,$2,last_seq,$3,$4,statement_timestamp() FROM advanced
            RETURNING `+messageColumns+`
        )
        SELECT inserted.* FROM inserted
        CROSS JOIN LATERAL pg_notify('spacevoice_events',
            'message:'||inserted.channel_id::text||':'||inserted.id::text)`,
		id, input.AuthorID, input.ClientMessageID, input.Text))
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		return message{}, false, err
	}
	return created, true, nil
}
