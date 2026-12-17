package api

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http/httptest"
	"syscall"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

func TestDatabaseError(t *testing.T) {
	s := Server{log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	for _, tc := range []struct {
		err    error
		status int
		retry  string
	}{
		{syscall.ECONNREFUSED, 503, "1"},
		{fmt.Errorf("connect: %w", &net.OpError{Op: "dial", Err: syscall.ECONNREFUSED}), 503, "1"},
		{&pgconn.PgError{Code: "57P03"}, 503, "1"},
		{&pgconn.PgError{Code: "42601"}, 500, ""},
	} {
		w := httptest.NewRecorder()
		s.databaseError(w, httptest.NewRequest("GET", "/", nil), tc.err)
		if w.Code != tc.status || w.Header().Get("Retry-After") != tc.retry {
			t.Errorf("%v: %d %v", tc.err, w.Code, w.Header())
		}
	}
}

func watch(t *testing.T, h *eventHub, id string) (context.Context, <-chan event) {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	s := &subscriber{sessionID: id, cancel: cancel, out: make(chan event, 32)}
	if !h.add(s) {
		cancel()
		t.Fatal("subscription rejected")
	}
	t.Cleanup(func() { cancel(); h.remove(s) })
	h.subscribe(s, id, h.accessVersion(), false)
	<-s.out
	return ctx, s.out
}

func TestDeliveryIsolation(t *testing.T) {
	var h eventHub
	h.setReady(true)
	a, _ := watch(t, &h, "a")
	b, out := watch(t, &h, "b")
	revoked, _ := watch(t, &h, "other")
	started := make(chan struct{})
	release := make(chan struct{})
	attempts := 0
	q := newDeliveryQueue(t.Context(), &h, func(ctx context.Context, id, msg string) (message, error) {
		if id == "a" {
			attempts++
			if attempts == 1 {
				close(started)
			}
			select {
			case <-release:
			case <-ctx.Done():
			}
			return message{}, syscall.ECONNREFUSED
		}
		return message{ChannelID: id, ID: msg}, nil
	})
	q.enqueue("a", "blocked")
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("read did not start")
	}
	q.enqueue("b", "one")
	q.enqueue("b", "two")
	h.revoke("other")
	if revoked.Err() == nil {
		t.Fatal("revocation blocked")
	}
	for _, want := range []string{"one", "two"} {
		select {
		case got := <-out:
			if got.Message == nil || got.Message.ID != want {
				t.Fatalf("expected %s, got %+v", want, got)
			}
		case <-time.After(time.Second):
			t.Fatal("unrelated channel blocked")
		}
	}
	close(release)
	q.wg.Wait()
	if attempts != 2 || a.Err() == nil || b.Err() != nil || !h.ready() {
		t.Fatal("failed read was not isolated or retried")
	}
	h.setReady(false)
	if b.Err() == nil || h.ready() {
		t.Fatal("LISTEN failure did not disconnect all subscribers")
	}
}

func TestDeliveryOverflow(t *testing.T) {
	var h eventHub
	h.setReady(true)
	a, _ := watch(t, &h, "a")
	b, _ := watch(t, &h, "b")
	release := make(chan struct{})
	q := newDeliveryQueue(t.Context(), &h, func(ctx context.Context, id, msg string) (message, error) {
		select {
		case <-release:
		case <-ctx.Done():
		}
		return message{ChannelID: id, ID: msg}, nil
	})
	for range 65 {
		q.enqueue("a", "busy")
	}
	if a.Err() == nil || b.Err() != nil || !h.ready() {
		t.Error("wrong subscribers canceled on overflow")
	}
	close(release)
	q.wg.Wait()
}
