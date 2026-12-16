-- +goose Up
ALTER TABLE users ADD COLUMN avatar bytea CHECK (octet_length(avatar) <= 49152);

-- +goose Down
ALTER TABLE users DROP COLUMN avatar;
