package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"spacevoice/internal/migrations"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/jackc/pgx/v5"
)

type event struct {
	Online    int      `json:"online,omitempty"`
	Type      string   `json:"type"`
	ChannelID string   `json:"channel_id,omitempty"`
	Message   *message `json:"message,omitempty"`
	Error     string   `json:"error,omitempty"`
}

type subscriber struct {
	userID      string
	wantsOnline bool
	lastOnline  int // guarded by eventHub.mu
	sessionID   string
	channelID   string // guarded by eventHub.mu
	cancel      context.CancelFunc
	out         chan event
}

type eventHub struct {
	mu                 sync.Mutex
	healthy            bool
	permissionsVersion uint64
	count              int
	bySession          map[string]map[*subscriber]struct{}
	byChannel          map[string]map[*subscriber]struct{}
}

func (h *eventHub) ready() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.healthy
}

func (h *eventHub) setReady(healthy bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.healthy = healthy
	if !healthy {
		for _, clients := range h.bySession {
			for client := range clients {
				client.cancel()
			}
		}
	}
}

func (h *eventHub) add(client *subscriber) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.healthy || h.count >= 4096 || len(h.bySession[client.sessionID]) >= 8 {
		return false
	}
	if h.bySession == nil {
		h.bySession = make(map[string]map[*subscriber]struct{})
		h.byChannel = make(map[string]map[*subscriber]struct{})
	}
	if h.bySession[client.sessionID] == nil {
		h.bySession[client.sessionID] = make(map[*subscriber]struct{})
	}
	h.bySession[client.sessionID][client] = struct{}{}
	h.count++
	return true
}

func (h *eventHub) remove(client *subscriber) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.detach(client)
	delete(h.bySession[client.sessionID], client)
	if len(h.bySession[client.sessionID]) == 0 {
		delete(h.bySession, client.sessionID)
	}
	h.count--
}

func (h *eventHub) detach(client *subscriber) {
	if client.channelID == "" {
		return
	}
	delete(h.byChannel[client.channelID], client)
	if len(h.byChannel[client.channelID]) == 0 {
		delete(h.byChannel, client.channelID)
	}
	client.channelID = ""
}

func (h *eventHub) accessVersion() uint64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.permissionsVersion
}

func (h *eventHub) subscribe(client *subscriber, id string, version uint64, presence bool) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	// Recheck if a permissions change raced the database lookup.
	if version != h.permissionsVersion {
		return false
	}
	h.detach(client)
	if h.byChannel[id] == nil {
		h.byChannel[id] = make(map[*subscriber]struct{})
	}
	client.channelID = id
	client.lastOnline = 0
	client.wantsOnline = presence
	h.byChannel[id][client] = struct{}{}
	offer(client, event{Type: "subscribed", ChannelID: id})
	return true
}

func (h *eventHub) hasSubscribers(channelID string) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.byChannel[channelID]) > 0
}

func (h *eventHub) publish(m message) {
	h.mu.Lock()
	defer h.mu.Unlock()
	kind := "message.created"
	if m.Revision > 1 {
		kind = "message.updated"
	}
	for client := range h.byChannel[m.ChannelID] {
		offer(client, event{Type: kind, ChannelID: m.ChannelID, Message: &m})
	}
}

func (h *eventHub) revoke(id string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for client := range h.bySession[id] {
		client.cancel()
	}
}

func offer(client *subscriber, event event) {
	select {
	case client.out <- event:
	default:
		client.cancel()
	}
}

func (s *Server) events(w http.ResponseWriter, r *http.Request) {
	if !s.hub.ready() {
		fail(w, http.StatusServiceUnavailable, "events_unavailable")
		return
	}
	select {
	case s.requests <- struct{}{}:
	default:
		fail(w, http.StatusServiceUnavailable, "server_busy")
		return
	}
	authCtx, stopAuth := context.WithTimeout(r.Context(), 5*time.Second)
	current, ok := s.getSession(w, r.WithContext(authCtx), true)
	stopAuth()
	<-s.requests
	if !ok {
		return
	}

	ctx, cancel := context.WithDeadline(r.Context(), current.ExpiresAt)
	defer cancel()
	client := &subscriber{userID: current.User.ID, sessionID: current.ID, cancel: cancel, out: make(chan event, 32)}
	if !s.hub.add(client) {
		fail(w, http.StatusServiceUnavailable, "events_busy")
		return
	}
	defer s.hub.remove(client)

	// Recheck after attaching so a simultaneous logout cannot miss this connection.
	checkCtx, stopCheck := context.WithTimeout(ctx, 3*time.Second)
	var active bool
	err := s.db.QueryRow(checkCtx, "SELECT EXISTS(SELECT 1 FROM sessions WHERE id=$1 AND revoked_at IS NULL AND expires_at>now())", current.ID).Scan(&active)
	stopCheck()
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if !active || ctx.Err() != nil {
		fail(w, http.StatusUnauthorized, "invalid_session")
		return
	}
	// getSession already checked the complete origin, including scheme and port.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(2048)
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		defer cancel()
		s.readEvents(ctx, conn, client, current.User.ID)
	}()
	var presence string
	if r.URL.Query().Get("temporary") == "1" {
		presence = current.User.ID
	}
	s.writeEvents(ctx, conn, client, presence)
	cancel()
	<-readDone
}

func (s *Server) readEvents(ctx context.Context, conn *websocket.Conn, client *subscriber, userID string) {
	started := time.Now()
	var count int
	for {
		var request struct {
			Presence  bool   `json:"presence,omitempty"`
			Type      string `json:"type"`
			ChannelID string `json:"channel_id"`
		}
		if err := wsjson.Read(ctx, conn, &request); err != nil {
			return
		}
		if time.Since(started) >= time.Second {
			started, count = time.Now(), 0
		}
		count++
		if count > 10 {
			return
		}
		if request.Type != "subscribe" || !validUUID(request.ChannelID) {
			offer(client, event{Type: "error", Error: "invalid_subscription"})
			continue
		}
		check, cancel := context.WithTimeout(ctx, 3*time.Second)
		var err error
		for {
			version := s.hub.accessVersion()
			err = s.canAccessChannel(check, request.ChannelID, userID, "text")
			if err != nil || s.hub.subscribe(client, request.ChannelID, version, request.Presence) {
				break
			}
		}
		cancel()
		if errors.Is(err, pgx.ErrNoRows) {
			offer(client, event{Type: "error", ChannelID: request.ChannelID, Error: "channel_not_found"})
			continue
		}
		if err != nil {
			return
		}
	}
}

func (s *Server) writeEvents(ctx context.Context, conn *websocket.Conn, client *subscriber, presence string) {
	period := 30 * time.Second
	if presence != "" {
		period = 20 * time.Second
	}
	heartbeat := time.NewTimer(period)
	defer heartbeat.Stop()
	if presence != "" {
		// Renew immediately when a guest reconnects near the end of the grace period.
		heartbeat.Reset(0)
	}
	for {
		select {
		case <-ctx.Done():
			return
		case e := <-client.out:
			write, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := wsjson.Write(write, conn, e)
			cancel()
			if err != nil {
				return
			}
		case <-heartbeat.C:
			heartbeat.Reset(period)
			ping, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := conn.Ping(ping)
			if err == nil && presence != "" {
				_, err = s.db.Exec(ping, `UPDATE space_members SET temporary_until=now()+interval '60 seconds'
                    WHERE user_id=$1 AND temporary_until>now()`, presence)
			}
			cancel()
			if err != nil {
				return
			}
		}
	}
}

// Listen uses one dedicated connection per process. Chat history remains in PostgreSQL.
func (s *Server) Listen(ctx context.Context, config *pgx.ConnConfig) {
	for ctx.Err() == nil {
		check, stop := context.WithTimeout(ctx, 3*time.Second)
		compatible, err := migrations.Compatible(check, s.db)
		stop()
		if err == nil && compatible {
			err = s.listen(ctx, config)
		} else if err == nil {
			err = errors.New("schema requires migration")
		}
		s.hub.setReady(false)
		if ctx.Err() != nil {
			return
		}
		s.log.Warn("event listener disconnected", "error_type", errorType(err))
		select {
		case <-ctx.Done():
		case <-time.After(time.Second):
		}
	}
}

func (s *Server) listen(ctx context.Context, config *pgx.ConnConfig) error {
	connect, finish := context.WithTimeout(ctx, 5*time.Second)
	conn, err := pgx.ConnectConfig(connect, config.Copy())
	finish()
	if err != nil {
		return err
	}
	defer func() {
		closeCtx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = conn.Close(closeCtx)
	}()
	if _, err := conn.Exec(ctx, "LISTEN spacevoice_events"); err != nil {
		return err
	}
	workers, stop := context.WithCancel(ctx)
	q := newDeliveryQueue(workers, &s.hub, s.loadEvent)
	q.wg.Go(func() { s.pruneLimits(workers) })
	q.wg.Go(func() { s.pruneGuests(workers) })
	q.wg.Go(func() { s.trackChatPresence(workers) })
	defer func() {
		s.hub.setReady(false)
		stop()
		q.wg.Wait()
	}()
	s.hub.setReady(true)
	for {
		notification, err := conn.WaitForNotification(ctx)
		if err != nil {
			return err
		}
		kind, payload, _ := strings.Cut(notification.Payload, ":")
		switch kind {
		case "session":
			s.hub.revoke(payload)
		case "permissions":
			s.hub.mu.Lock()
			s.hub.permissionsVersion++
			s.hub.mu.Unlock()
			s.hub.disconnectChannel(payload)
		case "message":
			channelID, messageID, ok := strings.Cut(payload, ":")
			if !ok || !validUUID(channelID) || !validUUID(messageID) || !s.hub.hasSubscribers(channelID) {
				continue
			}
			q.enqueue(channelID, messageID)
		}
	}
}

func (s *Server) loadEvent(ctx context.Context, channelID, messageID string) (message, error) {
	return readMessage(s.db.QueryRow(ctx, "SELECT "+messageColumns+" FROM messages WHERE channel_id=$1 AND id=$2", channelID, messageID))
}

func (s *Server) pruneLimits(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, err := s.db.Exec(ctx, `
				DELETE FROM auth_limits WHERE key_hash IN (
					SELECT key_hash FROM auth_limits WHERE expires_at <= now()
					ORDER BY expires_at LIMIT 10000 FOR UPDATE SKIP LOCKED
				)`)
			if err != nil && ctx.Err() == nil {
				s.log.Warn("auth limit cleanup failed", "error_type", errorType(err))
			}
		}
	}
}

// A lease survives a tab refresh or a short network interruption. Any open
// client can renew it. Assignment of a role clears the deadline permanently.
func (s *Server) pruneGuests(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := s.expireGuests(ctx); err != nil && ctx.Err() == nil {
				s.log.Warn("guest cleanup failed", "error_type", errorType(err))
			}
		}
	}
}

func (s *Server) expireGuests(ctx context.Context) error {
	_, err := s.db.Exec(ctx, `WITH expired AS (
    SELECT space_id,user_id FROM space_members WHERE temporary_until<=now() AND role='member'
    ORDER BY temporary_until LIMIT 500 FOR UPDATE SKIP LOCKED
 ), removed AS (
    DELETE FROM space_members m USING expired e WHERE m.space_id=e.space_id AND m.user_id=e.user_id
    RETURNING m.space_id,m.user_id
 ), grants AS (
    DELETE FROM channel_members cm USING removed r,server_channels c
    WHERE cm.channel_id=c.id AND cm.user_id=r.user_id AND c.space_id=r.space_id
 )
 SELECT pg_notify('spacevoice_events','permissions:'||id::text) FROM server_channels
 WHERE space_id IN (SELECT space_id FROM removed) AND kind='text'`)
	return err
}
