package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/golang-jwt/jwt/v5"
)

func TestVoiceModerationScopesAndErrors(t *testing.T) {
	const signingKey = "sample-local-room-moderation-secret"
	const room = "cc887b4d-969b-4acd-9b46-c4c80e6c6d63"
	var missing atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bearer := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		token, err := jwt.Parse(bearer, func(_ *jwt.Token) (any, error) {
			return []byte(signingKey), nil
		}, jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer("test-key"), jwt.WithExpirationRequired())
		if err != nil {
			t.Error(err)
			w.WriteHeader(401)
			return
		}
		video, ok := token.Claims.(jwt.MapClaims)["video"].(map[string]any)
		if !ok {
			t.Error("missing video grant")
			w.WriteHeader(401)
			return
		}
		if r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" {
			t.Error("request not Twirp JSON POST")
		}
		switch r.URL.Path {
		case "/media/twirp/livekit.RoomService/ListRooms":
			if video["roomList"] != true || len(video) != 1 {
				t.Errorf("unexpected list grant: %v", video)
			}
			io.WriteString(w, `{"rooms":[{"name":"`+room+`"}]}`)
		case "/media/twirp/livekit.RoomService/RemoveParticipant":
			if video["roomAdmin"] != true || video["room"] != room || len(video) != 2 {
				t.Errorf("unexpected moderation grant: %v", video)
			}
			var body map[string]string
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body["room"] != room || body["identity"] != "sample-peer" {
				t.Errorf("unexpected moderation request: %v (%v)", body, err)
			}
			if missing.Load() {
				w.WriteHeader(http.StatusNotFound)
				io.WriteString(w, `{"code":"not_found","msg":"participant does not exist"}`)
			} else {
				w.WriteHeader(http.StatusServiceUnavailable)
			}
		default:
			t.Errorf("unexpected API path %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(server.Close)

	media := newVoiceModeration(Config{LiveKitURL: strings.Replace(server.URL, "http://", "ws://", 1) + "/media", LiveKitKey: "test-key", LiveKitSecret: signingKey})
	var response struct{ Rooms []struct{ Name string } }
	if err := media.call(context.Background(), "ListRooms", "", struct{}{}, &response); err != nil || len(response.Rooms) != 1 || response.Rooms[0].Name != room {
		t.Fatalf("list failed: %v %v", response, err)
	}
	body := map[string]string{"room": room, "identity": "sample-peer"}
	if err := media.call(context.Background(), "RemoveParticipant", room, body, nil); err == nil || errors.Is(err, errVoicePeerGone) {
		t.Fatalf("availability error mistaken for success: %v", err)
	}
	missing.Store(true)
	if err := media.call(context.Background(), "RemoveParticipant", room, body, nil); !errors.Is(err, errVoicePeerGone) {
		t.Fatalf("expected confirmed absence for idempotent retry: %v", err)
	}
}

func TestVoiceReconcilerDisabledByDefault(t *testing.T) {
	s := Server{config: Config{LiveKitURL: "ws://127.0.0.1:7880"}}
	// A disabled worker returns immediately without consulting its missing DB or media.
	s.ReconcileVoiceAccess(context.Background())
}
