package api

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"net/http"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

type inviteOptions struct {
	Quick     bool     `json:"quick"`
	Minutes   int      `json:"expires_minutes"`
	MaxUses   int      `json:"max_uses"`
	RoleIDs   []string `json:"role_ids"`
	Temporary bool     `json:"temporary"`
	ReplaceID string   `json:"replace_id"`
}

func inviteHash(code string) []byte {
	// Previously issued 43-character codes remain valid.
	if len(code) != 16 {
		return tokenHash(code)
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(code)
	if err != nil || len(data) != 12 {
		return nil
	}
	sum := sha256.Sum256(data)
	return sum[:]
}

// Only hashes are persisted. A separate application key makes the same
// compact code reproducible from a public invitation ID on every replica.
func (s *Server) inviteCode(id string) string {
	mac := hmac.New(sha256.New, s.config.InviteKey)
	mac.Write([]byte("spacevoice/invite/v1/" + id))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)[:12])
}

func (s *Server) copyInvite(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, manageInvites) {
		return
	}
	target := r.PathValue("target")
	if !validUUID(target) {
		fail(w, http.StatusBadRequest, "invalid_id")
		return
	}
	code := s.inviteCode(target)
	// Copying a role-bearing link can grant elevated permissions, so only
	// the owner who can assign those roles may retrieve it.
	var active bool
	err := s.db.QueryRow(r.Context(), `WITH available AS (
 SELECT i.id,i.token_hash,i.copy_hash FROM invites i JOIN member_access m ON m.space_id=i.space_id
 WHERE i.space_id=$1 AND i.id=$2 AND m.user_id=$3 AND m.manage_invites
 AND (m.role='owner' OR cardinality(i.role_ids)=0)
 AND i.used_at IS NULL AND i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at>now())
 FOR UPDATE OF i
 ), legacy AS (
 UPDATE invites i SET copy_hash=$4 FROM available a WHERE i.id=a.id
 AND a.token_hash<>$4 AND a.copy_hash IS DISTINCT FROM $4
 ) SELECT EXISTS(SELECT FROM available)`, id, target, current.User.ID, inviteHash(code)).Scan(&active)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if !active {
		fail(w, http.StatusNotFound, "invite_not_found")
		return
	}
	reply(w, http.StatusOK, map[string]string{"code": code})
}

type generatedInvite struct {
	ID      string     `json:"id"`
	Code    string     `json:"code"`
	Expires *time.Time `json:"expires_at"`
}

func (s *Server) createInvite(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, manageInvites) {
		return
	}
	// Keep the original one-day, one-use defaults for clients without options.
	input := inviteOptions{Minutes: 1440, MaxUses: 1, RoleIDs: []string{}}
	if r.ContentLength != 0 && !readJSON(w, r, &input) {
		return
	}
	if !slices.Contains([]int{0, 30, 60, 360, 720, 1440, 10080, 43200}, input.Minutes) ||
		!slices.Contains([]int{0, 1, 5, 10, 25, 50, 100}, input.MaxUses) ||
		!roleIDsValid(input.RoleIDs) || (input.ReplaceID != "" && !validUUID(input.ReplaceID)) {
		fail(w, http.StatusBadRequest, "invalid_invite")
		return
	}
	if len(input.RoleIDs) > 0 {
		if !s.requireSpace(w, r, id, current.User.ID, ownerOnly) {
			return
		}
		input.Temporary = false
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	var result generatedInvite
	if input.Quick {
		if input.ReplaceID != "" || input.Minutes != 43200 || input.MaxUses != 0 || input.Temporary || len(input.RoleIDs) > 0 {
			fail(w, http.StatusBadRequest, "invalid_invite")
			return
		}
		// Serialize simultaneous opens on multiple tabs for the same creator.
		if _, err = tx.Exec(ctx, "SELECT user_id FROM space_members WHERE space_id=$1 AND user_id=$2 FOR UPDATE", id, current.User.ID); err != nil {
			s.databaseError(w, r, err)
			return
		}
		var hash []byte
		err = tx.QueryRow(ctx, `SELECT id,expires_at,token_hash FROM invites
            WHERE space_id=$1 AND created_by=$2 AND quick AND revoked_at IS NULL AND used_at IS NULL
            AND expires_at>now() ORDER BY expires_at DESC LIMIT 1`, id, current.User.ID).Scan(&result.ID, &result.Expires, &hash)
		if err == nil {
			result.Code = s.inviteCode(result.ID)
			if hmac.Equal(hash, inviteHash(result.Code)) {
				reply(w, http.StatusOK, result)
				return
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			s.databaseError(w, r, err)
			return
		}
	}
	// Lock selected roles before replacing a link so concurrent deletion cannot leave a stale grant.
	if len(input.RoleIDs) > 0 {
		tag, e := tx.Exec(ctx, `SELECT id FROM space_roles WHERE space_id=$1 AND id=ANY($2::uuid[]) FOR KEY SHARE`, id, input.RoleIDs)
		if e != nil {
			s.databaseError(w, r, e)
			return
		}
		if tag.RowsAffected() != int64(len(input.RoleIDs)) {
			fail(w, http.StatusBadRequest, "invalid_invite_roles")
			return
		}
	}
	if input.ReplaceID != "" {
		tag, e := tx.Exec(ctx, "UPDATE invites SET revoked_at=now() WHERE space_id=$1 AND id=$2 AND revoked_at IS NULL", id, input.ReplaceID)
		if e != nil {
			s.databaseError(w, r, e)
			return
		}
		if tag.RowsAffected() != 1 {
			fail(w, http.StatusNotFound, "invite_not_found")
			return
		}
	}
	if err = tx.QueryRow(ctx, "SELECT gen_random_uuid()::text").Scan(&result.ID); err != nil {
		s.databaseError(w, r, err)
		return
	}
	result.Code = s.inviteCode(result.ID)
	err = tx.QueryRow(ctx, `INSERT INTO invites(id,token_hash,space_id,created_by,expires_minutes,expires_at,max_uses,role_ids,temporary,quick)
        VALUES ($8,$1,$2,$3,$4,now()+NULLIF($4::int,0)*interval '1 minute',$5,$6,$7,$9)
        RETURNING expires_at`, inviteHash(result.Code), id, current.User.ID, input.Minutes, input.MaxUses, input.RoleIDs, input.Temporary, result.ID, input.Quick).Scan(&result.Expires)
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}

	reply(w, http.StatusCreated, result)
}

func (s *Server) acceptInvite(w http.ResponseWriter, r *http.Request, current session) {
	var input struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	sum := inviteHash(input.Code)
	if sum == nil {
		fail(w, http.StatusNotFound, "invite_not_found")
		return
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	// Lock the space before the invite, in the same order as server deletion.
	// Any membership failure rolls back the claim on the invite.
	var id string
	var roles []string
	var temporary bool
	err = tx.QueryRow(ctx, `
		SELECT s.id FROM spaces s JOIN invites i ON i.space_id=s.id
		WHERE (i.token_hash=$1 OR i.copy_hash=$1) AND i.used_at IS NULL AND i.revoked_at IS NULL
		AND (i.expires_at IS NULL OR i.expires_at>now()) FOR SHARE OF s`, sum).Scan(&id)
	if err == nil {
		err = tx.QueryRow(ctx, `
		UPDATE invites SET uses=uses+1, used_at=CASE WHEN uses+1=max_uses THEN now() END
        WHERE (token_hash=$1 OR copy_hash=$1) AND space_id=$2 AND used_at IS NULL AND (max_uses=0 OR uses<max_uses)
        AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>clock_timestamp())
        RETURNING role_ids::text[],temporary`, sum, id).Scan(&roles, &temporary)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "invite_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	var banned bool
	if err = tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM space_bans WHERE space_id=$1 AND user_id=$2)", id, current.User.ID).Scan(&banned); err != nil {
		s.databaseError(w, r, err)
		return
	}
	if banned {
		fail(w, http.StatusForbidden, "space_banned")
		return
	}
	tag, err := tx.Exec(ctx, `INSERT INTO space_members (space_id,user_id,role,temporary_until)
        VALUES ($1,$2,'member',CASE WHEN $3 THEN now()+interval '60 seconds' END) ON CONFLICT DO NOTHING`, id, current.User.ID, temporary && len(roles) == 0)
	if err == nil && tag.RowsAffected() == 0 {
		fail(w, http.StatusConflict, "already_member")
		return
	}
	if err == nil && len(roles) > 0 {
		_, err = tx.Exec(ctx, `INSERT INTO member_roles(space_id,user_id,role_id)
            SELECT $1,$2,unnest($3::uuid[])`, id, current.User.ID, roles)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, map[string]string{"space_id": id})
}
