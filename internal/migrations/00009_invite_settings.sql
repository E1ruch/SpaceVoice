-- +goose Up
ALTER TABLE invites
    ALTER COLUMN expires_at DROP NOT NULL,
    ADD COLUMN expires_minutes integer NOT NULL DEFAULT 1440,
    ADD COLUMN max_uses integer NOT NULL DEFAULT 1 CHECK (max_uses >= 0),
    ADD COLUMN uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0 AND (max_uses=0 OR uses<=max_uses)),
    ADD COLUMN role_ids uuid[] NOT NULL DEFAULT '{}',
    ADD COLUMN temporary boolean NOT NULL DEFAULT false;
UPDATE invites SET uses=1 WHERE used_at IS NOT NULL;

ALTER TABLE space_members ADD COLUMN temporary_until timestamptz;
CREATE INDEX temporary_members ON space_members (temporary_until) WHERE temporary_until IS NOT NULL;

-- A link must never admit a member without the roles the owner selected.
-- +goose StatementBegin
CREATE FUNCTION revoke_role_invites() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE invites SET revoked_at=now() WHERE space_id=OLD.space_id
        AND OLD.id=ANY(role_ids) AND revoked_at IS NULL AND used_at IS NULL;
    RETURN OLD;
END $$;
-- +goose StatementEnd
CREATE TRIGGER revoke_role_invites BEFORE DELETE ON space_roles
    FOR EACH ROW EXECUTE FUNCTION revoke_role_invites();

-- +goose Down
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT FROM space_members WHERE temporary_until IS NOT NULL) THEN
        RAISE EXCEPTION 'Cannot downgrade with active temporary memberships';
    END IF;
END $$;
-- +goose StatementEnd
DROP TRIGGER revoke_role_invites ON space_roles;
DROP FUNCTION revoke_role_invites();
ALTER TABLE space_members DROP COLUMN temporary_until;
UPDATE invites SET revoked_at=now(), expires_at=coalesce(expires_at,now())
    WHERE temporary OR cardinality(role_ids)>0 OR expires_at IS NULL OR max_uses<>1;
ALTER TABLE invites ALTER COLUMN expires_at SET NOT NULL,
    DROP COLUMN expires_minutes, DROP COLUMN max_uses, DROP COLUMN uses, DROP COLUMN role_ids, DROP COLUMN temporary;
