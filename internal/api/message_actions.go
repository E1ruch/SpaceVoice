package api

import (
	"errors"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
)

var reactionChoices = []string{"👍", "❤️", "😂", "🔥", "😮", "😢", "👏", "🎉", "🚀", "👎", "🤔", "🙏"}

func (s *Server) changeMessage(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var input struct {
		Text  string `json:"text"`
		Emoji string `json:"emoji"`
	}
	if r.Method != http.MethodDelete && !readJSON(w, r, &input) {
		return
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var author string
	var canSend, hasFile bool
	err = tx.QueryRow(ctx, `
 SELECT msg.author_id,m.can_send,msg.file_name IS NOT NULL FROM messages msg
 JOIN server_channels c ON c.id=msg.channel_id
 JOIN member_access m ON m.space_id=c.space_id
 WHERE msg.id=$1 AND NOT msg.deleted AND c.kind='text' AND m.user_id=$2 AND `+channelAccess+`
 FOR UPDATE OF msg`, id, current.User.ID).Scan(&author, &canSend, &hasFile)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 404, "message_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if (r.Method != http.MethodPut && author != current.User.ID) || (r.Method != http.MethodDelete && !canSend) {
		fail(w, 403, "permission_denied")
		return
	}
	args := []any{id}
	var change string
	switch r.Method {
	case http.MethodDelete:
		// Keep the sequence number for pagination, recovery and existing replies.
		change = "deleted=true, body='',file_name=NULL,file_data=NULL,edited=false,reactions='{}',reply_to=NULL,forwarded_from=NULL,forwarded_author=NULL"
	case http.MethodPatch:
		if !validText(input.Text, 2000) && !(input.Text == "" && hasFile) {
			fail(w, 400, "invalid_message")
			return
		}
		change = "body=$2,edited=true,forwarded_author=NULL"
		args = append(args, input.Text)
	case http.MethodPut:
		if input.Emoji != "" && !slices.Contains(reactionChoices, input.Emoji) {
			fail(w, 400, "invalid_reaction")
			return
		}
		change = "reactions=CASE WHEN $3::text='' THEN reactions - $2::text ELSE reactions || jsonb_build_object($2::text,$3::text) END"
		args = append(args, current.User.ID, input.Emoji)
	}
	result, err := readMessage(tx.QueryRow(ctx, `UPDATE messages SET revision=revision+1,`+change+" WHERE id=$1 RETURNING "+messageColumns, args...))
	if err == nil {
		_, err = tx.Exec(ctx, "SELECT pg_notify('spacevoice_events',$1)", "message:"+result.ChannelID+":"+id)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, 200, result)
}
