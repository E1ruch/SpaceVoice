-- +goose Up
CREATE TABLE auth_limits (
    key_hash bytea PRIMARY KEY,
    expires_at timestamptz NOT NULL,
    attempts integer NOT NULL
);
CREATE INDEX auth_limits_expiry ON auth_limits (expires_at);

-- +goose Down
DROP TABLE auth_limits;
