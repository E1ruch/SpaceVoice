-- +goose Up
ALTER TABLE spaces ADD COLUMN description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1024);
ALTER TABLE invites ADD COLUMN id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid();
CREATE INDEX invites_active_by_space ON invites (space_id, expires_at) WHERE used_at IS NULL AND revoked_at IS NULL;

CREATE TABLE space_roles (
    space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
    can_send boolean NOT NULL,
    can_voice boolean NOT NULL,
    PRIMARY KEY (space_id, id)
);
CREATE UNIQUE INDEX role_names ON space_roles (space_id, lower(name));
ALTER TABLE space_members ADD COLUMN role_id uuid,
    ADD FOREIGN KEY (space_id, role_id) REFERENCES space_roles(space_id, id) ON DELETE SET NULL (role_id),
    ADD CHECK (role = 'member' OR role_id IS NULL);

CREATE TABLE space_bans (
    space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id),
    PRIMARY KEY (space_id, user_id)
);

-- +goose Down
DROP TABLE space_bans;
ALTER TABLE space_members DROP COLUMN role_id;
DROP TABLE space_roles;
DROP INDEX invites_active_by_space;
ALTER TABLE invites DROP COLUMN id;
ALTER TABLE spaces DROP COLUMN description;
