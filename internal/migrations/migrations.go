package migrations

import (
	"context"
	"embed"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

//go:embed *.sql
var files embed.FS

func Up(ctx context.Context, pool *pgxpool.Pool) error {
	db := stdlib.OpenDBFromPool(pool)
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files)
	if err != nil {
		return err
	}
	_, err = provider.Up(ctx)
	return err
}

// MinimumVersion is a compatibility floor. Additive migrations may run
// before older replicas have drained during a rolling deployment.
const MinimumVersion = 16

func Compatible(ctx context.Context, pool *pgxpool.Pool) (bool, error) {
	var ok bool
	err := pool.QueryRow(ctx, `
		SELECT COALESCE(max(version_id) FILTER (WHERE is_applied),0) >= $1
		    AND to_regclass('messages') IS NOT NULL
		    AND to_regclass('auth_limits') IS NOT NULL
		    AND to_regclass('server_channels') IS NOT NULL
		    AND to_regclass('channel_members') IS NOT NULL
		    AND to_regclass('member_access') IS NOT NULL
		FROM goose_db_version`, MinimumVersion).Scan(&ok)
	return ok, err
}
