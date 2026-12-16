package api

import (
	"bytes"
	"github.com/jackc/pgx/v5/pgxpool"
	"net/http"
	"testing"
)

func TestOldInviteCode(t *testing.T) {
	code, hash, err := newToken()
	if err != nil || !bytes.Equal(inviteHash(code), hash) {
		t.Fatal("old invite not recognized")
	}
}

func testInvites(t *testing.T, pool *pgxpool.Pool, server string, owner, guest *http.Client, auth, other http.Header, userID string) {
	t.Helper()
	var group space
	callJSON(t, owner, server+"/v1/spaces", "POST", map[string]string{"name": "Приглашения"}, auth, 201, &group)
	url := server + "/v1/spaces/" + group.ID
	do := func(method, path string, input any, status int, out any) {
		t.Helper()
		callJSON(t, owner, url+path, method, input, auth, status, out)
	}
	join := func(code string, status int) {
		t.Helper()
		callJSON(t, guest, server+"/v1/invites/accept", "POST", map[string]string{"code": code}, other, status, nil)
	}
	var quick, copied map[string]string
	quickOpts := inviteOptions{Quick: true, Minutes: 43200, RoleIDs: []string{}}
	do("POST", "/invites", quickOpts, 201, &quick)
	do("POST", "/invites", quickOpts, 200, &copied)
	if quick["code"] != copied["code"] {
		t.Fatal("duplicate quick invite")
	}
	copyPath := "/invites/" + quick["id"] + "/copy"
	do("POST", copyPath, nil, 200, &copied)
	if copied["code"] != quick["code"] {
		t.Fatal("copy changed the code")
	}
	do("DELETE", "/invites/"+quick["id"], nil, 204, nil)
	do("POST", copyPath, nil, 404, nil)
	// An older link has only its original hash. Both codes must share a limit.
	original, hash, err := newToken()
	if err != nil {
		t.Fatal(err)
	}
	var legacy string
	err = pool.QueryRow(t.Context(), `INSERT INTO invites(space_id,created_by,token_hash)
 SELECT space_id,user_id,$2 FROM space_members WHERE space_id=$1 AND role='owner' RETURNING id`, group.ID, hash).Scan(&legacy)
	if err != nil {
		t.Fatal(err)
	}
	do("POST", "/invites/"+legacy+"/copy", nil, 200, &copied)
	join(copied["code"], 200)
	join(original, 404)
	do("DELETE", "/members/"+userID, nil, 204, nil)
	var role spaceRole
	do("POST", "/roles", spaceRole{Name: "Гость", ManageInvites: true}, 201, &role)
	var invite map[string]string
	do("POST", "/invites", map[string]int{"max_uses": -1}, 400, nil)
	do("POST", "/invites", map[string]any{"role_ids": []string{userID}}, 400, nil)
	opts := inviteOptions{RoleIDs: []string{role.ID}, MaxUses: 5, Minutes: 30}
	do("POST", "/invites", opts, 201, &invite)
	if len(invite["code"]) != 16 {
		t.Fatal("unexpected code length")
	}
	join(invite["code"], 200)
	join(invite["code"], 409)
	callJSON(t, guest, url+"/invites", "POST", opts, other, 403, nil)
	callJSON(t, guest, url+"/invites/"+invite["id"]+"/copy", "POST", nil, other, 404, nil)
	var list []activeInvite
	do("GET", "/invites", nil, 200, &list)
	if len(list) != 1 || list[0].Uses != 1 || list[0].Minutes != 30 || list[0].RoleIDs[0] != role.ID {
		t.Fatal(list)
	}
	remove := "/members/" + userID
	do("DELETE", remove, nil, 204, nil)
	for i := 1; i < 5; i++ {
		join(invite["code"], 200)
		do("DELETE", remove, nil, 204, nil)
	}
	join(invite["code"], 404)
	do("POST", "/invites", opts, 201, &invite)
	old := invite["code"]
	options := inviteOptions{ReplaceID: invite["id"], RoleIDs: []string{}, Temporary: true}
	do("POST", "/invites", options, 201, &invite)
	join(old, 404)
	join(invite["code"], 200)
	do("GET", "/invites", nil, 200, &list)
	if len(list) != 1 || list[0].MaxUses != 0 || !list[0].Temporary || list[0].ExpiresAt != nil {
		t.Fatal(list)
	}
	ctx := t.Context()
	api := &Server{db: pool}
	expire := func(count int64) {
		tag, err := pool.Exec(ctx, "UPDATE space_members SET temporary_until=now()-interval '1 second' WHERE space_id=$1 AND temporary_until IS NOT NULL", group.ID)
		if err != nil || tag.RowsAffected() != count {
			t.Fatal(tag, err)
		}
		if err = api.expireGuests(ctx); err != nil {
			t.Fatal(err)
		}
	}
	expire(1)
	callJSON(t, guest, url+"/channels", "GET", nil, other, 404, nil)
	join(invite["code"], 200)
	do("PATCH", remove, map[string]string{"role_id": role.ID}, 204, nil)
	expire(0)
	callJSON(t, guest, url+"/channels", "GET", nil, other, 200, nil)
	do("DELETE", remove, nil, 204, nil)
	do("POST", "/invites", opts, 201, &invite)
	do("DELETE", "/roles/"+role.ID, nil, 204, nil)
	join(invite["code"], 404)
	do("DELETE", "", map[string]string{"name": group.Name}, 204, nil)
}
