-- +goose Up
ALTER TABLE spaces ADD COLUMN logo bytea CHECK (octet_length(logo) <= 49152);

-- +goose Down
ALTER TABLE spaces DROP COLUMN logo;
