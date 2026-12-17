-- +goose Up
ALTER TABLE messages
    DROP CONSTRAINT messages_body_check,
    ADD COLUMN reply_to uuid REFERENCES messages(id),
    ADD COLUMN forwarded_from uuid,
    ADD COLUMN forwarded_author text,
    ADD COLUMN reactions jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN revision bigint NOT NULL DEFAULT 1,
    ADD COLUMN edited boolean NOT NULL DEFAULT false,
    ADD COLUMN deleted boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT messages_body_check CHECK (
        char_length(body) <= 2000 AND (body <> '' OR file_name IS NOT NULL OR deleted)
    );
CREATE INDEX messages_replies ON messages(reply_to) WHERE reply_to IS NOT NULL;

-- +goose Down
UPDATE messages SET body='Сообщение удалено' WHERE deleted;
ALTER TABLE messages DROP CONSTRAINT messages_body_check,
    DROP COLUMN reply_to, DROP COLUMN forwarded_from, DROP COLUMN forwarded_author,
    DROP COLUMN reactions, DROP COLUMN revision, DROP COLUMN edited, DROP COLUMN deleted,
    ADD CONSTRAINT messages_body_check CHECK (
        char_length(body) <= 2000 AND (body <> '' OR file_name IS NOT NULL)
    );
