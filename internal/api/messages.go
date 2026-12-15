package api

import (
	"context"
	"errors"
	"net/http"
	"slices"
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

func (s *Server) requireChannel(w http.ResponseWriter, r *http.Request, id, userID, kind string) bool {
	err := s.canAccessChannel(r.Context(), id, userID, kind)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "channel_not_found")
	} else if err != nil {
		s.databaseError(w, r, err)
	}
	return err == nil
}

func (s *Server) listMessages(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireChannel(w, r, id, current.User.ID, "text") {
		return
	}
	query := r.URL.Query()
	after := query.Get("after_seq")
	before := query.Get("before_seq")
	if after != "" && before != "" {
		fail(w, http.StatusBadRequest, "invalid_cursor")
		return
	}
	// Read history and check membership against the same snapshot in case
	// access changed after requireChannel.
	sql := "SELECT " + messageColumns + ` FROM messages WHERE channel_id=$1 AND EXISTS (
		SELECT 1 FROM server_channels c JOIN space_members m ON m.space_id=c.space_id
		WHERE c.id=$1 AND m.user_id=$2 AND ` + channelAccess + ")"
	args := []any{id, current.User.ID}
	if after != "" || before != "" {
		cursorText := after
		if before != "" {
			cursorText = before
		}
		cursor, err := strconv.ParseInt(cursorText, 10, 64)
		if err != nil || cursor < 0 {
			fail(w, http.StatusBadRequest, "invalid_cursor")
			return
		}
		args = append(args, cursor)
		if after != "" {
			sql += " AND seq > $3"
		} else {
			sql += " AND seq < $3"
		}
	}
	if after != "" {
		sql += " ORDER BY seq ASC LIMIT 100"
	} else {
		sql += " ORDER BY seq DESC LIMIT 100"
	}
	rows, err := s.db.Query(r.Context(), sql, args...)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (message, error) { return readMessage(row) })
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if after == "" {
		slices.Reverse(items)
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
	var lastSeq int64
	var slowMode int
	var canSend bool
	err = tx.QueryRow(ctx, `
		SELECT c.last_seq,c.slow_mode_seconds,COALESCE(sr.can_send,true)
		FROM server_channels c JOIN space_members m ON m.space_id=c.space_id
		LEFT JOIN space_roles sr ON sr.space_id=m.space_id AND sr.id=m.role_id
		WHERE c.id=$1 AND c.kind='text' AND m.user_id=$2 AND `+channelAccess+` FOR UPDATE OF c`,
		id, input.AuthorID).Scan(&lastSeq, &slowMode, &canSend)
	if err != nil {
		return message{}, false, err
	}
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
	nextSeq := lastSeq + 1
	created, err := readMessage(tx.QueryRow(ctx, `
		INSERT INTO messages (channel_id, author_id, seq, client_message_id, body, created_at)
		VALUES ($1, $2, $3, $4, $5, statement_timestamp()) RETURNING `+messageColumns,
		id, input.AuthorID, nextSeq, input.ClientMessageID, input.Text))
	if err == nil {
		_, err = tx.Exec(ctx, "UPDATE server_channels SET last_seq=$2 WHERE id=$1", id, nextSeq)
	}
	if err == nil {
		_, err = tx.Exec(ctx, "SELECT pg_notify('spacevoice_events', $1)", "message:"+id+":"+created.ID)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		return message{}, false, err
	}
	return created, true, nil
}
