package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"golang.org/x/sync/errgroup"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const voiceAccessInterval = 3 * time.Second

type roomAdminGrant struct {
	RoomList  bool   `json:"roomList,omitempty"`
	RoomAdmin bool   `json:"roomAdmin,omitempty"`
	Room      string `json:"room,omitempty"`
}

type voiceModeration struct {
	endpoint    *url.URL
	key, secret string
	client      *http.Client
}

func newVoiceModeration(config Config) *voiceModeration {
	endpoint, _ := url.Parse(config.LiveKitURL) // checked by New
	endpoint.Scheme = map[string]string{"ws": "http", "wss": "https"}[endpoint.Scheme]
	endpoint.RawQuery, endpoint.Fragment, endpoint.RawPath = "", "", ""
	endpoint.Path = strings.TrimRight(endpoint.Path, "/") + "/twirp/livekit.RoomService/"
	return &voiceModeration{endpoint: endpoint, key: config.LiveKitKey, secret: config.LiveKitSecret, client: &http.Client{
		Timeout:       2 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (m *voiceModeration) call(ctx context.Context, method, room string, input, output any) error {
	grant := roomAdminGrant{RoomList: room == "", RoomAdmin: room != "", Room: room}
	claims := struct {
		jwt.RegisteredClaims
		Video roomAdminGrant `json:"video"`
	}{
		jwt.RegisteredClaims{Issuer: m.key, ExpiresAt: jwt.NewNumericDate(time.Now().Add(25 * time.Second))}, grant,
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(m.secret))
	if err != nil {
		return err
	}
	body, err := json.Marshal(input)
	if err != nil {
		return err
	}
	endpoint := *m.endpoint
	endpoint.Path += method
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound && method != "ListRooms" {
		var twirp struct {
			Code string `json:"code"`
		}
		if json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&twirp) == nil && twirp.Code == "not_found" {
			return errVoicePeerGone
		}
	}
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("LiveKit %s: HTTP %d", method, resp.StatusCode)
	}
	if output == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(output)
}

var errVoicePeerGone = errors.New("LiveKit room or participant is no longer present")

// ReconcileVoiceAccess is a bounded polling worker for managed media rooms. It
// checks the same effective access rules as voiceToken, including inherited
// role permissions and private channel membership, rather than assuming any
// particular mutation always revokes access.
func (s *Server) ReconcileVoiceAccess(ctx context.Context) {
	if !s.config.LiveKitReconcileAccess {
		return
	}
	media := newVoiceModeration(s.config)
	known := make(map[string]time.Time)
	ticker := time.NewTicker(voiceAccessInterval)
	defer ticker.Stop()
	for {
		if err := s.reconcileVoiceAccess(ctx, media, known); err != nil && ctx.Err() == nil {
			s.log.Warn("voice access reconciliation incomplete; will retry", "error", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Server) reconcileVoiceAccess(ctx context.Context, media *voiceModeration, known map[string]time.Time) error {
	now := time.Now()
	for id, lastSeen := range known {
		if now.Sub(lastSeen) > 10*time.Minute {
			delete(known, id)
		}
	}
	var open struct {
		Rooms []struct {
			Name string `json:"name"`
		} `json:"rooms"`
	}
	if err := media.call(ctx, "ListRooms", "", struct{}{}, &open); err != nil {
		return err
	}
	var workers errgroup.Group
	workers.SetLimit(4)
	var checkErr error
	for _, room := range open.Rooms {
		if !validUUID(room.Name) {
			continue
		}
		var exists bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM server_channels WHERE id=$1 AND kind='voice')`, room.Name).Scan(&exists); err != nil {
			checkErr = err // never remove based on an ambiguous DB result
			break
		}
		if _, seen := known[room.Name]; !seen && !exists {
			continue
		}
		if exists {
			known[room.Name] = now
		}
		workers.Go(func() error {
			roomCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
			defer cancel()
			return s.reconcileVoiceRoom(roomCtx, media, room.Name)
		})
	}
	return errors.Join(checkErr, workers.Wait())
}

func (s *Server) reconcileVoiceRoom(ctx context.Context, media *voiceModeration, room string) error {
	var active struct {
		Participants []struct {
			Identity string `json:"identity"`
		} `json:"participants"`
	}
	if err := media.call(ctx, "ListParticipants", room, map[string]string{"room": room}, &active); err != nil {
		if errors.Is(err, errVoicePeerGone) {
			return nil
		}
		return err
	}
	var failed error
	for _, p := range active.Participants {
		if !validUUID(p.Identity) {
			continue
		} // not a SpaceVoice account
		var allowed bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (
			SELECT 1 FROM server_channels c JOIN member_access m ON m.space_id=c.space_id
			WHERE c.id=$1 AND m.user_id=$2 AND c.kind='voice' AND m.can_voice AND `+channelAccess+`
		)`, room, p.Identity).Scan(&allowed); err != nil {
			return err
		}
		if allowed {
			continue
		}
		if err := media.call(ctx, "RemoveParticipant", room, map[string]string{"room": room, "identity": p.Identity}, nil); err != nil && !errors.Is(err, errVoicePeerGone) {
			failed = err
		}
	}
	return failed
}
