package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"spacevoice/internal/migrations"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Config struct {
	InviteKey              []byte
	TrustedProxy           string
	Origin                 string
	LiveKitURL             string
	LiveKitKey             string
	LiveKitSecret          string
	LiveKitReconcileAccess bool
	WebDir                 string
}

type Server struct {
	db           *pgxpool.Pool
	log          *slog.Logger
	config       Config
	secure       bool
	hub          eventHub
	requests     chan struct{}
	fileSlots    chan struct{}
	hashSlots    chan struct{}
	trustedProxy netip.Addr
	dummyHash    string
}

func New(db *pgxpool.Pool, logger *slog.Logger, config Config) (*Server, error) {
	if len(config.InviteKey) < 32 {
		return nil, errors.New("invite key must have at least 32 bytes")
	}
	origin, err := url.Parse(config.Origin)
	if err != nil || origin.Hostname() == "" || origin.User != nil || origin.Path != "" ||
		origin.RawQuery != "" || origin.ForceQuery || origin.Fragment != "" ||
		(origin.Scheme != "https" && !(origin.Scheme == "http" && isLoopback(origin.Hostname()))) {
		return nil, errors.New("APP_ORIGIN must be an HTTPS origin or a loopback HTTP origin")
	}
	var proxy netip.Addr
	if config.TrustedProxy != "" {
		proxy, err = netip.ParseAddr(config.TrustedProxy)
		if err != nil || proxy.Zone() != "" || proxy.IsUnspecified() {
			return nil, errors.New("TRUSTED_PROXY_IP must be a single proxy IP")
		}
	}
	if config.LiveKitReconcileAccess && config.LiveKitURL == "" {
		return nil, errors.New("LIVEKIT_RECONCILE_ACCESS requires LIVEKIT_URL")
	}
	if config.LiveKitURL != "" || config.LiveKitKey != "" || config.LiveKitSecret != "" {
		media, err := url.Parse(config.LiveKitURL)
		if err != nil || media.Hostname() == "" || media.User != nil ||
			(media.Scheme != "wss" && !(media.Scheme == "ws" && isLoopback(media.Hostname()))) ||
			config.LiveKitKey == "" || len(config.LiveKitSecret) < 32 {
			return nil, errors.New("LiveKit requires a WSS URL (WS on loopback), API key and a secret of at least 32 bytes")
		}
	}
	if config.WebDir != "" {
		index, err := os.Stat(filepath.Join(config.WebDir, "index.html"))
		if err != nil || !index.Mode().IsRegular() {
			return nil, errors.New("WEB_DIR must contain the web build, including index.html")
		}
	}
	dummy, err := passwordHash("placeholder-for-missing-accounts")
	if err != nil {
		return nil, err
	}
	return &Server{
		db: db, log: logger, config: config, secure: origin.Scheme == "https",
		requests: make(chan struct{}, 256), fileSlots: make(chan struct{}, 4), hashSlots: make(chan struct{}, 4),
		dummyHash: dummy, trustedProxy: proxy.Unmap(),
	}, nil
}

func isLoopback(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		reply(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /readyz", s.ready)
	mux.HandleFunc("POST /v1/auth/register", s.request(s.register))
	mux.HandleFunc("POST /v1/auth/login", s.request(s.login))
	mux.HandleFunc("POST /v1/auth/logout", s.request(s.authenticated(s.logout)))
	mux.HandleFunc("POST /v1/feedback", s.request(s.authenticated(s.createFeedback)))
	mux.HandleFunc("GET /v1/me", s.request(s.authenticated(s.me)))
	mux.HandleFunc("PATCH /v1/me", s.request(s.authenticated(s.updateProfile)))
	mux.HandleFunc("GET /v1/spaces", s.request(s.authenticated(s.listSpaces)))
	mux.HandleFunc("POST /v1/spaces", s.request(s.authenticated(s.createSpace)))
	s.registerSpaceSettings(mux)
	mux.HandleFunc("GET /v1/spaces/{id}/channels", s.request(s.authenticated(s.listChannels)))
	mux.HandleFunc("GET /v1/spaces/{id}/voice-presence", s.request(s.authenticated(s.voicePresence)))
	mux.HandleFunc("GET /v1/spaces/{id}/members", s.request(s.authenticated(s.listMembers)))
	mux.HandleFunc("POST /v1/spaces/{id}/channels", s.request(s.authenticated(s.createChannel)))
	mux.HandleFunc("POST /v1/spaces/{id}/invites", s.request(s.authenticated(s.createInvite)))
	mux.HandleFunc("POST /v1/invites/accept", s.request(s.authenticated(s.acceptInvite)))
	mux.HandleFunc("POST /v1/channels/{id}/copy", s.request(s.authenticated(s.copyChannel)))
	mux.HandleFunc("DELETE /v1/channels/{id}", s.request(s.authenticated(s.deleteChannel)))
	mux.HandleFunc("PATCH /v1/channels/{id}", s.request(s.authenticated(s.updateChannel)))
	mux.HandleFunc("GET /v1/channels/{id}/permissions", s.request(s.authenticated(s.channelPermissions)))
	mux.HandleFunc("POST /v1/channels/{id}/members", s.request(s.authenticated(s.addChannelMember)))
	mux.HandleFunc("GET /v1/activity", s.request(s.authenticated(s.activity)))
	mux.HandleFunc("PUT /v1/channels/{id}/read", s.request(s.authenticated(s.markRead)))
	mux.HandleFunc("PUT /v1/messages/{id}/pin", s.request(s.authenticated(s.changeMessage)))
	mux.HandleFunc("GET /v1/channels/{id}/messages", s.request(s.authenticated(s.listMessages)))
	for _, route := range []string{"PATCH /v1/messages/{id}", "DELETE /v1/messages/{id}", "PUT /v1/messages/{id}/reaction"} {
		mux.HandleFunc(route, s.request(s.authenticated(s.changeMessage)))
	}
	mux.HandleFunc("GET /v1/messages/{id}/file", s.fileRequest(s.authenticated(s.downloadFile)))
	mux.HandleFunc("POST /v1/channels/{id}/messages", s.fileRequest(s.authenticated(s.createMessage)))
	mux.HandleFunc("POST /v1/channels/{id}/voice-token", s.request(s.authenticated(s.voiceToken)))
	mux.HandleFunc("GET /v1/events", s.events)
	mux.HandleFunc("/v1/", func(w http.ResponseWriter, _ *http.Request) {
		fail(w, http.StatusNotFound, "route_not_found")
	})
	if s.config.WebDir != "" {
		mux.Handle("/", http.FileServer(http.Dir(s.config.WebDir)))
	}
	return mux
}

// Bound concurrent byte buffers and allow time for slower transfers.
func (s *Server) fileRequest(next http.HandlerFunc) http.HandlerFunc {
	regular := s.request(next)
	return func(w http.ResponseWriter, r *http.Request) {
		media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if r.Method == http.MethodPost && media != "multipart/form-data" {
			regular(w, r)
			return
		}
		select {
		case s.fileSlots <- struct{}{}:
			defer func() { <-s.fileSlots }()
		default:
			fail(w, http.StatusServiceUnavailable, "server_busy")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()
		deadline, _ := ctx.Deadline()
		controller := http.NewResponseController(w)
		controller.SetReadDeadline(deadline)
		controller.SetWriteDeadline(deadline)
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) request(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		select {
		case s.requests <- struct{}{}:
			defer func() { <-s.requests }()
		default:
			w.Header().Set("Retry-After", "1")
			fail(w, http.StatusServiceUnavailable, "server_busy")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	schema, err := migrations.Compatible(ctx, s.db)
	if err != nil || !schema || !s.hub.ready() {
		fail(w, http.StatusServiceUnavailable, "not_ready")
		return
	}
	reply(w, http.StatusOK, map[string]string{"status": "ready"})
}

func reply(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if value != nil {
		_ = json.NewEncoder(w).Encode(value)
	}
}

func replyList[T any](s *Server, w http.ResponseWriter, r *http.Request, sql string, args ...any) {
	rows, err := s.db.Query(r.Context(), sql, args...)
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

func fail(w http.ResponseWriter, status int, code string) {
	reply(w, status, map[string]string{"error": code})
}

func (s *Server) databaseError(w http.ResponseWriter, r *http.Request, err error) {
	if databaseUnavailable(err) || errors.Is(r.Context().Err(), context.DeadlineExceeded) {
		w.Header().Set("Retry-After", "1")
		fail(w, http.StatusServiceUnavailable, "database_unavailable")
		return
	}
	// Database details can contain a user's input.
	s.log.Error("database request failed", "route", r.Pattern, "error_type", errorType(err))
	fail(w, http.StatusInternalServerError, "internal_error")
}

func databaseUnavailable(err error) bool {
	var pg *pgconn.PgError
	if errors.As(err, &pg) {
		switch pg.Code {
		case "57014", "53300", "57P01", "57P02", "57P03":
			return true
		default:
			return strings.HasPrefix(pg.Code, "08")
		}
	}
	var network *net.OpError
	var dns *net.DNSError
	return errors.As(err, &network) || errors.As(err, &dns) || pgconn.Timeout(err) ||
		errors.Is(err, context.DeadlineExceeded) || errors.Is(err, syscall.ECONNREFUSED) ||
		errors.Is(err, syscall.ECONNRESET) || errors.Is(err, syscall.EPIPE) ||
		errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF)
}

func errorType(err error) string {
	var postgres *pgconn.PgError
	if errors.As(err, &postgres) {
		return postgres.Code
	}
	return "database_operation"
}

func conflict(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

func readJSON(w http.ResponseWriter, r *http.Request, value any) bool {
	return readJSONLimit(w, r, value, 16<<10)
}

func readJSONLimit(w http.ResponseWriter, r *http.Request, value any, limitBytes int64) bool {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "json_required")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, limitBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(value); err == nil {
		err = decoder.Decode(new(any))
		if err == io.EOF {
			return true
		}
	}
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		fail(w, http.StatusRequestEntityTooLarge, "body_too_large")
	} else {
		fail(w, http.StatusBadRequest, "invalid_json")
	}
	return false
}

func validUUID(value string) bool {
	var id pgtype.UUID
	return len(value) == 36 && id.Scan(value) == nil && id.Valid && id.String() == value
}

func validText(value string, maxLength int) bool {
	return strings.TrimSpace(value) != "" && utf8.RuneCountInString(value) <= maxLength &&
		!strings.ContainsRune(value, 0)
}

func begin(ctx context.Context, db *pgxpool.Pool) (pgx.Tx, error) {
	return db.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
}

func rollback(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}
