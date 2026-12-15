package api

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

func (s *Server) registerSpaceSettings(mux *http.ServeMux) {
	register := func(pattern string, handle func(http.ResponseWriter, *http.Request, string)) {
		mux.HandleFunc(pattern, s.request(s.authenticated(func(w http.ResponseWriter, r *http.Request, current session) {
			id, ok := pathID(w, r)
			if !ok || !s.requireSpace(w, r, id, current.User.ID, true) {
				return
			}
			if target := r.PathValue("target"); target != "" && !validUUID(target) {
				fail(w, http.StatusBadRequest, "invalid_id")
				return
			}
			handle(w, r, id)
		})))
	}
	register("PATCH /v1/spaces/{id}", s.editSpace)
	register("DELETE /v1/spaces/{id}", s.deleteSpace)
	register("GET /v1/spaces/{id}/roles", s.listRoles)
	register("POST /v1/spaces/{id}/roles", s.saveRole)
	register("PATCH /v1/spaces/{id}/roles/{target}", s.saveRole)
	register("DELETE /v1/spaces/{id}/roles/{target}", s.deleteRole)
	register("PATCH /v1/spaces/{id}/members/{target}", s.assignRole)
	register("DELETE /v1/spaces/{id}/members/{target}", s.removeMember)
	register("GET /v1/spaces/{id}/invites", s.listInvites)
	register("DELETE /v1/spaces/{id}/invites/{target}", s.revokeInvite)
	register("GET /v1/spaces/{id}/bans", s.listBans)
	register("POST /v1/spaces/{id}/bans/{target}", s.removeMember)
	register("DELETE /v1/spaces/{id}/bans/{target}", s.unban)
}

func (s *Server) editSpace(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		Name        string  `json:"name"`
		Description string  `json:"description"`
		Logo        *[]byte `json:"logo"`
	}
	if !readJSONLimit(w, r, &input, 80<<10) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if !validText(input.Name, 80) {
		fail(w, http.StatusBadRequest, "invalid_name")
		return
	}
	if utf8.RuneCountInString(input.Description) > 1024 || strings.ContainsRune(input.Description, 0) {
		fail(w, http.StatusBadRequest, "invalid_description")
		return
	}
	var logo []byte
	var err error
	if input.Logo != nil {
		logo, err = normalizeLogo(*input.Logo)
		if err != nil {
			fail(w, http.StatusBadRequest, "invalid_logo")
			return
		}
	}
	result := space{ID: id, Name: input.Name, Description: input.Description, Role: "owner"}
	err = s.db.QueryRow(r.Context(), `
		UPDATE spaces SET name=$2,description=$3,logo=CASE WHEN $4 THEN $5 ELSE logo END
		WHERE id=$1 RETURNING logo`, id, input.Name, input.Description, input.Logo != nil, logo).Scan(&result.Logo)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, result)
}

type spaceRole struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	CanSend  bool   `json:"can_send"`
	CanVoice bool   `json:"can_voice"`
}

type activeInvite struct {
	ID        string    `json:"id"`
	ExpiresAt time.Time `json:"expires_at"`
}

type bannedMember struct {
	ID   string `json:"id"`
	Name string `json:"display_name"`
}

func settingsList[T any](s *Server, w http.ResponseWriter, r *http.Request, id, sql string) {
	rows, err := s.db.Query(r.Context(), sql, id)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[T])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, items)
}

func (s *Server) listRoles(w http.ResponseWriter, r *http.Request, id string) {
	settingsList[spaceRole](s, w, r, id, `SELECT id,name,can_send,can_voice FROM space_roles WHERE space_id=$1 ORDER BY name,id`)
}

func (s *Server) listInvites(w http.ResponseWriter, r *http.Request, id string) {
	settingsList[activeInvite](s, w, r, id, `SELECT id,expires_at FROM invites WHERE space_id=$1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() ORDER BY expires_at DESC`)
}

func (s *Server) listBans(w http.ResponseWriter, r *http.Request, id string) {
	settingsList[bannedMember](s, w, r, id, `SELECT u.id,u.display_name FROM space_bans b JOIN users u ON u.id=b.user_id WHERE b.space_id=$1 ORDER BY u.display_name,u.id`)
}

func (s *Server) saveRole(w http.ResponseWriter, r *http.Request, id string) {
	var role spaceRole
	if !readJSON(w, r, &role) {
		return
	}
	role.Name = strings.TrimSpace(role.Name)
	if !validText(role.Name, 40) || strings.EqualFold(role.Name, "Владелец") || strings.EqualFold(role.Name, "Участник") {
		fail(w, http.StatusBadRequest, "invalid_role")
		return
	}
	sql := `INSERT INTO space_roles(space_id,name,can_send,can_voice) VALUES ($1,$2,$3,$4) RETURNING id`
	status := http.StatusCreated
	args := []any{id, role.Name, role.CanSend, role.CanVoice}
	if target := r.PathValue("target"); target != "" {
		sql = `UPDATE space_roles SET name=$2,can_send=$3,can_voice=$4 WHERE space_id=$1 AND id=$5 RETURNING id`
		status = http.StatusOK
		args = append(args, target)
	}
	err := s.db.QueryRow(r.Context(), sql, args...).Scan(&role.ID)
	switch {
	case conflict(err):
		fail(w, http.StatusConflict, "role_exists")
	case errors.Is(err, pgx.ErrNoRows):
		fail(w, http.StatusNotFound, "setting_not_found")
	case err != nil:
		s.databaseError(w, r, err)
	default:
		reply(w, status, role)
	}
}

func (s *Server) changeSetting(w http.ResponseWriter, r *http.Request, sql string, args ...any) {
	tag, err := s.db.Exec(r.Context(), sql, args...)
	switch {
	case err != nil:
		s.databaseError(w, r, err)
	case tag.RowsAffected() == 0:
		fail(w, http.StatusNotFound, "setting_not_found")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) assignRole(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		RoleID *string `json:"role_id"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if input.RoleID == nil || (*input.RoleID != "" && !validUUID(*input.RoleID)) {
		fail(w, http.StatusBadRequest, "invalid_role")
		return
	}
	var roleID any
	if *input.RoleID != "" {
		roleID = *input.RoleID
	}
	s.changeSetting(w, r, `
		UPDATE space_members SET role_id=$3 WHERE space_id=$1 AND user_id=$2 AND role='member'
		AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM space_roles WHERE space_id=$1 AND id=$3))`, id, r.PathValue("target"), roleID)
}

func (s *Server) deleteRole(w http.ResponseWriter, r *http.Request, id string) {
	s.changeSetting(w, r, "DELETE FROM space_roles WHERE space_id=$1 AND id=$2", id, r.PathValue("target"))
}

func (s *Server) revokeInvite(w http.ResponseWriter, r *http.Request, id string) {
	s.changeSetting(w, r, "UPDATE invites SET revoked_at=now() WHERE space_id=$1 AND id=$2 AND used_at IS NULL AND revoked_at IS NULL", id, r.PathValue("target"))
}

func (s *Server) unban(w http.ResponseWriter, r *http.Request, id string) {
	s.changeSetting(w, r, "DELETE FROM space_bans WHERE space_id=$1 AND user_id=$2", id, r.PathValue("target"))
}

// Lock the space before changing membership. All replicas recheck active
// subscriptions on commit, while message history keeps the original authors.
func (s *Server) removeMember(w http.ResponseWriter, r *http.Request, id string) {
	ctx := r.Context()
	target := r.PathValue("target")
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	if _, err = tx.Exec(ctx, "SELECT id FROM spaces WHERE id=$1 FOR UPDATE", id); err == nil {
		tag, delErr := tx.Exec(ctx, "DELETE FROM space_members WHERE space_id=$1 AND user_id=$2 AND role='member'", id, target)
		err = delErr
		if err == nil && tag.RowsAffected() == 0 {
			fail(w, http.StatusNotFound, "setting_not_found")
			return
		}
	}
	if err == nil && r.Method == http.MethodPost {
		_, err = tx.Exec(ctx, "INSERT INTO space_bans(space_id,user_id) VALUES ($1,$2)", id, target)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `DELETE FROM channel_members cm USING server_channels c WHERE cm.channel_id=c.id AND c.space_id=$1 AND cm.user_id=$2`, id, target)
	}
	if err == nil {
		_, err = tx.Exec(ctx, notifySpaceChannels, id)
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

const notifySpaceChannels = `SELECT pg_notify('spacevoice_events','permissions:'||id::text) FROM server_channels WHERE space_id=$1 AND kind='text'`

func (s *Server) deleteSpace(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var name string
	err = tx.QueryRow(ctx, "SELECT name FROM spaces WHERE id=$1 FOR UPDATE", id).Scan(&name)
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && input.Name != name) {
		fail(w, http.StatusConflict, "confirmation_mismatch")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	for _, sql := range []string{
		"SELECT id FROM server_channels WHERE space_id=$1 FOR UPDATE",
		notifySpaceChannels,
		"DELETE FROM messages WHERE channel_id IN (SELECT id FROM server_channels WHERE space_id=$1)",
		"DELETE FROM server_channels WHERE space_id=$1",
		"DELETE FROM invites WHERE space_id=$1",
		"DELETE FROM space_members WHERE space_id=$1",
		"DELETE FROM spaces WHERE id=$1",
	} {
		if _, err = tx.Exec(ctx, sql, id); err != nil {
			s.databaseError(w, r, err)
			return
		}
	}
	if err = tx.Commit(ctx); err != nil {
		s.databaseError(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
