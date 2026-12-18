package api

import (
	"net/http"
	"regexp"

	"github.com/jackc/pgx/v5"
)

type activity struct {
	Channel string `json:"channel_id"`
	Space   string `json:"space_id"`
	Name    string `json:"name"`
	Count   int64  `json:"count"`
	Latest  int64  `json:"latest"`
	Mention int64  `json:"mention"`
}

// Only summarize visible channels. Never include a message body in notifications.
func (s *Server) activity(w http.ResponseWriter, r *http.Request, current session) {
	pattern := `(^|[[:space:]])@` + regexp.QuoteMeta(current.User.DisplayName) + `($|[[:space:][:punct:]])`
	rows, err := s.db.Query(r.Context(), `
 SELECT c.id,c.space_id,c.name,count(msg.seq),coalesce(max(msg.seq),0),
 coalesce(max(msg.seq) FILTER (WHERE msg.body ~* $2),0)
 FROM member_access m JOIN server_channels c ON c.space_id=m.space_id
 JOIN messages msg ON msg.channel_id=c.id
 LEFT JOIN channel_reads cr ON cr.channel_id=c.id AND cr.user_id=m.user_id
 WHERE m.user_id=$1 AND c.kind='text' AND `+channelAccess+`
 AND c.last_seq>coalesce(cr.seq,0)
 AND NOT msg.deleted AND msg.author_id<>m.user_id AND msg.seq>coalesce(cr.seq,0)
 GROUP BY c.id ORDER BY c.id`, current.User.ID, pattern)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	result, err := pgx.CollectRows(rows, pgx.RowToStructByPos[activity])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, 200, result)
}

func (s *Server) markRead(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var input struct {
		Seq int64 `json:"seq"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if input.Seq < 1 {
		fail(w, 400, "invalid_cursor")
		return
	}
	tag, err := s.db.Exec(r.Context(), `
 INSERT INTO channel_reads(user_id,channel_id,seq)
 SELECT m.user_id,c.id,least(c.last_seq,$3::bigint)
 FROM server_channels c JOIN member_access m ON m.space_id=c.space_id
 WHERE c.id=$1 AND m.user_id=$2 AND c.kind='text' AND `+channelAccess+`
 ON CONFLICT(user_id,channel_id) DO UPDATE SET seq=greatest(channel_reads.seq,excluded.seq)`, id, current.User.ID, input.Seq)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if tag.RowsAffected() == 0 {
		fail(w, 404, "channel_not_found")
		return
	}
	w.WriteHeader(204)
}
