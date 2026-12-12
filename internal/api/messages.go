package api

import (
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
	sql := "SELECT " + messageColumns + " FROM messages WHERE channel_id=$1"
	args := []any{id}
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
			sql += " AND seq > $2"
		} else {
			sql += " AND seq < $2"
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
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var lastSeq int64
	err = tx.QueryRow(ctx, `
		SELECT c.last_seq FROM channels c JOIN space_members m ON m.space_id=c.space_id
		WHERE c.id=$1 AND c.kind='text' AND m.user_id=$2 FOR UPDATE OF c`,
		id, current.User.ID).Scan(&lastSeq)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "channel_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	existing, err := readMessage(tx.QueryRow(ctx, "SELECT "+messageColumns+
		" FROM messages WHERE channel_id=$1 AND author_id=$2 AND client_message_id=$3",
		id, current.User.ID, input.ClientMessageID))
	if err == nil {
		rollback(tx)
		if existing.Text != input.Text {
			fail(w, http.StatusConflict, "message_id_reused")
		} else {
			reply(w, http.StatusOK, existing)
		}
		return
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		s.databaseError(w, r, err)
		return
	}
	nextSeq := lastSeq + 1
	created, err := readMessage(tx.QueryRow(ctx, `
		INSERT INTO messages (channel_id, author_id, seq, client_message_id, body)
		VALUES ($1, $2, $3, $4, $5) RETURNING `+messageColumns,
		id, current.User.ID, nextSeq, input.ClientMessageID, input.Text))
	if err == nil {
		_, err = tx.Exec(ctx, "UPDATE channels SET last_seq=$2 WHERE id=$1", id, nextSeq)
	}
	if err == nil {
		_, err = tx.Exec(ctx, "SELECT pg_notify('spacevoice_events', $1)", "message:"+id+":"+created.ID)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, created)
}
