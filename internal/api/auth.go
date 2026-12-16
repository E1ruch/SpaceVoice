package api

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/mail"
	"net/netip"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"golang.org/x/crypto/argon2"
)

const sessionCookie = "spacevoice_session"

type user struct {
	Avatar      []byte `json:"avatar,omitempty"`
	ID          string `json:"id"`
	Email       string `json:"email"`
	DisplayName string `json:"display_name"`
}

type session struct {
	ID        string
	User      user
	ExpiresAt time.Time
}

type authInput struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type registrationInput struct {
	authInput
	DisplayName string `json:"display_name"`
}

func passwordHash(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	hash := argon2.IDKey([]byte(password), salt, 2, 19*1024, 1, 32)
	return "argon2id-v1$" + base64.RawStdEncoding.EncodeToString(append(salt, hash...)), nil
}

func verifyPassword(password, stored string) bool {
	version, encoded, ok := strings.Cut(stored, "$")
	data, err := base64.RawStdEncoding.DecodeString(encoded)
	if !ok || version != "argon2id-v1" || err != nil || len(data) != 48 {
		return false
	}
	hash := argon2.IDKey([]byte(password), data[:16], 2, 19*1024, 1, 32)
	return subtle.ConstantTimeCompare(hash, data[16:]) == 1
}

func newToken() (string, []byte, error) {
	data := make([]byte, 32)
	if _, err := rand.Read(data); err != nil {
		return "", nil, err
	}
	sum := sha256.Sum256(data)
	return base64.RawURLEncoding.EncodeToString(data), sum[:], nil
}

func tokenHash(token string) []byte {
	if len(token) != 43 {
		return nil
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(data) != 32 {
		return nil
	}
	sum := sha256.Sum256(data)
	return sum[:]
}

func checkCredentials(w http.ResponseWriter, input *authInput, minPassword int) bool {
	input.Email = strings.ToLower(strings.TrimSpace(input.Email))
	email, err := mail.ParseAddress(input.Email)
	if err != nil || email.Address != input.Email || len(input.Email) > 254 ||
		len(input.Password) > 1024 || utf8.RuneCountInString(input.Password) < minPassword {
		fail(w, http.StatusBadRequest, "invalid_credentials_format")
		return false
	}
	return true
}

func (s *Server) authCapacity(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin != s.config.Origin && !(origin == "" && r.Header.Get("X-SpaceVoice-Client") == "desktop") {
		fail(w, http.StatusForbidden, "invalid_origin")
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if peer, err := netip.ParseAddr(host); err == nil {
		host = peer.Unmap().String()
		if s.trustedProxy.IsValid() && peer.Unmap() == s.trustedProxy {
			values := r.Header.Values("X-Real-IP")
			if len(values) != 1 {
				fail(w, http.StatusBadRequest, "invalid_client_ip")
				return false
			}
			ip, err := netip.ParseAddr(values[0])
			if err != nil || ip.Zone() != "" {
				fail(w, http.StatusBadRequest, "invalid_client_ip")
				return false
			}
			host = ip.Unmap().String()
		}
	}
	return s.allowAuth(w, r, "ip:"+host)
}

// Each key has a one minute window shared by every replica. A blocked IP
// cannot create account keys. Never store raw email addresses or IPs.
func (s *Server) allowAuth(w http.ResponseWriter, r *http.Request, key string) bool {
	sum := sha256.Sum256([]byte(key))
	tag, err := s.db.Exec(r.Context(), `
		INSERT INTO auth_limits AS a (key_hash, expires_at, attempts)
		VALUES ($1, now() + interval '1 minute', 1)
		ON CONFLICT (key_hash) DO UPDATE SET
			attempts = CASE WHEN a.expires_at <= now() THEN 1 ELSE a.attempts + 1 END,
			expires_at = CASE WHEN a.expires_at <= now() THEN excluded.expires_at ELSE a.expires_at END
		WHERE a.expires_at <= now() OR a.attempts < 30`, sum[:])
	if err != nil {
		s.databaseError(w, r, err)
		return false
	}
	if tag.RowsAffected() == 0 {
		w.Header().Set("Retry-After", "60")
		fail(w, http.StatusTooManyRequests, "auth_rate_limited")
		return false
	}
	return true
}

func (s *Server) takeHashSlot(w http.ResponseWriter) bool {
	select {
	case s.hashSlots <- struct{}{}:
		return true
	default:
		w.Header().Set("Retry-After", "1")
		fail(w, http.StatusServiceUnavailable, "auth_busy")
		return false
	}
}

func (s *Server) register(w http.ResponseWriter, r *http.Request) {
	if !s.authCapacity(w, r) {
		return
	}
	var input registrationInput
	if !readJSON(w, r, &input) || !checkCredentials(w, &input.authInput, 12) || !s.allowAuth(w, r, "account:"+input.Email) {
		return
	}
	input.DisplayName = strings.TrimSpace(input.DisplayName)
	if input.DisplayName == "" {
		input.DisplayName = "Игрок"
	}
	if !validText(input.DisplayName, 40) {
		fail(w, http.StatusBadRequest, "invalid_display_name")
		return
	}
	if !s.takeHashSlot(w) {
		return
	}
	hash, err := passwordHash(input.Password)
	<-s.hashSlots
	if err != nil {
		fail(w, http.StatusInternalServerError, "internal_error")
		return
	}
	var account user
	err = s.db.QueryRow(r.Context(), `
		INSERT INTO users (email, display_name, password_hash) VALUES ($1, $2, $3)
		RETURNING id, email, display_name`, input.Email, input.DisplayName, hash).
		Scan(&account.ID, &account.Email, &account.DisplayName)
	if conflict(err) {
		fail(w, http.StatusConflict, "email_in_use")
		return
	}
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusCreated, account)
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	if !s.authCapacity(w, r) {
		return
	}
	var input authInput
	if !readJSON(w, r, &input) || !checkCredentials(w, &input, 1) {
		return
	}
	var account user
	var hash string
	err := s.db.QueryRow(r.Context(), `
		SELECT id, email, display_name, avatar, password_hash FROM users WHERE email = $1`, input.Email).
		Scan(&account.ID, &account.Email, &account.DisplayName, &account.Avatar, &hash)
	missing := errors.Is(err, pgx.ErrNoRows)
	if err != nil && !missing {
		s.databaseError(w, r, err)
		return
	}
	if missing {
		hash = s.dummyHash
	}
	if !s.takeHashSlot(w) {
		return
	}
	valid := verifyPassword(input.Password, hash)
	<-s.hashSlots
	if !valid || missing {
		fail(w, http.StatusUnauthorized, "invalid_credentials")
		return
	}
	token, sum, err := newToken()
	if err != nil {
		fail(w, http.StatusInternalServerError, "internal_error")
		return
	}
	expires := time.Now().UTC().Add(7 * 24 * time.Hour)
	_, err = s.db.Exec(r.Context(), "INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1, $2, $3)", account.ID, sum, expires)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	result := struct {
		User      user      `json:"user"`
		ExpiresAt time.Time `json:"expires_at"`
		Token     string    `json:"token,omitempty"`
	}{User: account, ExpiresAt: expires}
	if r.Header.Get("Origin") == "" {
		result.Token = token
	} else {
		http.SetCookie(w, s.cookie(token, expires))
	}
	reply(w, http.StatusOK, result)
}

func (s *Server) cookie(token string, expires time.Time) *http.Cookie {
	cookie := &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/", Expires: expires,
		HttpOnly: true, Secure: s.secure, SameSite: http.SameSiteLaxMode,
	}
	if token == "" {
		cookie.MaxAge = -1
	}
	return cookie
}

func (s *Server) getSession(w http.ResponseWriter, r *http.Request, forceOrigin bool) (session, bool) {
	var current session
	header := r.Header.Get("Authorization")
	origin := r.Header.Get("Origin")
	var token string
	if header != "" {
		var ok bool
		token, ok = strings.CutPrefix(header, "Bearer ")
		if !ok {
			fail(w, http.StatusUnauthorized, "invalid_session")
			return current, false
		}
		if origin != "" && origin != s.config.Origin {
			fail(w, http.StatusForbidden, "invalid_origin")
			return current, false
		}
	} else {
		if forceOrigin && origin != s.config.Origin {
			fail(w, http.StatusForbidden, "invalid_origin")
			return current, false
		}
		if cookie, err := r.Cookie(sessionCookie); err == nil {
			token = cookie.Value
		}
	}
	sum := tokenHash(token)
	if sum == nil {
		fail(w, http.StatusUnauthorized, "invalid_session")
		return current, false
	}
	err := s.db.QueryRow(r.Context(), `
		SELECT s.id, s.expires_at, u.id, u.email, u.display_name
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`, sum).
		Scan(&current.ID, &current.ExpiresAt, &current.User.ID, &current.User.Email, &current.User.DisplayName)
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, http.StatusUnauthorized, "invalid_session")
		return current, false
	}
	if err != nil {
		s.databaseError(w, r, err)
		return current, false
	}
	return current, true
}

func (s *Server) authenticated(next func(http.ResponseWriter, *http.Request, session)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if current, ok := s.getSession(w, r, r.Method != http.MethodGet && r.Method != http.MethodHead); ok {
			next(w, r, current)
		}
	}
}

func (s *Server) me(w http.ResponseWriter, r *http.Request, current session) {
	// Keep image bytes out of routine session checks.
	err := s.db.QueryRow(r.Context(), "SELECT display_name, avatar FROM users WHERE id=$1", current.User.ID).Scan(&current.User.DisplayName, &current.User.Avatar)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, current.User)
}

func (s *Server) updateProfile(w http.ResponseWriter, r *http.Request, current session) {
	var input struct {
		DisplayName *string `json:"display_name"`
		Avatar      *[]byte `json:"avatar"`
	}
	if !readJSONLimit(w, r, &input, 68<<10) {
		return
	}
	if input.DisplayName == nil && input.Avatar == nil {
		fail(w, http.StatusBadRequest, "invalid_request")
		return
	}
	if input.DisplayName != nil {
		*input.DisplayName = strings.TrimSpace(*input.DisplayName)
		if !validText(*input.DisplayName, 40) || strings.ContainsAny(*input.DisplayName, "\r\n") {
			fail(w, http.StatusBadRequest, "invalid_display_name")
			return
		}
	}
	// Omitted fields are left untouched. An empty avatar restores initials.
	var avatar []byte
	if input.Avatar != nil {
		normalized, err := normalizeLogo(*input.Avatar)
		if err != nil {
			fail(w, http.StatusBadRequest, "invalid_avatar")
			return
		}
		avatar = normalized
	}
	var account user
	err := s.db.QueryRow(r.Context(), `
  UPDATE users SET display_name=COALESCE($2,display_name),
    avatar=CASE WHEN $3 THEN $4::bytea ELSE avatar END
  WHERE id=$1 RETURNING id,email,display_name,avatar`,
		current.User.ID, input.DisplayName, input.Avatar != nil, avatar).
		Scan(&account.ID, &account.Email, &account.DisplayName, &account.Avatar)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	reply(w, http.StatusOK, account)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request, current session) {
	_, err := s.db.Exec(r.Context(), `
		WITH revoked AS (
			UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id
		)
		SELECT pg_notify('spacevoice_events', 'session:' || id::text) FROM revoked`, current.ID)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	s.hub.revoke(current.ID)
	http.SetCookie(w, s.cookie("", time.Unix(1, 0).UTC()))
	reply(w, http.StatusNoContent, nil)
}
