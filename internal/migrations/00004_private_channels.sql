-- +goose Up
-- Older API replicas only know the channels relation. Keep it writable for
-- public channels while withholding private rows during a rolling update.
ALTER TABLE channels RENAME TO server_channels;
ALTER TABLE server_channels
    ADD COLUMN is_private boolean NOT NULL DEFAULT false,
    ADD COLUMN allow_members boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT member_role_requires_private CHECK (is_private OR NOT allow_members);
CREATE VIEW channels AS
    SELECT id, space_id, kind, name, last_seq, created_at
    FROM server_channels WHERE NOT is_private WITH LOCAL CHECK OPTION;

CREATE TABLE channel_members (
    channel_id uuid NOT NULL REFERENCES server_channels(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, user_id)
);

-- +goose Down
-- Never turn private channels into public channels on rollback.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM server_channels WHERE is_private) THEN
        RAISE EXCEPTION 'Cannot downgrade while private channels exist';
    END IF;
END $$;
-- +goose StatementEnd
DROP TABLE channel_members;
DROP VIEW channels;
ALTER TABLE server_channels DROP COLUMN allow_members, DROP COLUMN is_private;
ALTER TABLE server_channels RENAME TO channels;
