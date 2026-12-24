package profile

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/platform/apitime"
)

// foreignKeyViolation is the SQLSTATE raised when the profile row is gone.
const foreignKeyViolation = "23503"

// PostgresStore is the Store backed by Postgres.
type PostgresStore struct {
	pool *pgxpool.Pool
}

// NewPostgresStore returns a Store that uses pool.
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{pool: pool}
}

// Create implements Store.
func (s *PostgresStore) Create(ctx context.Context, profile Profile, tokenHash []byte) error {
	const query = `
		INSERT INTO profiles (id, token_hash, created_at, last_seen_at)
		VALUES ($1, $2, $3, $3)`
	if _, err := s.pool.Exec(ctx, query, profile.ID, tokenHash, profile.CreatedAt.Time); err != nil {
		return fmt.Errorf("insert profile: %w", err)
	}
	return nil
}

// FindByTokenHash implements Store.
func (s *PostgresStore) FindByTokenHash(ctx context.Context, tokenHash []byte) (Credential, error) {
	const query = `SELECT id, token_hash, last_seen_at FROM profiles WHERE token_hash = $1`
	var credential Credential
	err := s.pool.QueryRow(ctx, query, tokenHash).
		Scan(&credential.ProfileID, &credential.TokenHash, &credential.LastSeenAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return Credential{}, ErrNotFound
	}
	if err != nil {
		return Credential{}, fmt.Errorf("select profile by token hash: %w", err)
	}
	return credential, nil
}

// Touch implements Store.
func (s *PostgresStore) Touch(ctx context.Context, id uuid.UUID, seenAt time.Time) error {
	const query = `UPDATE profiles SET last_seen_at = $2 WHERE id = $1 AND last_seen_at < $2`
	if _, err := s.pool.Exec(ctx, query, id, seenAt); err != nil {
		return fmt.Errorf("update last_seen_at: %w", err)
	}
	return nil
}

// Get implements Store.
func (s *PostgresStore) Get(ctx context.Context, id uuid.UUID) (Profile, *Preferences, error) {
	const query = `
		SELECT p.id, p.created_at, u.locale, u.reduced_motion
		FROM profiles p
		LEFT JOIN user_preferences u ON u.profile_id = p.id
		WHERE p.id = $1`
	var (
		found         Profile
		createdAt     time.Time
		locale        *string
		reducedMotion *string
	)
	err := s.pool.QueryRow(ctx, query, id).Scan(&found.ID, &createdAt, &locale, &reducedMotion)
	if errors.Is(err, pgx.ErrNoRows) {
		return Profile{}, nil, ErrNotFound
	}
	if err != nil {
		return Profile{}, nil, fmt.Errorf("select profile: %w", err)
	}
	found.CreatedAt = apitime.New(createdAt)
	if locale == nil || reducedMotion == nil {
		return found, nil, nil
	}
	return found, &Preferences{Locale: *locale, ReducedMotion: *reducedMotion}, nil
}

// SavePreferences implements Store.
func (s *PostgresStore) SavePreferences(ctx context.Context, id uuid.UUID, preferences Preferences, updatedAt time.Time) error {
	const query = `
		INSERT INTO user_preferences (profile_id, locale, reduced_motion, updated_at)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (profile_id) DO UPDATE SET
			locale = EXCLUDED.locale,
			reduced_motion = EXCLUDED.reduced_motion,
			updated_at = EXCLUDED.updated_at`
	_, err := s.pool.Exec(ctx, query, id, preferences.Locale, preferences.ReducedMotion, updatedAt)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == foreignKeyViolation {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("upsert preferences: %w", err)
	}
	return nil
}
