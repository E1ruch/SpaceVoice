package api

import (
	"errors"
	"fmt"
	"net/http"

	"github.com/jackc/pgx/v5"
)

func (s *Server) copyChannel(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var result channel
	var allowMembers bool
	var name string
	err = tx.QueryRow(ctx, `
		SELECT c.space_id,c.kind,c.name,c.is_private,c.allow_members,c.topic,c.slow_mode_seconds
		FROM server_channels c JOIN member_access m ON c.space_id=m.space_id
		WHERE c.id=$1 AND m.user_id=$2 AND m.manage_channels AND `+channelAccess+` FOR UPDATE OF c`, id, current.User.ID).
		Scan(&result.SpaceID, &result.Kind, &name, &result.Private, &allowMembers, &result.Topic, &result.SlowModeSeconds)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "channel_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	// Choose the next available suffix without copying message history or sequence numbers.
	rows, err := tx.Query(ctx, "SELECT name FROM server_channels WHERE space_id=$1 AND kind=$2", result.SpaceID, result.Kind)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	names, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	taken := make(map[string]bool, len(names))
	for _, n := range names {
		taken[n] = true
	}
	base := []rune(name)
	for i := 1; ; i++ {
		suffix := " (копия)"
		if i > 1 {
			suffix = fmt.Sprintf(" (копия %d)", i)
		}
		result.Name = string(base[:min(len(base), 80-len([]rune(suffix)))]) + suffix
		if !taken[result.Name] {
			break
		}
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO server_channels(space_id,kind,name,is_private,allow_members,topic,slow_mode_seconds)
		VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, result.SpaceID, result.Kind, result.Name, result.Private, allowMembers, result.Topic, result.SlowModeSeconds).Scan(&result.ID)
	if conflict(err) {
		fail(w, http.StatusConflict, "channel_exists")
		return
	}
	if err == nil && result.Private {
		_, err = tx.Exec(ctx, `
		INSERT INTO channel_members(channel_id,user_id)
		SELECT $1,user_id FROM channel_members WHERE channel_id=$2`, result.ID, id)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, result)
}

func (s *Server) deleteChannel(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var locked string
	err = tx.QueryRow(ctx, `
		SELECT c.id FROM server_channels c JOIN member_access m ON c.space_id=m.space_id
		WHERE c.id=$1 AND m.user_id=$2 AND m.manage_channels AND `+channelAccess+` FOR UPDATE OF c`, id, current.User.ID).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "channel_not_found")
		return
	}
	if err == nil {
		_, err = tx.Exec(ctx, "DELETE FROM messages WHERE channel_id=$1", id)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `WITH deleted AS (
            DELETE FROM server_channels WHERE id=$1 RETURNING id,kind
        )
        SELECT pg_notify('spacevoice_events','permissions:'||id::text)
        FROM deleted WHERE kind='text'`, id)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
