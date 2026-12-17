package api

import (
	"net/http"
	"strings"
	"testing"
)

func testSpaceSettings(t *testing.T, server string, owner, guest *http.Client, auth, other http.Header, userID string) {
	t.Helper()
	var group space
	callJSON(t, owner, server+"/v1/spaces", "POST", map[string]string{"name": "Настройки"}, auth, 201, &group)
	url := server + "/v1/spaces/" + group.ID
	do := func(method, path string, input any, status int, out any) {
		t.Helper()
		callJSON(t, owner, url+path, method, input, auth, status, out)
	}
	patch := map[string]any{"name": "Звезда", "description": "Описание", "logo": testLogo(t, 96)}
	do("PATCH", "", patch, 200, &group)
	if group.Description != "Описание" || len(group.Logo) == 0 {
		t.Fatal(group.Name)
	}
	delete(patch, "logo")
	var updated space
	do("PATCH", "", patch, 200, &updated)
	if len(updated.Logo) == 0 {
		t.Fatal("lost logo")
	}
	patch["logo"] = ""
	var cleared space
	do("PATCH", "", patch, 200, &cleared)
	if len(cleared.Logo) != 0 {
		t.Fatal("failed to remove logo")
	}
	var inv map[string]string
	join := func(status int) {
		t.Helper()
		callJSON(t, guest, server+"/v1/invites/accept", "POST", map[string]string{"code": inv["code"]}, other, status, nil)
	}
	do("POST", "/invites", nil, 201, &inv)
	var active []activeInvite
	do("GET", "/invites", nil, 200, &active)
	if len(active) != 1 || active[0].ID != inv["id"] {
		t.Fatal(active)
	}
	do("DELETE", "/invites/"+inv["id"], nil, 204, nil)
	join(404)
	do("POST", "/invites", nil, 201, &inv)
	join(200)
	callJSON(t, guest, url, "PATCH", patch, other, 403, nil)
	callJSON(t, guest, url, "DELETE", patch, other, 403, nil)
	callJSON(t, guest, url+"/roles", "GET", nil, other, 403, nil)
	yes, no := true, false
	var chatPath string
	var initial []channel
	do("GET", "/channels", nil, 200, &initial)
	for _, c := range initial {
		if c.Kind == "text" {
			chatPath = server + "/v1/channels/" + c.ID + "/messages"
		}
	}
	testMessageActions(t, owner, guest, auth, other, chatPath, server)
	var role spaceRole
	do("POST", "/roles", spaceRole{Name: "Читатель", Color: "#ff5577", CanSend: &no, CanVoice: &no}, 201, &role)
	do("POST", "/roles", spaceRole{Name: "читатель"}, 409, nil)
	do("PATCH", "/members/"+userID, map[string]string{"role_id": role.ID}, 204, nil)
	var channels []channel
	do("GET", "/channels", nil, 200, &channels)
	var chat, voice string
	for _, c := range channels {
		path := server + "/v1/channels/" + c.ID
		if c.Kind == "text" {
			chat = path + "/messages"
		} else {
			voice = path + "/voice-token"
		}
	}
	msg := map[string]string{"client_message_id": "12b8cf82-c82d-49a0-baad-31930f6d5aa9", "text": "Привет"}
	callJSON(t, guest, chat, "POST", msg, other, 403, nil)
	callJSON(t, guest, voice, "POST", nil, other, 403, nil)
	var second spaceRole
	do("POST", "/roles", spaceRole{Name: "Голос", Color: "#6688ff", CanVoice: &yes}, 201, &second)
	ids := map[string][]string{"role_ids": {role.ID, second.ID}}
	do("PATCH", "/members/"+userID, ids, 204, nil)
	callJSON(t, guest, voice, "POST", nil, other, 403, nil)
	do("PUT", "/roles/order", map[string][]string{"role_ids": {role.ID, role.ID}}, 400, nil)
	do("PUT", "/roles/order", map[string][]string{"role_ids": {second.ID}}, 404, nil)
	do("PUT", "/roles/order", map[string][]string{"role_ids": {second.ID, role.ID}}, 204, nil)
	callJSON(t, guest, voice, "POST", nil, other, 200, nil)
	callJSON(t, guest, chat, "POST", msg, other, 403, nil)
	var roster []member
	do("GET", "/members", nil, 200, &roster)
	for _, m := range roster {
		if m.ID == userID && (m.Color != second.Color || len(m.RoleIDs) != 2 || m.RoleIDs[0] != second.ID) {
			t.Fatal(m)
		}
	}
	do("DELETE", "/roles/"+second.ID, nil, 204, nil)
	do("PATCH", "/roles/defaults", map[string]bool{"can_send": false, "can_voice": false}, 204, nil)
	var defaults map[string]bool
	do("GET", "/roles/defaults", nil, 200, &defaults)
	if defaults["can_send"] || defaults["can_voice"] {
		t.Fatal(defaults)
	}
	do("PATCH", "/roles/"+role.ID, spaceRole{Name: "Автор", CanSend: &yes}, 200, nil)
	callJSON(t, guest, chat, "POST", msg, other, 201, nil)
	do("DELETE", "/roles/"+role.ID, nil, 204, nil)
	callJSON(t, guest, voice, "POST", nil, other, 403, nil)
	do("PATCH", "/roles/defaults", map[string]bool{"can_send": true, "can_voice": true}, 204, nil)
	callJSON(t, guest, voice, "POST", nil, other, 200, nil)
	t.Run("delegated permissions", func(t *testing.T) {
		asGuest := func(method, path string, input any, status int, out any) {
			t.Helper()
			callJSON(t, guest, url+path, method, input, other, status, out)
		}
		var high, manager, low spaceRole
		do("POST", "/roles", spaceRole{Name: "Старший"}, 201, &high)
		do("POST", "/roles", spaceRole{Name: "Куратор", CanView: &no}, 201, &manager)
		do("PATCH", "/members/"+userID, map[string]string{"role_id": manager.ID}, 204, nil)
		var visible []channel
		asGuest("GET", "/channels", nil, 200, &visible)
		if len(visible) != 0 {
			t.Fatal(visible)
		}
		callJSON(t, guest, chat, "GET", nil, other, 404, nil)
		callJSON(t, guest, voice, "POST", nil, other, 404, nil)
		manager.CanView = nil
		manager.ManageRoles = true
		do("PATCH", "/roles/"+manager.ID, manager, 200, nil)
		asGuest("GET", "/roles", nil, 200, nil)
		asGuest("PATCH", "/roles/"+manager.ID, manager, 404, nil)
		asGuest("DELETE", "/roles/"+high.ID, nil, 404, nil)
		asGuest("PATCH", "/roles/defaults", nil, 403, nil)
		asGuest("PUT", "/roles/order", nil, 403, nil)
		asGuest("PATCH", "/members/"+userID, nil, 403, nil)
		asGuest("POST", "/roles", spaceRole{Name: "Помощник"}, 201, &low)
		low.Name = "Ассистент"
		asGuest("PATCH", "/roles/"+low.ID, low, 200, nil)
		low.ManageInvites = true
		asGuest("PATCH", "/roles/"+low.ID, low, 404, nil)
		asGuest("DELETE", "/roles/"+low.ID, nil, 204, nil)
		asGuest("POST", "/invites", nil, 403, nil)
		asGuest("POST", "/channels", nil, 403, nil)
		var c channel
		create := map[string]any{"name": "Тест", "kind": "text"}
		do("POST", "/channels", create, 201, &c)
		path := server + "/v1/channels/" + c.ID
		callJSON(t, guest, path+"/permissions", "GET", nil, other, 200, nil)
		callJSON(t, guest, path, "PATCH", map[string]string{"name": "Новое"}, other, 404, nil)
		private := map[string]any{"permissions": map[string]any{"private": true, "member_ids": []string{}}}
		callJSON(t, guest, path, "PATCH", private, other, 200, nil)
		callJSON(t, guest, path+"/permissions", "GET", nil, other, 404, nil)
		manager.ManageRoles = false
		manager.ManageChannels = true
		manager.ManageInvites = true
		do("PATCH", "/roles/"+manager.ID, manager, 200, nil)
		callJSON(t, guest, path, "DELETE", nil, other, 404, nil)
		callJSON(t, owner, path, "DELETE", nil, auth, 204, nil)
		asGuest("POST", "/channels", create, 201, &c)
		path = server + "/v1/channels/" + c.ID
		callJSON(t, guest, path, "PATCH", private, other, 404, nil)
		callJSON(t, guest, path, "PATCH", map[string]string{"name": "Новое"}, other, 200, nil)
		callJSON(t, guest, path, "DELETE", nil, other, 204, nil)
		asGuest("POST", "/invites", nil, 201, &inv)
		asGuest("GET", "/invites", nil, 200, nil)
		asGuest("DELETE", "/invites/"+inv["id"], nil, 204, nil)
		do("DELETE", "/roles/"+manager.ID, nil, 204, nil)
		do("DELETE", "/roles/"+high.ID, nil, 204, nil)
		asGuest("GET", "/invites", nil, 403, nil)
	})
	do("POST", "/bans/"+userID, nil, 204, nil)
	callJSON(t, guest, chat, "GET", nil, other, 404, nil)
	do("POST", "/invites", nil, 201, &inv)
	join(403)
	var bans []bannedMember
	do("GET", "/bans", nil, 200, &bans)
	if len(bans) != 1 || bans[0].ID != userID {
		t.Fatal(bans)
	}
	do("DELETE", "/bans/"+userID, nil, 204, nil)
	join(200)
	do("DELETE", "/members/"+userID, nil, 204, nil)
	do("DELETE", "", map[string]string{"name": "неверно"}, 409, nil)
	do("DELETE", "", map[string]string{"name": "Звезда"}, 204, nil)
	do("GET", "/channels", nil, 404, nil)
}

func testMessageActions(t *testing.T, owner, guest *http.Client, auth, other http.Header, chat, base string) {
	t.Helper()
	var first, answer, updated message
	callJSON(t, owner, chat, "POST", map[string]string{"text": "начало", "client_message_id": "12b8cf82-c82d-49a0-baad-31930f6d5aa9"}, auth, 201, &first)
	path := base + "/v1/messages/" + first.ID
	change := map[string]string{"text": "правка"}
	callJSON(t, guest, path, "PATCH", change, other, 403, nil)
	callJSON(t, guest, path, "DELETE", nil, other, 403, nil)
	callJSON(t, owner, path, "PATCH", change, auth, 200, &updated)
	if !updated.Edited || updated.Text != "правка" {
		t.Fatal(updated)
	}
	callJSON(t, guest, chat, "POST", map[string]string{"text": "ответ", "reply_to": first.ID, "client_message_id": "22b8cf82-c82d-49a0-baad-31930f6d5aa9"}, other, 201, &answer)
	if answer.ReplyTo != first.ID || !strings.Contains(string(answer.Quote), "правка") {
		t.Fatal(string(answer.Quote))
	}
	for _, emoji := range []string{"🔥", "👍", ""} {
		var got message
		callJSON(t, guest, path+"/reaction", "PUT", map[string]string{"emoji": emoji}, other, 200, &got)
		if got.Reactions[answer.AuthorID] != emoji || len(got.Reactions) > 1 {
			t.Fatal(got)
		}
	}
	callJSON(t, owner, path, "DELETE", nil, auth, 200, nil)
	callJSON(t, owner, path, "PATCH", change, auth, 404, nil)
	var history []message
	callJSON(t, guest, chat, "GET", nil, other, 200, &history)
	if len(history) != 2 || !history[0].Deleted || history[0].Text != "" || strings.Contains(string(history[1].Quote), "правка") {
		t.Fatal(history)
	}
}
