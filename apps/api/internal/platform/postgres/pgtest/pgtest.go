// Package pgtest gives integration tests a private, throw-away database on the
// Postgres server that DATABASE_URL points to. Only tests import it.
package pgtest

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/platform/config"
	"techverse/apps/api/internal/platform/postgres"
	"techverse/apps/api/migrations"
)

const setupTimeout = 30 * time.Second

// NewDatabase creates an empty database with a unique name and returns its
// URL. The database is dropped when the test finishes.
func NewDatabase(t testing.TB) string {
	t.Helper()

	base := os.Getenv("DATABASE_URL")
	if base == "" {
		base = config.DefaultDatabaseURL
	}
	parsed, err := url.Parse(base)
	if err != nil || !strings.HasPrefix(parsed.Scheme, "postgres") {
		t.Fatalf("DATABASE_URL must be a postgres:// URL for integration tests")
	}

	ctx, cancel := context.WithTimeout(context.Background(), setupTimeout)
	defer cancel()

	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatalf("connect to Postgres at %s: %v\nstart it with: docker compose up -d --wait postgres", parsed.Host, err)
	}
	defer admin.Close(context.Background())

	suffix := make([]byte, 6)
	if _, err := rand.Read(suffix); err != nil {
		t.Fatalf("generate database name: %v", err)
	}
	name := "techverse_test_" + hex.EncodeToString(suffix)
	quoted := pgx.Identifier{name}.Sanitize()

	if _, err := admin.Exec(ctx, "CREATE DATABASE "+quoted); err != nil {
		t.Fatalf("create test database %s: %v", name, err)
	}
	t.Cleanup(func() {
		dropCtx, dropCancel := context.WithTimeout(context.Background(), setupTimeout)
		defer dropCancel()
		conn, err := pgx.Connect(dropCtx, base)
		if err != nil {
			t.Errorf("connect to drop test database %s: %v", name, err)
			return
		}
		defer conn.Close(context.Background())
		if _, err := conn.Exec(dropCtx, "DROP DATABASE IF EXISTS "+quoted+" WITH (FORCE)"); err != nil {
			t.Errorf("drop test database %s: %v", name, err)
		}
	})

	testURL := *parsed
	testURL.Path = "/" + name
	return testURL.String()
}

// NewMigratedDatabase is NewDatabase with every migration applied.
func NewMigratedDatabase(t testing.TB) string {
	t.Helper()

	databaseURL := NewDatabase(t)
	migrator, err := postgres.NewMigrator(databaseURL, migrations.FS)
	if err != nil {
		t.Fatalf("create migrator: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), setupTimeout)
	defer cancel()
	if _, err := migrator.Up(ctx); err != nil {
		t.Fatalf("migrate test database: %v", err)
	}
	if err := migrator.Close(); err != nil {
		t.Fatalf("close migrator: %v", err)
	}
	return databaseURL
}

// NewPool returns a pool connected to a freshly migrated private database.
func NewPool(t testing.TB) *pgxpool.Pool {
	t.Helper()

	databaseURL := NewMigratedDatabase(t)
	ctx, cancel := context.WithTimeout(context.Background(), setupTimeout)
	defer cancel()
	pool, err := postgres.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatalf("connect to test database: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}
