package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"spacevoice/internal/migrations"
)

func TestChatAcrossReplicas(t *testing.T) {
	dsn := os.Getenv("SPACEVOICE_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set SPACEVOICE_TEST_DATABASE_URL to test with PostgreSQL")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	pg, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	schema := pgx.Identifier{fmt.Sprintf("spacevoice_test_%d", time.Now().UnixNano())}.Sanitize()
	if _, err := pg.Exec(ctx, "CREATE SCHEMA "+schema); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, stop := context.WithTimeout(context.Background(), 5*time.Second)
		defer stop()
		if _, err := pg.Exec(cleanup, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error(err)
		}
		_ = pg.Close(cleanup)
	})
	poolConfig, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	poolConfig.ConnConfig.RuntimeParams["search_path"] = schema
	poolConfig.MaxConns = 8
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	checkReady := func(want int) {
		t.Helper()
		probe := &Server{db: pool}
		probe.hub.setReady(true)
		w := httptest.NewRecorder()
		probe.ready(w, httptest.NewRequest("GET", "/readyz", nil).WithContext(ctx))
		if w.Code != want {
			t.Fatalf("readyz: got %d, want %d", w.Code, want)
		}
	}
	checkReady(503)
	if err := migrations.Up(ctx, pool); err != nil {
		t.Fatal(err)
	}

	checkReady(200)
	// Keep the tables intact while simulating older and newer version markers.
	for _, version := range []int{migrations.MinimumVersion - 1, migrations.MinimumVersion + 1, migrations.MinimumVersion} {
		if _, err := pool.Exec(ctx, "UPDATE goose_db_version SET version_id=$1 WHERE id=(SELECT max(id) FROM goose_db_version)", version); err != nil {
			t.Fatal(err)
		}
		if version < migrations.MinimumVersion {
			checkReady(503)
		} else {
			checkReady(200)
		}
	}
	otherPool, err := pgxpool.NewWithConfig(ctx, poolConfig.Copy())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(otherPool.Close)
	const origin = "http://localhost:3000"
	const mediaSecret = "local-testing-only-secret-for-livekit"
	config := Config{InviteKey: []byte("test-only-shared-invite-key-123456"), Origin: origin, LiveKitURL: "ws://localhost:7880", LiveKitKey: "dev-key", LiveKitSecret: mediaSecret}
	first := testReplica(t, ctx, pool, config, schema+"_first")
	eventListener := schema + "_second"
	second := testReplica(t, ctx, otherPool, config, eventListener)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	browser := &http.Client{Jar: jar, Timeout: 5 * time.Second}
	native := &http.Client{Timeout: 5 * time.Second}
	browserHeaders := http.Header{"Origin": {origin}}
	nativeHeaders := http.Header{"X-SpaceVoice-Client": {"desktop"}}
	ownerLogin := map[string]string{"email": "owner@example.test", "password": "spacevoice-password"}
	memberLogin := map[string]string{"email": "member@example.test", "password": "spacevoice-password"}
	var account user
	registration := map[string]string{"email": ownerLogin["email"], "password": ownerLogin["password"], "display_name": "Лис"}
	callJSON(t, browser, first+"/v1/auth/register", http.MethodPost, registration, browserHeaders, http.StatusCreated, &account)
	if account.DisplayName != "Лис" {
		t.Fatalf("unexpected display name: %q", account.DisplayName)
	}
	callJSON(t, browser, first+"/v1/auth/login", http.MethodPost, ownerLogin, browserHeaders, http.StatusOK, nil)
	callJSON(t, native, second+"/v1/auth/register", http.MethodPost, memberLogin, nativeHeaders, http.StatusCreated, nil)
	var member struct {
		Token string `json:"token"`
		User  user   `json:"user"`
	}
	callJSON(t, native, second+"/v1/auth/login", http.MethodPost, memberLogin, nativeHeaders, http.StatusOK, &member)
	nativeHeaders.Set("Authorization", "Bearer "+member.Token)
	t.Run("Feedback", func(t *testing.T) {
		endpoint := first + "/v1/feedback"
		for _, kind := range []string{"bug", "suggestion"} {
			callJSON(t, browser, endpoint, "POST", map[string]string{"kind": kind, "text": "  Проверка  "}, browserHeaders, 204, nil)
		}
		var count int
		if err := pool.QueryRow(ctx, "SELECT count(DISTINCT kind) FROM feedback WHERE author_id=$1 AND body='Проверка'", account.ID).Scan(&count); err != nil || count != 2 {
			t.Fatal(count, err)
		}
		for _, payload := range []map[string]string{{"kind": "bug", "text": "  "}, {"kind": "other", "text": "test"}, {"kind": "suggestion", "text": strings.Repeat("я", 2001)}} {
			callJSON(t, browser, endpoint, "POST", payload, browserHeaders, 400, nil)
		}
	})

	var group space
	callJSON(t, browser, first+"/v1/spaces", http.MethodPost, map[string]string{"name": "Орбита"},
		http.Header{"Origin": {"https://foreign.example"}}, http.StatusForbidden, nil)
	callJSON(t, browser, first+"/v1/spaces", http.MethodPost, map[string]any{"name": "Орбита", "logo": testLogo(t, 96)}, browserHeaders, http.StatusCreated, &group)
	var spaces []space
	callJSON(t, browser, second+"/v1/spaces", http.MethodGet, nil, browserHeaders, 200, &spaces)
	if len(spaces) != 1 || len(group.Logo) == 0 || !bytes.Equal(spaces[0].Logo, group.Logo) {
		t.Fatal("logo not preserved across replicas")
	}
	testSpaceSettings(t, first, browser, native, browserHeaders, nativeHeaders, member.User.ID)
	testInvites(t, pool, first, browser, native, browserHeaders, nativeHeaders, member.User.ID)
	var channels []channel
	spaceURL := first + "/v1/spaces/" + group.ID
	callJSON(t, browser, spaceURL+"/channels", http.MethodGet, nil, browserHeaders, http.StatusOK, &channels)
	callJSON(t, native, spaceURL+"/members", http.MethodGet, nil, nativeHeaders, http.StatusNotFound, nil)
	var textID, voiceID string
	for _, channel := range channels {
		switch channel.Kind {
		case "text":
			textID = channel.ID
		case "voice":
			voiceID = channel.ID
		}
	}
	if textID == "" || voiceID == "" {
		t.Fatalf("missing default channels: %+v", channels)
	}
	messagesURL := first + "/v1/channels/" + textID + "/messages"
	voiceURL := second + "/v1/channels/" + voiceID + "/voice-token"
	callJSON(t, native, messagesURL, http.MethodGet, nil, nativeHeaders, http.StatusNotFound, nil)
	callJSON(t, native, voiceURL, http.MethodPost, nil, nativeHeaders, http.StatusNotFound, nil)

	socketURL := strings.Replace(second, "http://", "ws://", 1) + "/v1/events"
	conn, _, err := websocket.Dial(ctx, socketURL, &websocket.DialOptions{HTTPHeader: nativeHeaders})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	subscribe := event{Type: "subscribe", ChannelID: textID}
	sendEvent(t, ctx, conn, subscribe)
	if got := takeEvent(t, ctx, conn); got.Error != "channel_not_found" {
		t.Fatalf("subscription before joining: %+v", got)
	}
	var invite map[string]string
	callJSON(t, browser, spaceURL+"/invites", http.MethodPost, nil, browserHeaders, http.StatusCreated, &invite)
	input := map[string]string{"code": invite["code"]}
	callJSON(t, native, second+"/v1/invites/accept", http.MethodPost, input, nativeHeaders, http.StatusOK, nil)
	callJSON(t, native, second+"/v1/invites/accept", http.MethodPost, input, nativeHeaders, http.StatusNotFound, nil)
	var people []map[string]any
	callJSON(t, native, spaceURL+"/members", http.MethodGet, nil, nativeHeaders, http.StatusOK, &people)
	if len(people) != 2 || people[0]["email"] != nil || people[1]["email"] != nil {
		t.Fatalf("unexpected member response: %+v", people)
	}
	t.Run("ChannelPresence", func(t *testing.T) {
		connect := func(server string, headers http.Header) *websocket.Conn {
			t.Helper()
			ws, _, err := websocket.Dial(ctx, strings.Replace(server, "http://", "ws://", 1)+"/v1/events", &websocket.DialOptions{HTTPHeader: headers})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { ws.CloseNow() })
			if err := wsjson.Write(ctx, ws, map[string]any{"type": "subscribe", "channel_id": textID, "presence": true}); err != nil {
				t.Fatal(err)
			}
			if got := takeEvent(t, ctx, ws); got.Type != "subscribed" {
				t.Fatal(got)
			}
			return ws
		}
		watch := connect(first, nativeHeaders)
		connect(second, nativeHeaders)
		owner := browserHeaders.Clone()
		req, _ := http.NewRequest("GET", first, nil)
		for _, cookie := range jar.Cookies(req.URL) {
			owner.Add("Cookie", cookie.String())
		}
		another := connect(second, owner)
		wait := func(want int) {
			t.Helper()
			for {
				got := takeEvent(t, ctx, watch)
				if got.Type != "channel.presence" || got.ChannelID != textID || got.Online > 2 {
					t.Fatal(got)
				}
				if got.Online == want {
					return
				}
			}
		}
		wait(2)
		another.CloseNow()
		wait(1)
	})
	// The profile belongs to the session user, and is shared across replicas.
	me := first + "/v1/me"
	for _, bad := range []map[string]any{
		{"display_name": " "}, {"display_name": strings.Repeat("я", 41)},
		{"avatar": testLogo(t, 12)}, {"id": member.User.ID, "display_name": "Другой"},
	} {
		callJSON(t, browser, me, http.MethodPatch, bad, browserHeaders, 400, nil)
	}
	var saved user
	callJSON(t, browser, me, http.MethodPatch, map[string]any{"avatar": testLogo(t, 96), "display_name": "  Лиса  "}, browserHeaders, 200, &saved)
	if saved.ID != account.ID || saved.DisplayName != "Лиса" || len(saved.Avatar) == 0 {
		t.Fatal("profile update failed")
	}
	callJSON(t, browser, me, http.MethodPatch, map[string]string{"display_name": "Лис"}, browserHeaders, 200, nil)
	var restored user
	callJSON(t, browser, second+"/v1/me", http.MethodGet, nil, browserHeaders, 200, &restored)
	if restored.DisplayName != "Лис" || !bytes.Equal(saved.Avatar, restored.Avatar) {
		t.Fatal("name-only update lost avatar")
	}
	var roster []user
	callJSON(t, native, spaceURL+"/members", http.MethodGet, nil, nativeHeaders, 200, &roster)
	if !slices.ContainsFunc(roster, func(u user) bool { return u.ID == account.ID && u.Email == "" && bytes.Equal(u.Avatar, saved.Avatar) }) {
		t.Fatal("avatar missing from members")
	}
	var cleared user
	callJSON(t, browser, me, http.MethodPatch, map[string]string{"avatar": ""}, browserHeaders, 200, &cleared)
	if len(cleared.Avatar) != 0 || cleared.DisplayName != "Лис" {
		t.Fatal("failed to remove avatar")
	}
	// The caller belongs to the space, but not necessarily to the channel.
	channelURL := spaceURL + "/channels"
	hidden := map[string]any{"name": "Скрытый", "kind": "text", "private": true}
	callJSON(t, native, channelURL, http.MethodPost, hidden, nativeHeaders, 403, nil)
	var secret channel
	callJSON(t, browser, channelURL, http.MethodPost, hidden, browserHeaders, 201, &secret)
	if !secret.Private {
		t.Fatal("private channel lost its flag")
	}
	var oldVisible bool
	if err := pool.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM channels WHERE id=$1)", secret.ID).Scan(&oldVisible); err != nil || oldVisible {
		t.Fatal("private channel exposed to legacy replicas", err)
	}
	secretURL := second + "/v1/channels/" + secret.ID + "/messages"
	testAttachment(t, browser, native, browserHeaders, nativeHeaders, secretURL, first, messagesURL)
	msg := map[string]string{"text": "секрет", "client_message_id": "12b8cf82-c82d-49a0-baad-31930f6d5aa9"}
	callJSON(t, browser, secretURL, http.MethodPost, msg, browserHeaders, 201, nil)
	callJSON(t, native, secretURL+"?before_seq=-1", http.MethodGet, nil, nativeHeaders, 404, nil)
	for _, cursor := range []string{"before_seq=-1", "after_seq=x", "after_seq=0&before_seq=1"} {
		callJSON(t, browser, secretURL+"?"+cursor, http.MethodGet, nil, browserHeaders, 400, nil)
	}
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 404, nil)
	callJSON(t, native, secretURL, http.MethodPost, msg, nativeHeaders, 404, nil)
	sendEvent(t, ctx, conn, event{Type: "subscribe", ChannelID: secret.ID})
	if got := takeEvent(t, ctx, conn); got.Error != "channel_not_found" {
		t.Fatalf("private subscription: %+v", got)
	}
	hidden["kind"] = "voice"
	var voicePrivate channel
	callJSON(t, browser, channelURL, http.MethodPost, hidden, browserHeaders, 201, &voicePrivate)
	callJSON(t, native, second+"/v1/channels/"+voicePrivate.ID+"/voice-token", http.MethodPost, nil, nativeHeaders, 404, nil)
	callJSON(t, native, channelURL, http.MethodGet, nil, nativeHeaders, 200, &channels)
	if len(channels) != 2 {
		t.Fatalf("private channels leaked: %+v", channels)
	}
	selected := map[string]any{"name": "🎮 Команда", "kind": "text", "private": true, "member_ids": []string{"00000000-0000-4000-8000-000000000000"}}
	callJSON(t, browser, channelURL, http.MethodPost, selected, browserHeaders, 400, nil)
	selected["member_ids"] = []string{member.User.ID}
	var shared channel
	callJSON(t, browser, channelURL, http.MethodPost, selected, browserHeaders, 201, &shared)
	sendEvent(t, ctx, conn, event{Type: "subscribe", ChannelID: shared.ID})
	if got := takeEvent(t, ctx, conn); got.Type != "subscribed" {
		t.Fatal("selected member denied")
	}
	var sharedMessage message
	callJSON(t, native, second+"/v1/channels/"+shared.ID+"/messages", http.MethodPost, map[string]string{"text": "@Лис, тест 100%", "client_message_id": msg["client_message_id"]}, nativeHeaders, 201, &sharedMessage)
	if got := takeEvent(t, ctx, conn); got.Type != "message.created" || got.ChannelID != shared.ID {
		t.Fatalf("missing private message: %+v", got)
	}
	t.Run("ChannelActivity", func(t *testing.T) {
		var rows []activity
		callJSON(t, browser, first+"/v1/activity", "GET", nil, browserHeaders, 200, &rows)
		if !slices.ContainsFunc(rows, func(a activity) bool { return a.Channel == shared.ID && a.Count == 1 && a.Mention == 1 }) {
			t.Fatal(rows)
		}
		callJSON(t, native, second+"/v1/activity", "GET", nil, nativeHeaders, 200, &rows)
		if slices.ContainsFunc(rows, func(a activity) bool { return a.Channel == shared.ID || a.Channel == secret.ID }) {
			t.Fatal(rows)
		}
		pin := first + "/v1/messages/" + sharedMessage.ID + "/pin"
		data := map[string]bool{"pinned": true}
		callJSON(t, native, pin, "PUT", data, nativeHeaders, 403, nil)
		callJSON(t, browser, pin, "PUT", data, browserHeaders, 200, nil)
		if got := takeEvent(t, ctx, conn); got.Type != "message.updated" {
			t.Fatal(got)
		}
		var results []message
		path := second + "/v1/channels/" + shared.ID
		callJSON(t, native, path+"/messages?pinned=1&q=100%25&before_seq=2", "GET", nil, nativeHeaders, 200, &results)
		if len(results) != 1 || !results[0].Pinned {
			t.Fatal(results)
		}
		callJSON(t, native, secretURL+"?pinned=1&q=test", "GET", nil, nativeHeaders, 404, nil)
		callJSON(t, browser, path+"/read", "PUT", map[string]int{"seq": 1}, browserHeaders, 204, nil)
		callJSON(t, browser, first+"/v1/activity", "GET", nil, browserHeaders, 200, &rows)
		if slices.ContainsFunc(rows, func(a activity) bool { return a.Channel == shared.ID }) {
			t.Fatal(rows)
		}
	})
	var byRole channel
	callJSON(t, browser, channelURL, http.MethodPost, map[string]any{"name": "Роль", "kind": "voice", "private": true, "allow_members": true}, browserHeaders, 201, &byRole)
	callJSON(t, native, second+"/v1/channels/"+byRole.ID+"/voice-token", http.MethodPost, nil, nativeHeaders, 200, nil)
	callJSON(t, native, channelURL, http.MethodGet, nil, nativeHeaders, 200, &channels)
	if len(channels) != 4 {
		t.Fatalf("wrong visible channel count: %+v", channels)
	}
	editURL := first + "/v1/channels/" + secret.ID
	rename := map[string]string{"name": "Закрытая группа"}
	callJSON(t, native, editURL, http.MethodPatch, rename, nativeHeaders, 404, nil)
	topic := strings.Repeat("🌎", 1024)
	settings := map[string]any{"name": secret.Name, "topic": topic + "!", "slow_mode_seconds": 30}
	callJSON(t, browser, editURL, http.MethodPatch, settings, browserHeaders, 400, nil)
	settings["topic"] = topic
	settings["slow_mode_seconds"] = 20
	callJSON(t, browser, editURL, http.MethodPatch, settings, browserHeaders, 400, nil)
	settings["slow_mode_seconds"] = 30
	callJSON(t, browser, editURL, http.MethodPatch, settings, browserHeaders, 200, nil)
	var renamed channel
	callJSON(t, browser, editURL, http.MethodPatch, rename, browserHeaders, 200, &renamed)
	if renamed.Topic != topic || renamed.SlowModeSeconds != 30 {
		t.Fatal("rename lost settings")
	}
	callJSON(t, browser, secretURL, http.MethodPost, msg, browserHeaders, 200, nil)
	next := map[string]string{"text": "ещё", "client_message_id": "42b8cf82-c82d-49a0-baad-31930f6d5aa9"}
	callJSON(t, browser, secretURL, http.MethodPost, next, browserHeaders, 429, nil)
	if renamed.Name != rename["name"] || !renamed.Private || renamed.ID != secret.ID {
		t.Fatalf("unexpected renamed channel: %+v", renamed)
	}
	grant := map[string]string{"member_id": member.User.ID}
	callJSON(t, native, editURL+"/members", http.MethodPost, grant, nativeHeaders, 409, nil)
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 404, nil)
	callJSON(t, browser, editURL+"/members", http.MethodPost, grant, browserHeaders, 204, nil)
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 200, nil)
	callJSON(t, native, secretURL, http.MethodPost, next, nativeHeaders, 201, nil)
	callJSON(t, native, editURL+"/copy", http.MethodPost, nil, nativeHeaders, 404, nil)
	watchChannel := func(id string) *websocket.Conn {
		t.Helper()
		watch, _, err := websocket.Dial(ctx, socketURL, &websocket.DialOptions{HTTPHeader: nativeHeaders})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { watch.CloseNow() })
		sendEvent(t, ctx, watch, event{Type: "subscribe", ChannelID: id})
		if got := takeEvent(t, ctx, watch); got.Type != "subscribed" {
			t.Fatal(got)
		}
		return watch
	}
	for _, suffix := range []string{" (копия)", " (копия 2)"} {
		var copied channel
		callJSON(t, browser, editURL+"/copy", http.MethodPost, nil, browserHeaders, 201, &copied)
		if copied.ID == secret.ID || copied.Name != renamed.Name+suffix || copied.Topic != topic || copied.SlowModeSeconds != 30 || !copied.Private {
			t.Fatal("incorrect channel copy")
		}
		copyURL := first + "/v1/channels/" + copied.ID
		var copiedMessages []message
		callJSON(t, native, copyURL+"/messages", http.MethodGet, nil, nativeHeaders, 200, &copiedMessages)
		if len(copiedMessages) != 0 {
			t.Fatal("copied history")
		}
		listener := watchChannel(copied.ID)
		callJSON(t, native, copyURL+"/messages", http.MethodPost, msg, nativeHeaders, 201, nil)
		callJSON(t, native, copyURL, http.MethodDelete, nil, nativeHeaders, 404, nil)
		if got := takeEvent(t, ctx, listener); got.Type != "message.created" || got.ChannelID != copied.ID {
			t.Fatalf("copy subscription: %+v", got)
		}
		if suffix == " (копия 2)" {
			callJSON(t, browser, copyURL, http.MethodDelete, nil, browserHeaders, 204, nil)
			expectDisconnect(t, ctx, listener)
			callJSON(t, native, copyURL+"/messages", http.MethodGet, nil, nativeHeaders, 404, nil)
		}
	}
	callJSON(t, browser, editURL, http.MethodPatch, map[string]any{"name": renamed.Name, "slow_mode_seconds": 0}, browserHeaders, 200, nil)
	callJSON(t, browser, secretURL, http.MethodPost, next, browserHeaders, 201, nil)
	roleURL := first + "/v1/channels/" + byRole.ID
	var permissions channelPermissions
	callJSON(t, browser, roleURL+"/permissions", http.MethodGet, nil, browserHeaders, 200, &permissions)
	if !permissions.Private || !slices.Equal(permissions.MemberIDs, []string{member.User.ID}) {
		t.Fatal("role-based access missing")
	}
	voiceAccess := map[string]any{"name": byRole.Name, "permissions": channelPermissions{Private: true, MemberIDs: []string{}}}
	callJSON(t, browser, roleURL, http.MethodPatch, voiceAccess, browserHeaders, 200, nil)
	callJSON(t, native, roleURL+"/voice-token", http.MethodPost, nil, nativeHeaders, 404, nil)
	voiceAccess["permissions"] = permissions
	callJSON(t, browser, roleURL, http.MethodPatch, voiceAccess, browserHeaders, 200, nil)
	callJSON(t, native, roleURL+"/voice-token", http.MethodPost, nil, nativeHeaders, 200, nil)

	callJSON(t, native, editURL+"/permissions", http.MethodGet, nil, nativeHeaders, 404, nil)
	callJSON(t, browser, editURL+"/permissions", http.MethodGet, nil, browserHeaders, 200, &permissions)
	if !permissions.Private || !slices.Equal(permissions.MemberIDs, []string{member.User.ID}) {
		t.Fatalf("missing granted member: %+v", permissions)
	}
	access := map[string]any{"name": renamed.Name, "permissions": channelPermissions{Private: true, MemberIDs: []string{}}}
	callJSON(t, native, editURL, http.MethodPatch, access, nativeHeaders, 404, nil)
	watch := watchChannel(secret.ID)
	callJSON(t, browser, editURL, http.MethodPatch, access, browserHeaders, 200, nil)
	expectDisconnect(t, ctx, watch)
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 404, nil)
	callJSON(t, native, secretURL, http.MethodPost, msg, nativeHeaders, 404, nil)
	callJSON(t, browser, secretURL, http.MethodGet, nil, browserHeaders, 200, nil)
	access["permissions"] = permissions
	callJSON(t, browser, editURL, http.MethodPatch, access, browserHeaders, 200, nil)
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 200, nil)
	access["permissions"] = channelPermissions{Private: true, MemberIDs: []string{"00000000-0000-4000-8000-000000000000"}}
	callJSON(t, browser, editURL, http.MethodPatch, access, browserHeaders, 400, nil)
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 200, nil)
	access["permissions"] = channelPermissions{MemberIDs: []string{}}
	callJSON(t, browser, editURL, http.MethodPatch, access, browserHeaders, 200, &renamed)
	if renamed.Private {
		t.Fatal("channel still private")
	}
	callJSON(t, browser, editURL+"/permissions", http.MethodGet, nil, browserHeaders, 200, &permissions)
	if permissions.Private || len(permissions.MemberIDs) != 0 {
		t.Fatal("public channel retained member grants")
	}
	callJSON(t, native, secretURL, http.MethodGet, nil, nativeHeaders, 200, nil)
	sendEvent(t, ctx, conn, subscribe)
	if got := takeEvent(t, ctx, conn); got.Type != "subscribed" {
		t.Fatalf("subscription after joining: %+v", got)
	}

	payload := map[string]string{"client_message_id": "66a24166-52a7-45be-ac28-d8da08775df6", "text": "Кто в голосовой?"}
	var sent message
	results := parallelPosts(t, browser, [2]string{messagesURL, second + "/v1/channels/" + textID + "/messages"}, payload, [2]http.Header{browserHeaders, browserHeaders})
	if results[0].status != 200 || results[1].status != 201 {
		t.Fatalf("concurrent send: %+v", results)
	}
	if err := json.Unmarshal(results[1].body, &sent); err != nil {
		t.Fatal(err)
	}
	var replay message
	if err := json.Unmarshal(results[0].body, &replay); err != nil || replay.ID != sent.ID || sent.ID == "" {
		t.Fatalf("replayed message: %+v, %v", replay, err)
	}
	if got := takeEvent(t, ctx, conn); got.Type != "message.created" || got.Message == nil || got.Message.ID != sent.ID {
		t.Fatalf("delivery across replicas: %+v", got)
	}
	var duplicate message
	callJSON(t, browser, messagesURL, http.MethodPost, payload, browserHeaders, http.StatusOK, &duplicate)
	if duplicate.ID != sent.ID || sent.Seq != 1 {
		t.Fatalf("duplicate changed message: %+v", duplicate)
	}
	payload["text"] = "Другой текст"
	callJSON(t, browser, messagesURL, http.MethodPost, payload, browserHeaders, http.StatusConflict, nil)

	callJSON(t, browser, first+"/v1/messages/"+sent.ID+"/reaction", http.MethodPut, map[string]string{"emoji": "🔥"}, browserHeaders, 200, nil)
	if got := takeEvent(t, ctx, conn); got.Type != "message.updated" || got.Message == nil || got.Message.Reactions[sent.AuthorID] != "🔥" || got.Message.Seq != sent.Seq {
		t.Fatalf("reaction across replicas: %+v", got)
	}
	var changes []message
	callJSON(t, browser, messagesURL+"?after_seq=0&changes=1", http.MethodGet, nil, browserHeaders, 200, &changes)
	if len(changes) != 1 || changes[0].Revision != 2 {
		t.Fatal(changes)
	}

	// Parallel requests to the same channel must allocate each sequence once.
	var writes sync.WaitGroup
	for i := 1; i <= 16; i++ {
		writes.Go(func() {
			data := map[string]string{"client_message_id": fmt.Sprintf("00000000-0000-4000-8000-%012d", i), "text": "Сообщение"}
			_, status, err := call(browser, messagesURL, http.MethodPost, data, browserHeaders)
			if err != nil || status != http.StatusCreated {
				t.Errorf("parallel message %d: status %d, error %v", i, status, err)
			}
		})
	}
	writes.Wait()
	for i := 0; i < 16; i++ {
		if got := takeEvent(t, ctx, conn); got.Message == nil || got.Message.Seq != int64(i+2) {
			t.Fatalf("event %d out of order: %+v", i, got)
		}
	}
	var history []message
	callJSON(t, native, messagesURL+"?after_seq=1", http.MethodGet, nil, nativeHeaders, http.StatusOK, &history)
	if len(history) != 16 || history[0].Seq != 2 || history[15].Seq != 17 {
		t.Fatalf("history gap: %+v", history)
	}

	// The ordered events above also act as a barrier for duplicate notifications.
	var contenders [2]http.Header
	for i := range contenders {
		headers := http.Header{"X-SpaceVoice-Client": {"desktop"}}
		credentials := map[string]string{"email": fmt.Sprintf("guest%d@example.test", i), "password": "another-password"}
		callJSON(t, native, first+"/v1/auth/register", http.MethodPost, credentials, headers, 201, nil)
		var auth struct {
			Token string `json:"token"`
		}
		callJSON(t, native, first+"/v1/auth/login", http.MethodPost, credentials, headers, 200, &auth)
		headers.Set("Authorization", "Bearer "+auth.Token)
		contenders[i] = headers
	}
	callJSON(t, browser, spaceURL+"/invites", http.MethodPost, nil, browserHeaders, 201, &invite)
	accepted := parallelPosts(t, native, [2]string{first + "/v1/invites/accept", second + "/v1/invites/accept"}, map[string]string{"code": invite["code"]}, contenders)
	if accepted[0].status != 200 || accepted[1].status != 404 {
		t.Fatalf("invite race: %+v", accepted)
	}
	callJSON(t, browser, spaceURL+"/members", http.MethodGet, nil, browserHeaders, 200, &people)
	if len(people) != 3 {
		t.Fatalf("expected one new member: %+v", people)
	}

	testSharedLimits(t, pool, otherPool, origin)

	var media map[string]string
	callJSON(t, native, voiceURL, http.MethodPost, nil, nativeHeaders, http.StatusOK, &media)
	claims := &liveKitClaims{}
	_, err = jwt.ParseWithClaims(media["participant_token"], claims, func(_ *jwt.Token) (any, error) {
		return []byte(mediaSecret), nil
	}, jwt.WithValidMethods([]string{"HS256"}), jwt.WithIssuer("dev-key"), jwt.WithExpirationRequired())
	if err != nil || claims.Video.Room != voiceID || !claims.Video.RoomJoin || claims.Subject != member.User.ID {
		t.Fatalf("invalid room grant: %+v, %v", claims, err)
	}

	var terminated bool
	err = pg.QueryRow(ctx, "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1", eventListener).Scan(&terminated)
	if err != nil || !terminated {
		t.Fatalf("could not simulate failure of the PostgreSQL listener: %v", err)
	}
	expectDisconnect(t, ctx, conn)
	payload = map[string]string{"client_message_id": "66a24166-52a7-45be-ac28-d8da08775df7", "text": "Переподключение"}
	callJSON(t, browser, messagesURL, http.MethodPost, payload, browserHeaders, http.StatusCreated, &sent)
	readyCtx, finishReady := context.WithTimeout(ctx, 5*time.Second)
	defer finishReady()
	for {
		var status int
		conn, response, dialErr := websocket.Dial(readyCtx, socketURL, &websocket.DialOptions{HTTPHeader: nativeHeaders})
		if dialErr == nil {
			defer conn.CloseNow()
			sendEvent(t, ctx, conn, subscribe)
			if got := takeEvent(t, ctx, conn); got.Type != "subscribed" {
				t.Fatalf("could not resubscribe: %+v", got)
			}
			callJSON(t, native, messagesURL+"?after_seq=17", http.MethodGet, nil, nativeHeaders, http.StatusOK, &history)
			if len(history) != 1 || history[0].ID != sent.ID {
				t.Fatalf("message missing after recovery: %+v", history)
			}
			// End-to-end sample on a recovered connection, including POST and delivery.
			before := otherPool.Stat().EmptyAcquireWaitTime()
			var timings []time.Duration
			for i := range 100 {
				sample := map[string]string{"client_message_id": fmt.Sprintf("10000000-0000-4000-8000-%012d", i), "text": "latency"}
				start := time.Now()
				callJSON(t, browser, messagesURL, http.MethodPost, sample, browserHeaders, 201, &sent)
				got := takeEvent(t, ctx, conn)
				timings = append(timings, time.Since(start))
				if got.Message == nil || got.Message.ID != sent.ID || got.Message.Seq != int64(19+i) {
					t.Fatalf("unexpected event: %+v", got)
				}
			}
			for _, page := range []struct {
				query       string
				first, last int64
			}{
				{"", 19, 118}, {"?before_seq=19", 1, 18}, {"?after_seq=0", 1, 100},
				{"?after_seq=118", 0, -1}, {"?before_seq=1", 0, -1},
			} {
				var items []message
				callJSON(t, native, messagesURL+page.query, http.MethodGet, nil, nativeHeaders, 200, &items)
				if items == nil || int64(len(items)) != page.last-page.first+1 {
					t.Fatalf("history %q: unexpected page length %d", page.query, len(items))
				}
				for i, item := range items {
					if item.Seq != page.first+int64(i) {
						t.Fatalf("history %q at %d: seq %d", page.query, i, item.Seq)
					}
				}
			}
			slices.Sort(timings)
			t.Logf("100 sequential sends: p95=%v p99=%v replica pool wait=%v", timings[94], timings[98], otherPool.Stat().EmptyAcquireWaitTime()-before)
			callJSON(t, native, first+"/v1/auth/logout", http.MethodPost, nil, nativeHeaders, http.StatusNoContent, nil)
			expectDisconnect(t, ctx, conn)
			break
		}
		if response != nil {
			status = response.StatusCode
		}
		if readyCtx.Err() != nil || status != http.StatusServiceUnavailable {
			t.Fatalf("listener did not recover: status %d, error %v", status, dialErr)
		}
		time.Sleep(25 * time.Millisecond)
	}
	callJSON(t, native, second+"/v1/me", http.MethodGet, nil, nativeHeaders, http.StatusUnauthorized, nil)
}

func expectDisconnect(t *testing.T, ctx context.Context, conn *websocket.Conn) {
	t.Helper()
	closeCtx, closeCancel := context.WithTimeout(ctx, 3*time.Second)
	defer closeCancel()
	if _, _, err := conn.Read(closeCtx); err == nil || closeCtx.Err() != nil {
		t.Fatalf("socket did not close promptly: %v", err)
	}
}

func testReplica(t *testing.T, parent context.Context, pool *pgxpool.Pool, config Config, name string) string {
	t.Helper()
	api, err := New(pool, slog.New(slog.NewTextHandler(io.Discard, nil)), config)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(parent)
	listener := pool.Config().ConnConfig
	listener.RuntimeParams["application_name"] = name
	done := make(chan struct{})
	go func() {
		defer close(done)
		api.Listen(ctx, listener)
	}()
	server := httptest.NewServer(api.Handler())
	t.Cleanup(func() {
		cancel()
		<-done
		server.Close()
	})
	for deadline := time.Now().Add(5 * time.Second); time.Now().Before(deadline); {
		if api.hub.ready() {
			return server.URL
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("event listener unavailable")
	return ""
}

func call(client *http.Client, url, method string, payload any, headers http.Header) ([]byte, int, error) {
	var body io.Reader
	if payload != nil {
		data, err := json.Marshal(payload)
		if err != nil {
			return nil, 0, err
		}
		body = bytes.NewReader(data)
	}
	request, err := http.NewRequest(method, url, body)
	if err != nil {
		return nil, 0, err
	}
	request.Header = headers.Clone()
	if payload != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := client.Do(request)
	if err != nil {
		return nil, 0, err
	}
	defer response.Body.Close()
	result, err := io.ReadAll(response.Body)
	return result, response.StatusCode, err
}

func callJSON(t *testing.T, client *http.Client, url, method string, payload any, headers http.Header, status int, out any) {
	t.Helper()
	result, gotStatus, err := call(client, url, method, payload, headers)
	if err != nil || gotStatus != status {
		t.Fatalf("%s %s: got status %d, want %d, body %s, error %v", method, url, gotStatus, status, result, err)
	}
	if out != nil {
		if err := json.Unmarshal(result, out); err != nil {
			t.Fatal(err)
		}
	}
}

func sendEvent(t *testing.T, ctx context.Context, conn *websocket.Conn, e event) {
	t.Helper()
	if err := wsjson.Write(ctx, conn, e); err != nil {
		t.Fatal(err)
	}
}

func takeEvent(t *testing.T, ctx context.Context, conn *websocket.Conn) event {
	t.Helper()
	wait, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var got event
	if err := wsjson.Read(wait, conn, &got); err != nil {
		t.Fatal(err)
	}
	return got
}

type postResult struct {
	status int
	body   []byte
}

func parallelPosts(t *testing.T, client *http.Client, urls [2]string, input any, headers [2]http.Header) [2]postResult {
	t.Helper()
	var results [2]postResult
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := range urls {
		wg.Go(func() {
			<-start
			body, status, err := call(client, urls[i], http.MethodPost, input, headers[i])
			if err != nil {
				t.Error(err)
			}
			results[i] = postResult{status, body}
		})
	}
	close(start)
	wg.Wait()
	if results[0].status > results[1].status {
		results[0], results[1] = results[1], results[0]
	}
	return results
}

func testSharedLimits(t *testing.T, first, second *pgxpool.Pool, origin string) {
	t.Helper()
	var replicas []*Server
	for _, db := range []*pgxpool.Pool{first, second} {
		s, err := New(db, slog.Default(), Config{InviteKey: []byte("test-only-shared-invite-key-123456"), Origin: origin, TrustedProxy: "192.0.2.1"})
		if err != nil {
			t.Fatal(err)
		}
		replicas = append(replicas, s)
	}
	check := func(i int, ip, email string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/v1/auth/login", nil)
		r.RemoteAddr = "192.0.2.1:8080"
		r.Header.Set("Origin", origin)
		r.Header.Set("X-Real-IP", ip)
		w := httptest.NewRecorder()
		s := replicas[i%2]
		if s.authCapacity(w, r) {
			s.allowAuth(w, r, "account:"+email)
		}
		if w.Code != want {
			t.Fatalf("attempt %d for %s: got %d want %d", i, ip, w.Code, want)
		}
	}
	for i := range 30 {
		check(i, "192.0.2.2", "test@example.test", 200)
	}
	check(30, "192.0.2.2", "other@example.test", 429)
	check(31, "192.0.2.3", "test@example.test", 429)
	check(32, "192.0.2.3", "other@example.test", 200)
	check(33, "invalid", "other@example.test", 400)
}

func testAttachment(t *testing.T, owner, outsider *http.Client, headers, otherHeaders http.Header, url, base, public string) {
	t.Helper()
	upload := func(data []byte, want int) message {
		t.Helper()
		var body bytes.Buffer
		form := multipart.NewWriter(&body)
		form.WriteField("client_message_id", "22b8cf82-c82d-49a0-baad-31930f6d5aa9")
		file, _ := form.CreateFormFile("file", "звёзды.bin")
		file.Write(data)
		form.Close()
		req, _ := http.NewRequest("POST", url, &body)
		req.Header = headers.Clone()
		req.Header.Set("Content-Type", form.FormDataContentType())
		res, err := owner.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != want {
			t.Fatalf("upload status %d, want %d", res.StatusCode, want)
		}
		var m message
		if want < 300 {
			if err := json.NewDecoder(res.Body).Decode(&m); err != nil || m.FileName != "звёзды.bin" || m.FileSize != len(data) {
				t.Fatal("attachment metadata", m, err)
			}
		}
		return m
	}
	data := make([]byte, maxFileSize+1)
	upload(data, 413)
	data = data[:maxFileSize]
	m := upload(data, 201)
	path := base + "/v1/messages/" + m.ID + "/file"
	callJSON(t, outsider, path, "GET", nil, otherHeaders, 404, nil)
	got, status, err := call(owner, path, "GET", nil, headers)
	if err != nil || status != 200 || !bytes.Equal(got, data) {
		t.Fatal("download", status, len(got), err)
	}
	upload(data, 200)
	data[0] = 1
	upload(data, 409)
	endpoint := base + "/v1/messages/" + m.ID
	callJSON(t, outsider, endpoint, "DELETE", nil, otherHeaders, 404, nil)
	forward := map[string]string{"forward_id": m.ID, "client_message_id": "32b8cf82-c82d-49a0-baad-31930f6d5aa9"}
	callJSON(t, outsider, public, "POST", forward, otherHeaders, 404, nil)
	var copy message
	callJSON(t, owner, url, "POST", forward, headers, 201, &copy)
	if copy.FileSize != maxFileSize || copy.ForwardedAuthor == "" {
		t.Fatal("missing forwarded file")
	}
	callJSON(t, owner, endpoint, "DELETE", nil, headers, 200, nil)
	callJSON(t, owner, path, "GET", nil, headers, 404, nil)
}
