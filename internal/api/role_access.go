package api

import (
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
)

func (s *Server) roleDefaults(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		CanView  *bool `json:"can_view"`
		CanSend  *bool `json:"can_send"`
		CanVoice *bool `json:"can_voice"`
	}
	if r.Method == http.MethodGet {
		err := s.db.QueryRow(r.Context(), "SELECT default_view,default_send,default_voice FROM spaces WHERE id=$1", id).Scan(&input.CanView, &input.CanSend, &input.CanVoice)
		if err != nil {
			s.databaseError(w, r, err)
			return
		}
		reply(w, http.StatusOK, input)
		return
	}
	if !readJSON(w, r, &input) {
		return
	}
	if input.CanSend == nil || input.CanVoice == nil {
		fail(w, http.StatusBadRequest, "invalid_role")
		return
	}
	s.changeSetting(w, r, "UPDATE spaces SET default_send=$2,default_voice=$3,default_view=coalesce($4,default_view) WHERE id=$1", id, *input.CanSend, *input.CanVoice, input.CanView)
}

func roleIDsValid(ids []string) bool {
	if ids == nil {
		return false
	}
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !validUUID(id) || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

func (s *Server) orderRoles(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		IDs []string `json:"role_ids"`
	}
	if !readJSONLimit(w, r, &input, 1<<20) {
		return
	}
	if !roleIDsValid(input.IDs) || len(input.IDs) == 0 {
		fail(w, http.StatusBadRequest, "invalid_role")
		return
	}
	// Reject partial and stale permutations without updating any rows.
	s.changeSetting(w, r, `
 WITH wanted AS (SELECT * FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id,pos))
 UPDATE space_roles r SET position=w.pos
 FROM wanted w WHERE r.space_id=$1 AND r.id=w.id
 AND (SELECT count(*) FROM space_roles WHERE space_id=$1)=cardinality($2::uuid[])
 AND NOT EXISTS (SELECT FROM wanted x WHERE NOT EXISTS (
   SELECT FROM space_roles y WHERE y.space_id=$1 AND y.id=x.id))`, id, input.IDs)
}

func (s *Server) assignRole(w http.ResponseWriter, r *http.Request, id string) {
	var input struct {
		RoleID *string  `json:"role_id"`
		IDs    []string `json:"role_ids"`
	}
	if !readJSONLimit(w, r, &input, 1<<20) {
		return
	}
	// Existing clients can still replace the assignment with a single role.
	if input.RoleID != nil && input.IDs == nil {
		input.IDs = []string{}
		if *input.RoleID != "" {
			input.IDs = append(input.IDs, *input.RoleID)
		}
	}
	if !roleIDsValid(input.IDs) {
		fail(w, http.StatusBadRequest, "invalid_role")
		return
	}
	ctx := r.Context()
	target := r.PathValue("target")
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var locked string
	err = tx.QueryRow(ctx, `SELECT user_id FROM space_members WHERE space_id=$1 AND user_id=$2 AND role='member' FOR UPDATE`, id, target).Scan(&locked)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "setting_not_found")
		return
	}
	if err == nil {
		_, err = tx.Exec(ctx, "DELETE FROM member_roles WHERE space_id=$1 AND user_id=$2", id, target)
	}
	if err == nil && len(input.IDs) > 0 {
		tag, insertErr := tx.Exec(ctx, `
 INSERT INTO member_roles(space_id,user_id,role_id)
 SELECT space_id,$2,id FROM space_roles WHERE space_id=$1 AND id=ANY($3::uuid[])`, id, target, input.IDs)
		err = insertErr
		if err == nil && tag.RowsAffected() != int64(len(input.IDs)) {
			fail(w, http.StatusNotFound, "setting_not_found")
			return
		}
	}
	if err == nil && len(input.IDs) > 0 {
		_, err = tx.Exec(ctx, "UPDATE space_members SET temporary_until=NULL WHERE space_id=$1 AND user_id=$2 AND temporary_until IS NOT NULL", id, target)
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
