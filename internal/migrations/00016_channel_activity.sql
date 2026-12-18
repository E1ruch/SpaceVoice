-- +goose Up
CREATE TABLE channel_reads (
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id uuid NOT NULL REFERENCES server_channels(id) ON DELETE CASCADE,
    seq bigint NOT NULL CHECK (seq >= 0),
    PRIMARY KEY (user_id, channel_id)
);
ALTER TABLE messages ADD COLUMN pinned boolean NOT NULL DEFAULT false;
CREATE INDEX messages_pinned ON messages(channel_id,seq) WHERE pinned;

-- +goose Down
ALTER TABLE messages DROP COLUMN pinned;
DROP TABLE channel_reads;
