-- +goose Up
ALTER TABLE messages
    DROP CONSTRAINT messages_body_check,
    ADD COLUMN file_name text,
    ADD COLUMN file_data bytea,
    ADD CONSTRAINT message_attachment CHECK (
        (file_name IS NULL AND file_data IS NULL) OR
        (file_name IS NOT NULL AND char_length(file_name) BETWEEN 1 AND 255
         AND file_data IS NOT NULL AND octet_length(file_data) <= 20971520)
    ),
    ADD CONSTRAINT messages_body_check CHECK (
        char_length(body) <= 2000 AND (body <> '' OR file_name IS NOT NULL)
    );

-- +goose Down
UPDATE messages SET body=file_name WHERE body='';
ALTER TABLE messages DROP CONSTRAINT messages_body_check,
    DROP COLUMN file_name, DROP COLUMN file_data,
    ADD CONSTRAINT messages_body_check CHECK (char_length(body) BETWEEN 1 AND 2000);
