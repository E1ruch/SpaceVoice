-- +goose Up
ALTER TABLE server_channels
    ADD COLUMN topic text NOT NULL DEFAULT '' CHECK (char_length(topic) <= 1024),
    ADD COLUMN slow_mode_seconds integer NOT NULL DEFAULT 0
        CONSTRAINT channel_slow_mode CHECK (slow_mode_seconds IN (0, 5, 10, 15, 30) AND (kind = 'text' OR slow_mode_seconds = 0));

CREATE INDEX messages_author_time ON messages (channel_id, author_id, created_at DESC);

-- +goose Down
DROP INDEX messages_author_time;
ALTER TABLE server_channels DROP COLUMN slow_mode_seconds, DROP COLUMN topic;
