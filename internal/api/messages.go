package api

import (
	"context"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

type message struct {
	Pinned          bool              `json:"pinned,omitempty"`
	Revision        int64             `json:"revision"`
	Edited          bool              `json:"edited,omitempty"`
	Deleted         bool              `json:"deleted,omitempty"`
	Reactions       map[string]string `json:"reactions,omitempty"`
	ReplyTo         string            `json:"reply_to,omitempty"`
	Quote           json.RawMessage   `json:"quote,omitempty"`
	ForwardedFrom   string            `json:"-"`
	ForwardedAuthor string            `json:"forwarded_author,omitempty"`
	FileName        string            `json:"file_name,omitempty"`
	FileSize        int               `json:"file_size,omitempty"`
	ID              string            `json:"id"`
	ChannelID       string            `json:"channel_id"`
	AuthorID        string            `json:"author_id"`
	Seq             int64             `json:"seq"`
	ClientMessageID string            `json:"client_message_id"`
	Text            string            `json:"text"`
	CreatedAt       time.Time         `json:"created_at"`
}

const messageColumns = `id, channel_id, author_id, seq, client_message_id, body, created_at,
 COALESCE(file_name,''), COALESCE(octet_length(file_data),0),revision,edited,deleted,reactions,
 COALESCE(reply_to::text,''), (SELECT json_build_object('author_id',q.author_id,'text',left(coalesce(nullif(q.body,''),q.file_name,''),160),'deleted',q.deleted,'revision',q.revision)
 FROM messages q WHERE q.id=messages.reply_to),COALESCE(forwarded_from::text,''),COALESCE(forwarded_author,''),pinned`

func readMessage(row pgx.Row) (message, error) {
	var m message
	err := row.Scan(&m.ID, &m.ChannelID, &m.AuthorID, &m.Seq, &m.ClientMessageID, &m.Text, &m.CreatedAt, &m.FileName, &m.FileSize, &m.Revision, &m.Edited, &m.Deleted, &m.Reactions, &m.ReplyTo, &m.Quote, &m.ForwardedFrom, &m.ForwardedAuthor, &m.Pinned)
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

	if query.Get("pinned") == "1" {
		filter += " AND pinned AND NOT deleted"
	}
	if q := query.Get("q"); q != "" {
		if len(q) > 8000 {
			fail(w, 400, "invalid_message")
			return
		}
		args = append(args, q)
		filter += " AND NOT deleted AND strpos(lower(body || ' ' || coalesce(file_name,'')),lower($" + strconv.Itoa(len(args)) + "::text))>0"
	}
	// On resubscribe refresh edits and reactions in the already cached range.
	if query.Get("changes") == "1" && after != "" {
		filter += " AND (revision>1 OR reply_to IS NOT NULL)"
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
	input := appendCommand{ChannelID: id, AuthorID: current.User.ID}
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media == "multipart/form-data" {
		if !readAttachment(w, r, &input) {
			return
		}
	} else {
		var payload struct {
			ReplyTo         string `json:"reply_to"`
			ForwardID       string `json:"forward_id"`
			ClientMessageID string `json:"client_message_id"`
			Text            string `json:"text"`
		}
		if !readJSON(w, r, &payload) {
			return
		}
		input.ReplyTo, input.ForwardID = payload.ReplyTo, payload.ForwardID
		input.ClientMessageID, input.Text = payload.ClientMessageID, payload.Text
	}
	validBody := validText(input.Text, 2000) || (input.Text == "" && input.Name != "")
	if input.ForwardID != "" {
		validBody = validUUID(input.ForwardID) && input.Text == "" && input.ReplyTo == ""
	}
	if !validUUID(input.ClientMessageID) || !validBody || (input.ReplyTo != "" && !validUUID(input.ReplyTo)) {
		fail(w, http.StatusBadRequest, "invalid_message")
		return
	}
	m, created, err := s.AppendMessage(r.Context(), input)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		fail(w, http.StatusNotFound, "channel_not_found")
	case errors.Is(err, errMissingSource):
		fail(w, 404, "message_not_found")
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
	ReplyTo, ForwardID                               string
	ChannelID, AuthorID, ClientMessageID, Text, Name string
	Data                                             []byte
}

var errMissingSource = errors.New("source message unavailable")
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
		if existing.ReplyTo != input.ReplyTo || existing.ForwardedFrom != input.ForwardID {
			return message{}, false, errMessageIDReused
		}
		if input.ForwardID != "" {
			return existing, false, nil
		}
		if existing.Text != input.Text || existing.FileName != input.Name || existing.FileSize != len(input.Data) {
			return message{}, false, errMessageIDReused
		}
		if input.Name != "" {
			var same bool
			if err := tx.QueryRow(ctx, "SELECT file_data=$2 FROM messages WHERE id=$1", existing.ID, input.Data).Scan(&same); err != nil {
				return message{}, false, err
			}
			if !same {
				return message{}, false, errMessageIDReused
			}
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
	var forwardedAuthor string
	if input.ReplyTo != "" {
		var found string
		err = tx.QueryRow(ctx, "SELECT id FROM messages WHERE id=$1 AND channel_id=$2 AND NOT deleted FOR SHARE", input.ReplyTo, id).Scan(&found)
	} else if input.ForwardID != "" {
		// Lock the source while copying. Only forward from a visible channel in this space.
		err = tx.QueryRow(ctx, `SELECT msg.body,coalesce(msg.file_name,''),coalesce(msg.forwarded_author,u.display_name)
  FROM messages msg JOIN users u ON u.id=msg.author_id
  JOIN server_channels c ON c.id=msg.channel_id
  JOIN member_access m ON m.space_id=c.space_id
  WHERE msg.id=$1 AND NOT msg.deleted AND m.user_id=$2
  AND c.space_id=(SELECT space_id FROM server_channels WHERE id=$3) AND `+channelAccess+` FOR SHARE OF msg`, input.ForwardID, input.AuthorID, id).Scan(&input.Text, &input.Name, &forwardedAuthor)
	}
	if input.ReplyTo != "" || input.ForwardID != "" {
		if errors.Is(err, pgx.ErrNoRows) {
			return message{}, false, errMissingSource
		}
		if err != nil {
			return message{}, false, err
		}
	}
	// Allocate the sequence, insert and notify in one round trip. PostgreSQL
	// publishes the notification only when the transaction commits.
	created, err := readMessage(tx.QueryRow(ctx, `
        WITH advanced AS (
            UPDATE server_channels SET last_seq=last_seq+1 WHERE id=$1
            RETURNING id,last_seq
        ), inserted AS (
            INSERT INTO messages (channel_id,author_id,seq,client_message_id,body,created_at,file_name,file_data,reply_to,forwarded_from,forwarded_author)
            SELECT id,$2,last_seq,$3,$4,statement_timestamp(),NULLIF($5,''),
                CASE WHEN $8::uuid IS NULL THEN $6::bytea ELSE (SELECT file_data FROM messages WHERE id=$8) END,
                $7,$8,NULLIF($9,'') FROM advanced
            RETURNING `+messageColumns+`
        )
        SELECT inserted.* FROM inserted
        CROSS JOIN LATERAL pg_notify('spacevoice_events',
            'message:'||inserted.channel_id::text||':'||inserted.id::text)`,
		id, input.AuthorID, input.ClientMessageID, input.Text, input.Name, input.Data, optionalID(input.ReplyTo), optionalID(input.ForwardID), forwardedAuthor))
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		return message{}, false, err
	}
	return created, true, nil
}

func optionalID(id string) any {
	if id == "" {
		return nil
	}
	return id
}
