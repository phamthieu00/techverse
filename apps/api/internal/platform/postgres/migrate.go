package postgres

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"path"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

// Migration describes one migration that was applied or rolled back.
type Migration struct {
	Version  int64
	Name     string
	Duration time.Duration
}

// MigrationStatus describes one known migration and whether it is applied.
type MigrationStatus struct {
	Version   int64
	Name      string
	Applied   bool
	AppliedAt time.Time
}

// Migrator applies the SQL migrations found in a file system.
type Migrator struct {
	provider *goose.Provider
}

// NewMigrator opens its own database handle for the migrations in fsys. Close
// it when done.
func NewMigrator(databaseURL string, fsys fs.FS) (*Migrator, error) {
	cfg, err := pgx.ParseConfig(databaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse DATABASE_URL: %w", err)
	}
	db := stdlib.OpenDB(*cfg)

	provider, err := goose.NewProvider(goose.DialectPostgres, db, fsys)
	if err != nil {
		return nil, errors.Join(fmt.Errorf("load migrations: %w", err), db.Close())
	}
	return &Migrator{provider: provider}, nil
}

// Close releases the database handle.
func (m *Migrator) Close() error {
	if err := m.provider.Close(); err != nil {
		return fmt.Errorf("close migration database handle: %w", err)
	}
	return nil
}

// Up applies every pending migration and returns the ones it applied.
func (m *Migrator) Up(ctx context.Context) ([]Migration, error) {
	results, err := m.provider.Up(ctx)
	if err != nil {
		return nil, fmt.Errorf("apply migrations: %w", err)
	}
	applied := make([]Migration, 0, len(results))
	for _, result := range results {
		applied = append(applied, fromResult(result))
	}
	return applied, nil
}

// Down rolls back the most recently applied migration. It returns false when
// there was nothing to roll back.
func (m *Migrator) Down(ctx context.Context) (Migration, bool, error) {
	result, err := m.provider.Down(ctx)
	if errors.Is(err, goose.ErrNoNextVersion) {
		return Migration{}, false, nil
	}
	if err != nil {
		return Migration{}, false, fmt.Errorf("roll back migration: %w", err)
	}
	return fromResult(result), true, nil
}

// Status lists every known migration in version order.
func (m *Migrator) Status(ctx context.Context) ([]MigrationStatus, error) {
	statuses, err := m.provider.Status(ctx)
	if err != nil {
		return nil, fmt.Errorf("read migration status: %w", err)
	}
	out := make([]MigrationStatus, 0, len(statuses))
	for _, status := range statuses {
		out = append(out, MigrationStatus{
			Version:   status.Source.Version,
			Name:      path.Base(status.Source.Path),
			Applied:   status.State == goose.StateApplied,
			AppliedAt: status.AppliedAt,
		})
	}
	return out, nil
}

func fromResult(result *goose.MigrationResult) Migration {
	return Migration{
		Version:  result.Source.Version,
		Name:     path.Base(result.Source.Path),
		Duration: result.Duration,
	}
}
