package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"spacevoice/internal/api"
	"spacevoice/internal/migrations"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	if err := run(logger); err != nil {
		logger.Error("server stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	if len(os.Args) > 2 || (len(os.Args) == 2 && os.Args[1] != "migrate") {
		return errors.New("usage: spacevoice [migrate]")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return errors.New("DATABASE_URL is required")
	}
	dbConfig, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return errors.New("invalid DATABASE_URL")
	}
	max, err := strconv.ParseInt(env("DB_MAX_CONNS", "16"), 10, 32)
	if err != nil || max < 2 {
		return errors.New("DB_MAX_CONNS must be an integer of at least 2")
	}
	dbConfig.MaxConns = int32(max)
	dbConfig.ConnConfig.ConnectTimeout = 5 * time.Second
	dbConfig.ConnConfig.RuntimeParams["statement_timeout"] = "5000"
	dbConfig.ConnConfig.RuntimeParams["idle_in_transaction_session_timeout"] = "10000"
	pool, err := pgxpool.NewWithConfig(ctx, dbConfig)
	if err != nil {
		return fmt.Errorf("init database pool: %w", err)
	}
	defer pool.Close()
	if len(os.Args) == 2 {
		migrationCtx, cancel := context.WithTimeout(ctx, time.Minute)
		defer cancel()
		return migrations.Up(migrationCtx, pool)
	}

	key, err := inviteKey()
	if err != nil {
		return err
	}
	app, err := api.New(pool, logger, api.Config{
		InviteKey:              key,
		TrustedProxy:           os.Getenv("TRUSTED_PROXY_IP"),
		Origin:                 strings.TrimRight(env("APP_ORIGIN", "http://localhost:3000"), "/"),
		LiveKitURL:             os.Getenv("LIVEKIT_URL"),
		LiveKitKey:             os.Getenv("LIVEKIT_API_KEY"),
		LiveKitSecret:          os.Getenv("LIVEKIT_API_SECRET"),
		LiveKitReconcileAccess: env("LIVEKIT_RECONCILE_ACCESS", "false") == "true",
		WebDir:                 os.Getenv("WEB_DIR"),
	})
	if err != nil {
		return err
	}
	eventsDone := make(chan struct{})
	go func() {
		defer close(eventsDone)
		app.Listen(ctx, dbConfig.ConnConfig)
	}()
	voiceDone := make(chan struct{})
	go func() {
		defer close(voiceDone)
		app.ReconcileVoiceAccess(ctx)
	}()
	srv := &http.Server{
		Addr:              env("HTTP_ADDR", "127.0.0.1:8080"),
		Handler:           app.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.ListenAndServe() }()
	logger.Info("listening", "address", srv.Addr)
	select {
	case err = <-serveErr:
		stop()
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	shutdownErr := srv.Shutdown(shutdown)
	<-eventsDone
	<-voiceDone
	if err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return shutdownErr
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
