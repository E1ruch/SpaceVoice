package api

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/errgroup"
)

type voicePerson struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Muted bool   `json:"muted"`
	Live  bool   `json:"live,omitempty"`
}

func (s *Server) voicePresence(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireSpace(w, r, id, current.User.ID, membership) {
		return
	}
	result := make(map[string][]voicePerson)
	if s.config.LiveKitURL == "" {
		reply(w, http.StatusOK, result)
		return
	}
	rows, err := s.db.Query(r.Context(), `SELECT c.id FROM server_channels c
 JOIN member_access m ON m.space_id=c.space_id
 WHERE c.space_id=$1 AND m.user_id=$2 AND c.kind='voice' AND m.can_voice AND `+channelAccess, id, current.User.ID)
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	rooms, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		s.databaseError(w, r, err)
		return
	}
	if len(rooms) > 0 {
		ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		err = newVoiceModeration(s.config).presence(ctx, rooms, result)
		if err != nil {
			fail(w, http.StatusServiceUnavailable, "voice_unavailable")
			return
		}
	}
	reply(w, http.StatusOK, result)
}

func (m *voiceModeration) presence(ctx context.Context, rooms []string, result map[string][]voicePerson) error {
	var open struct {
		Rooms []struct {
			Name string `json:"name"`
		} `json:"rooms"`
	}
	if err := m.call(ctx, "ListRooms", "", map[string][]string{"names": rooms}, &open); err != nil {
		return err
	}
	// Only query authorized IDs even if the media server ignores the names filter.
	active := make(map[string]bool)
	for _, room := range open.Rooms {
		active[room.Name] = true
	}
	var mu sync.Mutex
	var workers errgroup.Group
	workers.SetLimit(4)
	for _, room := range rooms {
		if !active[room] {
			continue
		}
		workers.Go(func() error {
			var data struct {
				Participants []struct {
					Identity   string `json:"identity"`
					Name       string `json:"name"`
					State      string `json:"state"`
					Permission struct {
						Hidden bool `json:"hidden"`
					} `json:"permission"`
					Tracks []struct {
						Source string `json:"source"`
						Muted  bool   `json:"muted"`
					} `json:"tracks"`
				} `json:"participants"`
			}
			err := m.call(ctx, "ListParticipants", room, map[string]string{"room": room}, &data)
			if errors.Is(err, errVoicePeerGone) {
				return nil
			}
			if err != nil {
				return err
			}
			var people []voicePerson
			for _, p := range data.Participants {
				if !validUUID(p.Identity) || p.Permission.Hidden || p.State == "DISCONNECTED" {
					continue
				}
				person := voicePerson{ID: p.Identity, Name: p.Name, Muted: true}
				for _, track := range p.Tracks {
					if track.Source == "MICROPHONE" && !track.Muted {
						person.Muted = false
					}
					if track.Source == "SCREEN_SHARE" && !track.Muted {
						person.Live = true
					}
				}
				people = append(people, person)
			}
			if len(people) > 0 {
				mu.Lock()
				result[room] = people
				mu.Unlock()
			}
			return nil
		})
	}
	return workers.Wait()
}
