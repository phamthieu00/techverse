//go:build integration

package postgres_test

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/platform/postgres"
	"techverse/apps/api/internal/platform/postgres/pgtest"
	"techverse/apps/api/migrations"
)

const (
	testTimeout   = 30 * time.Second
	initMigration = "00001_init.sql"
)

// applicationTables are the tables 00001_init.sql creates.
var applicationTables = []string{
	"lab_configurations", "learning_events", "mission_progress", "profiles", "unit_progress", "user_preferences",
}

func newMigrator(t *testing.T, databaseURL string) *postgres.Migrator {
	t.Helper()
	migrator, err := postgres.NewMigrator(databaseURL, migrations.FS)
	if err != nil {
		t.Fatalf("NewMigrator: %v", err)
	}
	t.Cleanup(func() {
		if err := migrator.Close(); err != nil {
			t.Errorf("close migrator: %v", err)
		}
	})
	return migrator
}

func connect(t *testing.T, databaseURL string) *pgxpool.Pool {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	pool, err := postgres.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatalf("Connect: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// publicTables lists the tables of the public schema, goose's own excluded.
func publicTables(t *testing.T, pool *pgxpool.Pool) []string {
	t.Helper()
	rows, err := pool.Query(context.Background(), `
		SELECT table_name::text FROM information_schema.tables
		WHERE table_schema = 'public' AND table_name <> 'goose_db_version'
		ORDER BY table_name`)
	if err != nil {
		t.Fatalf("list tables: %v", err)
	}
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		t.Fatalf("list tables: %v", err)
	}
	return tables
}

func TestMigrationsUpAndDown(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()

	databaseURL := pgtest.NewDatabase(t)
	pool := connect(t, databaseURL)
	migrator := newMigrator(t, databaseURL)

	var version string
	if err := pool.QueryRow(ctx, `SHOW server_version`).Scan(&version); err != nil {
		t.Fatalf("SHOW server_version: %v", err)
	}
	t.Logf("Postgres server version: %s", version)

	// A new database: one known migration, not applied yet.
	statuses, err := migrator.Status(ctx)
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if len(statuses) != 1 || statuses[0].Name != initMigration || statuses[0].Version != 1 || statuses[0].Applied {
		t.Fatalf("status on an empty database = %+v, want %s pending", statuses, initMigration)
	}
	if tables := publicTables(t, pool); len(tables) != 0 {
		t.Fatalf("an empty database already holds tables: %v", tables)
	}

	// Up applies it and creates the schema.
	applied, err := migrator.Up(ctx)
	if err != nil {
		t.Fatalf("Up: %v", err)
	}
	if len(applied) != 1 || applied[0].Name != initMigration {
		t.Fatalf("Up applied %+v, want %s", applied, initMigration)
	}
	if tables := publicTables(t, pool); !slices.Equal(tables, applicationTables) {
		t.Errorf("tables after Up = %v, want %v", tables, applicationTables)
	}
	var indexDefinition string
	err = pool.QueryRow(ctx, `SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'learning_events_profile_occurred_idx'`).
		Scan(&indexDefinition)
	if err != nil {
		t.Fatalf("the history index is missing: %v", err)
	}
	if !strings.Contains(indexDefinition, "(profile_id, occurred_at DESC)") {
		t.Errorf("history index = %s, want it on (profile_id, occurred_at DESC)", indexDefinition)
	}

	// Up is idempotent.
	if again, err := migrator.Up(ctx); err != nil || len(again) != 0 {
		t.Errorf("second Up applied %+v (err %v), want nothing", again, err)
	}
	statuses, err = migrator.Status(ctx)
	if err != nil {
		t.Fatalf("Status: %v", err)
	}
	if len(statuses) != 1 || !statuses[0].Applied || statuses[0].AppliedAt.IsZero() {
		t.Errorf("status after Up = %+v, want %s applied", statuses, initMigration)
	}

	// Down removes everything Up created.
	rolledBack, ok, err := migrator.Down(ctx)
	if err != nil || !ok || rolledBack.Name != initMigration {
		t.Fatalf("Down = %+v, %v, %v; want %s rolled back", rolledBack, ok, err, initMigration)
	}
	if tables := publicTables(t, pool); len(tables) != 0 {
		t.Errorf("tables left after Down: %v", tables)
	}
	var leftovers int
	err = pool.QueryRow(ctx, `
		SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relname NOT LIKE 'goose_db_version%'`).Scan(&leftovers)
	if err != nil {
		t.Fatalf("count leftovers: %v", err)
	}
	if leftovers != 0 {
		t.Errorf("%d relations (tables, indexes, sequences) are left after Down", leftovers)
	}

	// Nothing more to roll back.
	if _, ok, err := migrator.Down(ctx); err != nil || ok {
		t.Errorf("Down on an empty schema = %v, %v; want nothing to roll back", ok, err)
	}

	// And the migration can be applied again after its own Down.
	if applied, err := migrator.Up(ctx); err != nil || len(applied) != 1 {
		t.Fatalf("Up after Down applied %+v (err %v)", applied, err)
	}
	if tables := publicTables(t, pool); !slices.Equal(tables, applicationTables) {
		t.Errorf("tables after the second Up = %v, want %v", tables, applicationTables)
	}
}

// TestSchemaConstraints checks that the database itself refuses rows the
// application must never write.
func TestSchemaConstraints(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	pool := pgtest.NewPool(t)

	profileID := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO profiles (id, token_hash) VALUES ($1, $2)`, profileID, []byte("hash-1")); err != nil {
		t.Fatalf("insert profile: %v", err)
	}

	const (
		checkViolation      = "23514"
		foreignKeyViolation = "23503"
		uniqueViolation     = "23505"
		notNullViolation    = "23502"
	)
	tests := []struct {
		name  string
		query string
		args  []any
		code  string
	}{
		{
			"two profiles with one token hash",
			`INSERT INTO profiles (id, token_hash) VALUES ($1, $2)`,
			[]any{uuid.New(), []byte("hash-1")}, uniqueViolation,
		},
		{
			"a profile without a token hash",
			`INSERT INTO profiles (id) VALUES ($1)`,
			[]any{uuid.New()}, notNullViolation,
		},
		{
			"preferences with an unknown locale",
			`INSERT INTO user_preferences (profile_id, locale) VALUES ($1, 'fr')`,
			[]any{profileID}, checkViolation,
		},
		{
			"preferences with an unknown motion setting",
			`INSERT INTO user_preferences (profile_id, reduced_motion) VALUES ($1, 'sometimes')`,
			[]any{profileID}, checkViolation,
		},
		{
			"preferences of a missing profile",
			`INSERT INTO user_preferences (profile_id) VALUES ($1)`,
			[]any{uuid.New()}, foreignKeyViolation,
		},
		{
			"a unit with an unknown kind",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status) VALUES ($1, 'a.b', 'a', 'quiz', 'in_progress')`,
			[]any{profileID}, checkViolation,
		},
		{
			"a unit with an unknown status",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status) VALUES ($1, 'a.b', 'a', 'lab', 'failed')`,
			[]any{profileID}, checkViolation,
		},
		{
			"a unit with a score above 100",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status, score) VALUES ($1, 'a.b', 'a', 'lab', 'in_progress', 101)`,
			[]any{profileID}, checkViolation,
		},
		{
			"a unit with a negative score",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status, score) VALUES ($1, 'a.b', 'a', 'lab', 'in_progress', -1)`,
			[]any{profileID}, checkViolation,
		},
		{
			"a unit with negative attempts",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status, attempts) VALUES ($1, 'a.b', 'a', 'lab', 'in_progress', -1)`,
			[]any{profileID}, checkViolation,
		},
		{
			"a completed unit without a completion time",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status) VALUES ($1, 'a.b', 'a', 'lab', 'completed')`,
			[]any{profileID}, checkViolation,
		},
		{
			"a unit of a missing profile",
			`INSERT INTO unit_progress (profile_id, unit_id, domain_id, kind, status) VALUES ($1, 'a.b', 'a', 'lab', 'in_progress')`,
			[]any{uuid.New()}, foreignKeyViolation,
		},
		{
			"a mission with an unknown status",
			`INSERT INTO mission_progress (profile_id, mission_id, status, started_at) VALUES ($1, 'm', 'paused', now())`,
			[]any{profileID}, checkViolation,
		},
		{
			"a completed mission without a completion time",
			`INSERT INTO mission_progress (profile_id, mission_id, status, started_at) VALUES ($1, 'm', 'completed', now())`,
			[]any{profileID}, checkViolation,
		},
		{
			"a mission without a start time",
			`INSERT INTO mission_progress (profile_id, mission_id, status) VALUES ($1, 'm', 'active')`,
			[]any{profileID}, notNullViolation,
		},
		{
			"a lab configuration of a missing profile",
			`INSERT INTO lab_configurations (profile_id, unit_id, configuration, configured_at) VALUES ($1, 'a.b', '{}', now())`,
			[]any{uuid.New()}, foreignKeyViolation,
		},
		{
			"an event of a missing profile",
			`INSERT INTO learning_events (id, profile_id, type, payload, occurred_at) VALUES ($1, $2, 'lesson.completed', '{}', now())`,
			[]any{uuid.New(), uuid.New()}, foreignKeyViolation,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := pool.Exec(ctx, tt.query, tt.args...)
			var pgErr *pgconn.PgError
			if !errors.As(err, &pgErr) {
				t.Fatalf("error = %v, want SQLSTATE %s", err, tt.code)
			}
			if pgErr.Code != tt.code {
				t.Errorf("SQLSTATE = %s (%s), want %s", pgErr.Code, pgErr.Message, tt.code)
			}
		})
	}

	// The same event id cannot be stored twice, even for another profile.
	eventID := uuid.New()
	insertEvent := `INSERT INTO learning_events (id, profile_id, type, payload, occurred_at) VALUES ($1, $2, 'lesson.completed', '{}', now())`
	if _, err := pool.Exec(ctx, insertEvent, eventID, profileID); err != nil {
		t.Fatalf("insert event: %v", err)
	}
	otherProfile := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO profiles (id, token_hash) VALUES ($1, $2)`, otherProfile, []byte("hash-2")); err != nil {
		t.Fatalf("insert profile: %v", err)
	}
	_, err := pool.Exec(ctx, insertEvent, eventID, otherProfile)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != uniqueViolation {
		t.Errorf("re-using an event id: error = %v, want a unique violation", err)
	}
}

func TestConnect(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	// Not defer: the subtests are parallel and only run after this function
	// returns. Cleanup runs once they have all finished.
	t.Cleanup(cancel)

	t.Run("reachable database", func(t *testing.T) {
		t.Parallel()
		pool := connect(t, pgtest.NewDatabase(t))
		var one int
		if err := pool.QueryRow(ctx, `SELECT 1`).Scan(&one); err != nil || one != 1 {
			t.Errorf("SELECT 1 = %d, %v", one, err)
		}
	})

	t.Run("malformed URL", func(t *testing.T) {
		t.Parallel()
		if pool, err := postgres.Connect(ctx, "postgres://user:secret-word@host:not-a-port/db"); err == nil {
			pool.Close()
			t.Fatal("Connect accepted a malformed URL")
		} else if strings.Contains(err.Error(), "secret-word") {
			t.Errorf("the error leaks the password: %v", err)
		}
	})

	t.Run("nothing listening", func(t *testing.T) {
		t.Parallel()
		pool, err := postgres.Connect(ctx, "postgres://user:secret-word@127.0.0.1:1/db?sslmode=disable&connect_timeout=2")
		if err == nil {
			pool.Close()
			t.Fatal("Connect succeeded with nothing listening")
		}
		if strings.Contains(err.Error(), "secret-word") {
			t.Errorf("the error leaks the password: %v", err)
		}
	})

	t.Run("database that does not exist", func(t *testing.T) {
		t.Parallel()
		// Derive a URL on the same server from a database that does exist.
		existing := pgtest.NewDatabase(t)
		missing := existing[:strings.LastIndex(existing, "/")+1] + "techverse_no_such_database"
		if suffix := strings.Index(existing, "?"); suffix >= 0 {
			missing += existing[suffix:]
		}
		if pool, err := postgres.Connect(ctx, missing); err == nil {
			pool.Close()
			t.Fatal("Connect succeeded for a database that does not exist")
		}
	})
}
