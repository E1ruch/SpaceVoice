package api

import (
	"context"
	"crypto/rand"
	"time"

	"github.com/jackc/pgx/v5"
)

// Snapshot under the hub lock, then do one batch per replica outside the lock.
// A user can have several tabs, including tabs connected to different replicas.
func (h *eventHub) channelUsers() map[string][]string {
	h.mu.Lock()
	defer h.mu.Unlock()
	channels := make(map[string][]string, len(h.byChannel))
	for id, clients := range h.byChannel {
		for client := range clients {
			channels[id] = append(channels[id], client.userID)
		}
	}
	return channels
}

func (h *eventHub) publishOnline(channel string, count int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for client := range h.byChannel[channel] {
		if client.wantsOnline && client.lastOnline != count {
			client.lastOnline = count
			offer(client, event{Type: "channel.presence", ChannelID: channel, Online: count})
		}
	}
}

func (s *Server) trackChatPresence(ctx context.Context) {
	replica := rand.Text()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	active := false
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_, _ = s.db.Exec(cleanup, "DELETE FROM chat_presence WHERE replica=$1", replica)
	}()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			channels := s.hub.channelUsers()
			if len(channels) == 0 && !active {
				continue
			}
			check, cancel := context.WithTimeout(ctx, 1500*time.Millisecond)
			err := s.syncChatPresence(check, replica, channels)
			cancel()
			if err == nil {
				active = len(channels) > 0
			}
		}
	}
}

func (s *Server) syncChatPresence(ctx context.Context, replica string, channels map[string][]string) error {
	// Use a single snapshot for the remote instances and the current set of local
	// users. A crashed replica stops contributing even if its cleanup never ran.
	rows, err := s.db.Query(ctx, `
 WITH saved AS (
   INSERT INTO chat_presence(replica,channels,expires_at)
   VALUES($1,$2::jsonb,now()+interval '8 seconds')
   ON CONFLICT(replica) DO UPDATE SET channels=excluded.channels,expires_at=excluded.expires_at
   RETURNING channels
 ), expired AS (
   DELETE FROM chat_presence WHERE expires_at<=now() AND replica<>$1
 ), snapshots AS (
   SELECT channels FROM saved UNION ALL
   SELECT channels FROM chat_presence WHERE replica<>$1 AND expires_at>now()
 )
 SELECT c.key,count(DISTINCT u.id)
 FROM snapshots CROSS JOIN LATERAL jsonb_each(channels) c
 CROSS JOIN LATERAL jsonb_array_elements_text(c.value) u(id)
 WHERE $2::jsonb ? c.key GROUP BY c.key`, replica, channels)
	if err != nil {
		return err
	}
	var id string
	var count int
	_, err = pgx.ForEachRow(rows, []any{&id, &count}, func() error {
		s.hub.publishOnline(id, count)
		return nil
	})
	return err
}
