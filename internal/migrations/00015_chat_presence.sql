-- +goose Up
-- Active sockets are transient. Each API instance publishes one short-lived snapshot.
CREATE UNLOGGED TABLE chat_presence (
    replica text PRIMARY KEY,
    channels jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);

-- +goose Down
DROP TABLE chat_presence;
