-- +goose Up
CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE,
    display_name text NOT NULL,
    password_hash text NOT NULL
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id),
    token_hash bytea NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz
);
CREATE INDEX sessions_expiry ON sessions (expires_at);

CREATE TABLE spaces (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE space_members (
    space_id uuid NOT NULL REFERENCES spaces(id),
    user_id uuid NOT NULL REFERENCES users(id),
    role text NOT NULL CHECK (role IN ('owner', 'member')),
    PRIMARY KEY (space_id, user_id)
);
CREATE INDEX space_members_by_user ON space_members (user_id, space_id);
CREATE UNIQUE INDEX space_single_owner ON space_members (space_id) WHERE role = 'owner';

CREATE TABLE invites (
    token_hash bytea PRIMARY KEY,
    space_id uuid NOT NULL REFERENCES spaces(id),
    created_by uuid NOT NULL REFERENCES users(id),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '1 day',
    used_at timestamptz,
    revoked_at timestamptz
);

CREATE TABLE channels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    space_id uuid NOT NULL REFERENCES spaces(id),
    kind text NOT NULL CHECK (kind IN ('text', 'voice')),
    name text NOT NULL,
    last_seq bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (space_id, kind, name)
);
CREATE INDEX channels_by_space ON channels (space_id, id);

CREATE TABLE messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id uuid NOT NULL REFERENCES channels(id),
    author_id uuid NOT NULL REFERENCES users(id),
    seq bigint NOT NULL,
    client_message_id uuid NOT NULL,
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (channel_id, seq),
    UNIQUE (channel_id, author_id, client_message_id)
);

-- +goose Down
DROP TABLE messages, channels, invites, space_members, spaces, sessions, users;
