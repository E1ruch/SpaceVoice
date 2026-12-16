-- +goose Up
ALTER TABLE spaces ADD COLUMN default_view boolean NOT NULL DEFAULT true;
ALTER TABLE space_roles
    ADD COLUMN can_view boolean,
    ADD COLUMN manage_channels boolean NOT NULL DEFAULT false,
    ADD COLUMN manage_roles boolean NOT NULL DEFAULT false,
    ADD COLUMN manage_invites boolean NOT NULL DEFAULT false;

CREATE OR REPLACE VIEW member_access AS
SELECT m.space_id,m.user_id,m.role,
       coalesce(a.ids, ARRAY[]::text[]) AS role_ids,coalesce(a.color,'') AS color,
       m.role='owner' OR coalesce(a.can_send,s.default_send) AS can_send,
       m.role='owner' OR coalesce(a.can_voice,s.default_voice) AS can_voice,
       m.role='owner' OR coalesce(a.can_view,s.default_view) AS can_view,
       m.role='owner' OR coalesce(a.manage_channels,false) AS manage_channels,
       m.role='owner' OR coalesce(a.manage_roles,false) AS manage_roles,
       m.role='owner' OR coalesce(a.manage_invites,false) AS manage_invites
FROM space_members m JOIN spaces s ON s.id=m.space_id
CROSS JOIN LATERAL (
    SELECT array_agg(r.id::text ORDER BY r.position,r.id) AS ids,
           (array_agg(r.color ORDER BY r.position,r.id))[1] AS color,
           (array_agg(r.can_send ORDER BY r.position,r.id) FILTER (WHERE r.can_send IS NOT NULL))[1] AS can_send,
           (array_agg(r.can_voice ORDER BY r.position,r.id) FILTER (WHERE r.can_voice IS NOT NULL))[1] AS can_voice,
           (array_agg(r.can_view ORDER BY r.position,r.id) FILTER (WHERE r.can_view IS NOT NULL))[1] AS can_view,
           bool_or(r.manage_channels) AS manage_channels,
           bool_or(r.manage_roles) AS manage_roles,
           bool_or(r.manage_invites) AS manage_invites
    FROM member_roles mr JOIN space_roles r ON r.space_id=mr.space_id AND r.id=mr.role_id
    WHERE mr.space_id=m.space_id AND mr.user_id=m.user_id
) a;

-- Recheck existing WebSocket subscriptions when public visibility can change.
-- +goose StatementBegin
CREATE FUNCTION refresh_role_visibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    sid uuid;
BEGIN
    IF TG_TABLE_NAME = 'spaces' THEN
        sid := NEW.id;
    ELSE
        sid := COALESCE(NEW.space_id, OLD.space_id);
    END IF;
    PERFORM pg_notify('spacevoice_events','permissions:'||id::text)
    FROM server_channels WHERE space_id=sid AND kind='text' AND NOT is_private;
    RETURN NULL;
END $$;
-- +goose StatementEnd
CREATE TRIGGER default_visibility AFTER UPDATE OF default_view ON spaces
    FOR EACH ROW WHEN (OLD.default_view IS DISTINCT FROM NEW.default_view) EXECUTE FUNCTION refresh_role_visibility();
CREATE TRIGGER role_visibility AFTER UPDATE OF can_view,position ON space_roles
    FOR EACH ROW WHEN (OLD.can_view IS DISTINCT FROM NEW.can_view OR
        (NEW.can_view IS NOT NULL AND OLD.position <> NEW.position)) EXECUTE FUNCTION refresh_role_visibility();
CREATE TRIGGER assignment_visibility AFTER INSERT OR DELETE ON member_roles
    FOR EACH ROW EXECUTE FUNCTION refresh_role_visibility();

-- +goose Down
DROP TRIGGER assignment_visibility ON member_roles;
DROP TRIGGER role_visibility ON space_roles;
DROP TRIGGER default_visibility ON spaces;
DROP FUNCTION refresh_role_visibility();
DROP VIEW member_access;
CREATE VIEW member_access AS
SELECT m.space_id,m.user_id,m.role,
       coalesce(a.ids, ARRAY[]::text[]) AS role_ids,coalesce(a.color,'') AS color,
       m.role='owner' OR coalesce(a.can_send,s.default_send) AS can_send,
       m.role='owner' OR coalesce(a.can_voice,s.default_voice) AS can_voice
FROM space_members m JOIN spaces s ON s.id=m.space_id
CROSS JOIN LATERAL (
    SELECT array_agg(r.id::text ORDER BY r.position,r.id) AS ids,
           (array_agg(r.color ORDER BY r.position,r.id))[1] AS color,
           (array_agg(r.can_send ORDER BY r.position,r.id) FILTER (WHERE r.can_send IS NOT NULL))[1] AS can_send,
           (array_agg(r.can_voice ORDER BY r.position,r.id) FILTER (WHERE r.can_voice IS NOT NULL))[1] AS can_voice
    FROM member_roles mr JOIN space_roles r ON r.space_id=mr.space_id AND r.id=mr.role_id
    WHERE mr.space_id=m.space_id AND mr.user_id=m.user_id
) a;

ALTER TABLE space_roles DROP COLUMN can_view, DROP COLUMN manage_channels,
    DROP COLUMN manage_roles, DROP COLUMN manage_invites;
ALTER TABLE spaces DROP COLUMN default_view;
