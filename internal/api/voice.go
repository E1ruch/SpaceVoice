package api

import (
	"net/http"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type roomGrant struct {
	Room           string   `json:"room"`
	RoomJoin       bool     `json:"roomJoin"`
	CanPublish     bool     `json:"canPublish"`
	CanSubscribe   bool     `json:"canSubscribe"`
	CanPublishData bool     `json:"canPublishData"`
	Sources        []string `json:"canPublishSources"`
}

type liveKitClaims struct {
	jwt.RegisteredClaims
	Name  string    `json:"name"`
	Video roomGrant `json:"video"`
}

func (s *Server) voiceToken(w http.ResponseWriter, r *http.Request, current session) {
	id, ok := pathID(w, r)
	if !ok || !s.requireChannel(w, r, id, current.User.ID, "voice") {
		return
	}
	if s.config.LiveKitURL == "" {
		fail(w, http.StatusServiceUnavailable, "voice_unavailable")
		return
	}
	now := time.Now().UTC()
	claims := liveKitClaims{
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer: s.config.LiveKitKey, Subject: current.User.ID,
			NotBefore: jwt.NewNumericDate(now.Add(-5 * time.Second)),
			ExpiresAt: jwt.NewNumericDate(now.Add(2 * time.Minute)),
		},
		Name: current.User.DisplayName,
		Video: roomGrant{
			Room: id, RoomJoin: true, CanPublish: true, CanSubscribe: true,
			Sources: []string{"microphone", "screen_share", "screen_share_audio"},
		},
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(s.config.LiveKitSecret))
	if err != nil {
		fail(w, http.StatusInternalServerError, "internal_error")
		return
	}
	reply(w, http.StatusOK, map[string]string{"server_url": s.config.LiveKitURL, "participant_token": token})
}
