-- +goose Up
-- Older codes cannot be recovered from their hash. Keep them valid while
-- allowing a second code to claim the very same invitation.
ALTER TABLE invites ADD COLUMN copy_hash bytea UNIQUE,
    ADD COLUMN quick boolean NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE invites DROP COLUMN copy_hash, DROP COLUMN quick;
