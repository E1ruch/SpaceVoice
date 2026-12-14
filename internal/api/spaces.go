package api

import (
	"bytes"
	"context"
	"errors"
	"image/png"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type space struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role"`
	Logo []byte `json:"logo,omitempty"`
}

type channel struct {
	ID              string `json:"id"`
	SpaceID         string `json:"space_id"`
	Name            string `json:"name"`
	Kind            string `json:"kind"`
	Private         bool   `json:"private"`
	Topic           string `json:"topic"`
	SlowModeSeconds int    `json:"slow_mode_seconds"`
}

type member struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name"`
	Role        string `json:"role"`
}

func pathID(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := r.PathValue("id")
	if !validUUID(id) {
		fail(w, http.StatusBadRequest, "invalid_id")
		return "", false
	}
	return id, true
}

func listCursor(w http.ResponseWriter, r *http.Request) (any, bool) {
	value := r.URL.Query().Get("after_id")
	if value == "" {
		return nil, true
	}
	if !validUUID(value) {
		fail(w, http.StatusBadRequest, "invalid_cursor")
		return nil, false
	}
	return value, true
}

func (s *Server) spaceRole(ctx context.Context, id, userID string) (string, error) {
	var role string
	err := s.db.QueryRow(ctx, "SELECT role FROM space_members WHERE space_id=$1 AND user_id=$2", id, userID).Scan(&role)
	return role, err
}

// All channel reads and writes must also join the caller's space membership.
const channelAccess = `(NOT c.is_private OR m.role='owner'
 OR (c.allow_members AND m.role='member')
 OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=m.user_id))`

func (s *Server) canAccessChannel(ctx context.Context, id, userID, kind string) error {
	var found string
	return s.db.QueryRow(ctx, `
		SELECT c.id FROM server_channels c JOIN space_members m ON m.space_id=c.space_id
		WHERE c.id=$1 AND m.user_id=$2 AND c.kind=$3 AND `+channelAccess, id, userID, kind).Scan(&found)
}

func (s *Server) requireSpace(w http.ResponseWriter, r *http.Request, id, userID string, owner bool) bool {
	role, err := s.spaceRole(r.Context(), id, userID)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		fail(w, http.StatusNotFound, "space_not_found")
	case err != nil:
		s.databaseError(w, r, err)
	case owner && role != "owner":
		fail(w, http.StatusForbidden, "owner_required")
	default:
		return true
	}
	return false
}

func (s *Server) listSpaces(w http.ResponseWriter, r *http.Request, current session) {
	after, ok := listCursor(w, r)
	if !ok {
		return
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT s.id, s.name, m.role, s.logo FROM space_members m JOIN spaces s ON s.id=m.space_id
		WHERE m.user_id=$1 AND ($2::uuid IS NULL OR m.space_id>$2)
		ORDER BY m.space_id LIMIT 100`, current.User.ID, after)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[space])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, items)
}

// Only store freshly encoded thumbnails, never original files or metadata.
func normalizeLogo(data []byte) ([]byte, error) {
	if len(data) == 0 {
		return nil, nil
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width != 96 || cfg.Height != 96 {
		return nil, errors.New("invalid logo")
	}
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	if buf.Len() > 48<<10 {
		return nil, errors.New("oversize logo")
	}
	return buf.Bytes(), nil
}

func (s *Server) createSpace(w http.ResponseWriter, r *http.Request, current session) {
	var input struct {
		Name string `json:"name"`
		Logo []byte `json:"logo"`
	}
	if !readJSONLimit(w, r, &input, 68<<10) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	if !validText(input.Name, 80) {
		fail(w, http.StatusBadRequest, "invalid_name")
		return
	}
	logo, err := normalizeLogo(input.Logo)
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid_logo")
		return
	}
	result := space{Name: input.Name, Role: "owner", Logo: logo}
	err = s.db.QueryRow(r.Context(), `
		WITH created AS (
			INSERT INTO spaces (name,logo) VALUES ($1,$3) RETURNING id
		), owner AS (
			INSERT INTO space_members (space_id, user_id, role)
			SELECT id, $2, 'owner' FROM created
		), defaults AS (
			INSERT INTO server_channels (space_id, kind, name)
			SELECT id, 'text', 'общий' FROM created
			UNION ALL SELECT id, 'voice', 'Голосовая' FROM created
		)
		SELECT id FROM created`, input.Name, current.User.ID, logo).Scan(&result.ID)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, result)
}

func (s *Server) listChannels(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, false) {
		return
	}
	after, ok := listCursor(w, r)
	if !ok {
		return
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT c.id, c.space_id, c.name, c.kind, c.is_private, c.topic, c.slow_mode_seconds
        FROM server_channels c JOIN space_members m ON m.space_id=c.space_id
        WHERE c.space_id=$1 AND ($2::uuid IS NULL OR c.id>$2) AND m.user_id=$3 AND `+channelAccess+`
        ORDER BY c.id LIMIT 100`, id, after, current.User.ID)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[channel])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, items)
}

func (s *Server) listMembers(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, false) {
		return
	}
	after, ok := listCursor(w, r)
	if !ok {
		return
	}
	rows, err := s.db.Query(r.Context(), `
		SELECT u.id, u.display_name, m.role FROM space_members m JOIN users u ON u.id=m.user_id
		WHERE m.space_id=$1 AND ($2::uuid IS NULL OR m.user_id>$2)
		ORDER BY m.user_id LIMIT 100`, id, after)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	items, err := pgx.CollectRows(rows, pgx.RowToStructByPos[member])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, items)
}

func (s *Server) createChannel(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, true) {
		return
	}
	var input struct {
		Name         string   `json:"name"`
		Kind         string   `json:"kind"`
		Private      bool     `json:"private"`
		MemberIDs    []string `json:"member_ids"`
		AllowMembers bool     `json:"allow_members"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	result := channel{SpaceID: id, Name: strings.TrimSpace(input.Name), Kind: input.Kind, Private: input.Private}
	if !validText(result.Name, 80) || (result.Kind != "text" && result.Kind != "voice") ||
		(!input.Private && (len(input.MemberIDs) > 0 || input.AllowMembers)) || (input.AllowMembers && len(input.MemberIDs) > 0) {
		fail(w, http.StatusBadRequest, "invalid_channel")
		return
	}
	for _, memberID := range input.MemberIDs {
		if !validUUID(memberID) {
			fail(w, http.StatusBadRequest, "invalid_channel_members")
			return
		}
	}
	ctx := r.Context()
	tx, err := begin(ctx, s.db)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	defer rollback(tx)
	err = tx.QueryRow(ctx, `
        INSERT INTO server_channels (space_id,name,kind,is_private,allow_members)
        VALUES ($1,$2,$3,$4,$5) RETURNING id`, id, result.Name, result.Kind, input.Private, input.AllowMembers).Scan(&result.ID)
	if err == nil && len(input.MemberIDs) > 0 {
		tag, insertErr := tx.Exec(ctx, `
        INSERT INTO channel_members (channel_id,user_id)
        SELECT $1,user_id FROM space_members WHERE space_id=$2 AND user_id=ANY($3::uuid[])`,
			result.ID, id, input.MemberIDs)
		err = insertErr
		if err == nil && tag.RowsAffected() != int64(len(input.MemberIDs)) {
			fail(w, http.StatusBadRequest, "invalid_channel_members")
			return
		}
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if conflict(err) {
		fail(w, http.StatusConflict, "channel_exists")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, result)
}

func (s *Server) createInvite(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, true) {
		return
	}
	token, sum, err := newToken()
	if err != nil {
		fail(w, http.StatusInternalServerError, "internal_error")
		return
	}
	var expires time.Time
	err = s.db.QueryRow(r.Context(), `
		INSERT INTO invites (token_hash, space_id, created_by) VALUES ($1, $2, $3)
		RETURNING expires_at`, sum, id, current.User.ID).Scan(&expires)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, map[string]any{"code": token, "expires_at": expires.UTC()})
}

func (s *Server) acceptInvite(w http.ResponseWriter, r *http.Request, current session) {
	var input struct {
		Code string `json:"code"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	sum := tokenHash(input.Code)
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
	var id string
	err = tx.QueryRow(ctx, `
		SELECT space_id FROM invites WHERE token_hash=$1 AND used_at IS NULL
		AND revoked_at IS NULL AND expires_at > now() FOR UPDATE`, sum).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusNotFound, "invite_not_found")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	tag, err := tx.Exec(ctx, "INSERT INTO space_members VALUES ($1, $2, 'member') ON CONFLICT DO NOTHING", id, current.User.ID)
	if err == nil && tag.RowsAffected() == 0 {
		fail(w, http.StatusConflict, "already_member")
		return
	}
	if err == nil {
		_, err = tx.Exec(ctx, "UPDATE invites SET used_at=now() WHERE token_hash=$1", sum)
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

func (s *Server) updateChannel(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var input struct {
		Name            string  `json:"name"`
		Topic           *string `json:"topic"`
		SlowModeSeconds *int    `json:"slow_mode_seconds"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	name := strings.TrimSpace(input.Name)
	if !validText(name, 80) {
		fail(w, http.StatusBadRequest, "invalid_channel")
		return
	}
	if input.Topic != nil && (utf8.RuneCountInString(*input.Topic) > 1024 || strings.ContainsRune(*input.Topic, 0)) {
		fail(w, http.StatusBadRequest, "invalid_topic")
		return
	}
	var pgErr *pgconn.PgError
	var result channel
	err := s.db.QueryRow(r.Context(), `
		UPDATE server_channels c SET name=$3,
		    topic=COALESCE($4,c.topic), slow_mode_seconds=COALESCE($5,c.slow_mode_seconds)
		FROM space_members m
		WHERE c.id=$1 AND c.space_id=m.space_id AND m.user_id=$2 AND m.role='owner'
		RETURNING c.id,c.space_id,c.name,c.kind,c.is_private,c.topic,c.slow_mode_seconds`, id, current.User.ID, name, input.Topic, input.SlowModeSeconds).
		Scan(&result.ID, &result.SpaceID, &result.Name, &result.Kind, &result.Private, &result.Topic, &result.SlowModeSeconds)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		fail(w, http.StatusNotFound, "channel_not_found")
	case errors.As(err, &pgErr) && pgErr.ConstraintName == "channel_slow_mode":
		fail(w, http.StatusBadRequest, "invalid_slow_mode")
	case conflict(err):
		fail(w, http.StatusConflict, "channel_exists")
	case err != nil:
		s.databaseError(w, r, err)
	default:
		reply(w, http.StatusOK, result)
	}
}

func (s *Server) addChannelMember(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var input struct {
		MemberID string `json:"member_id"`
	}
	if !readJSON(w, r, &input) {
		return
	}
	if !validUUID(input.MemberID) {
		fail(w, http.StatusBadRequest, "invalid_channel_members")
		return
	}
	tag, err := s.db.Exec(r.Context(), `
		INSERT INTO channel_members (channel_id,user_id)
		SELECT c.id, target.user_id FROM server_channels c
		JOIN space_members m ON m.space_id=c.space_id AND m.user_id=$2 AND m.role='owner'
		JOIN space_members target ON target.space_id=c.space_id AND target.user_id=$3 AND target.role='member'
		WHERE c.id=$1 AND c.is_private AND NOT c.allow_members
		ON CONFLICT DO NOTHING`, id, current.User.ID, input.MemberID)
	switch {
	case err != nil:
		s.databaseError(w, r, err)
	case tag.RowsAffected() == 0:
		fail(w, http.StatusConflict, "channel_member_unavailable")
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}
