//go:build integration

package profile

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/platform/apitime"
	"techverse/apps/api/internal/platform/postgres/pgtest"
)

// These tests need a running Postgres (see pgtest).

// movingClock is a clock tests can advance.
type movingClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *movingClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *movingClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func newPostgresService(t *testing.T) (*Service, *PostgresStore, *pgxpool.Pool, *movingClock) {
	t.Helper()
	pool := pgtest.NewPool(t)
	store := NewPostgresStore(pool)
	clock := &movingClock{now: time.Date(2026, 1, 15, 8, 30, 0, 123_000_000, time.UTC)}
	return NewService(store, clock.Now), store, pool, clock
}

func TestPostgresProfileLifecycle(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	service, _, pool, clock := newPostgresService(t)
	createdAt := clock.Now()

	created, token, err := service.Create(ctx)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if !created.CreatedAt.Equal(createdAt) {
		t.Errorf("createdAt = %s, want %s", created.CreatedAt, createdAt)
	}

	// Only the SHA-256 of the token is stored, never the token.
	var (
		storedHash []byte
		storedAt   time.Time
		seenAt     time.Time
	)
	err = pool.QueryRow(ctx, `SELECT token_hash, created_at, last_seen_at FROM profiles WHERE id = $1`, created.ID).
		Scan(&storedHash, &storedAt, &seenAt)
	if err != nil {
		t.Fatalf("select profile row: %v", err)
	}
	wantHash := sha256.Sum256([]byte(token))
	if !bytes.Equal(storedHash, wantHash[:]) {
		t.Errorf("token_hash is not the SHA-256 of the token")
	}
	if bytes.Contains(storedHash, []byte(token)) {
		t.Error("the token itself is stored")
	}
	var leaked int
	err = pool.QueryRow(ctx, `SELECT count(*) FROM profiles p WHERE p::text LIKE '%' || $1 || '%'`, token).Scan(&leaked)
	if err != nil {
		t.Fatalf("search for the token: %v", err)
	}
	if leaked != 0 {
		t.Error("a profiles row contains the token in clear text")
	}
	if !storedAt.Equal(createdAt) || !seenAt.Equal(createdAt) {
		t.Errorf("created_at = %s, last_seen_at = %s, want both %s", storedAt, seenAt, createdAt)
	}

	// The token authenticates; anything else does not.
	if id, err := service.Authenticate(ctx, token); err != nil || id != created.ID {
		t.Fatalf("Authenticate = %s, %v; want %s", id, err, created.ID)
	}
	flipped := []byte(token)
	if flipped[0] == 'A' {
		flipped[0] = 'B'
	} else {
		flipped[0] = 'A'
	}
	for name, candidate := range map[string]string{
		"one character changed": string(flipped),
		"empty":                 "",
		"too short":             token[:42],
		"too long":              token + "A",
		"the profile id":        created.ID.String(),
	} {
		if _, err := service.Authenticate(ctx, candidate); !errors.Is(err, ErrInvalidToken) {
			t.Errorf("%s: error = %v, want ErrInvalidToken", name, err)
		}
	}

	// A new profile has the default preferences and no preferences row.
	found, preferences, err := service.Get(ctx, created.ID)
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if found != created || preferences != DefaultPreferences() {
		t.Errorf("Get = %+v, %+v; want %+v with the defaults", found, preferences, created)
	}

	// Saving and replacing preferences.
	for _, want := range []Preferences{
		{Locale: "vi", ReducedMotion: "on"},
		{Locale: "en", ReducedMotion: "off"},
	} {
		clock.Advance(time.Minute)
		if saved, err := service.UpdatePreferences(ctx, created.ID, want); err != nil || saved != want {
			t.Fatalf("UpdatePreferences(%+v) = %+v, %v", want, saved, err)
		}
		if _, got, err := service.Get(ctx, created.ID); err != nil || got != want {
			t.Errorf("Get after saving %+v = %+v, %v", want, got, err)
		}
		var updatedAt time.Time
		if err := pool.QueryRow(ctx, `SELECT updated_at FROM user_preferences WHERE profile_id = $1`, created.ID).Scan(&updatedAt); err != nil {
			t.Fatalf("select preferences row: %v", err)
		}
		if !updatedAt.Equal(clock.Now()) {
			t.Errorf("updated_at = %s, want %s", updatedAt, clock.Now())
		}
	}

	// Invalid preferences never reach the database.
	var invalid *InvalidPreferencesError
	if _, err := service.UpdatePreferences(ctx, created.ID, Preferences{Locale: "fr", ReducedMotion: "on"}); !errors.As(err, &invalid) {
		t.Errorf("error = %v, want InvalidPreferencesError", err)
	}
	if _, got, _ := service.Get(ctx, created.ID); got.Locale != "en" {
		t.Errorf("invalid preferences changed the stored locale to %q", got.Locale)
	}
}

func TestPostgresProfilesAreIndependent(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	service, _, _, _ := newPostgresService(t)

	first, firstToken, err := service.Create(ctx)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	second, secondToken, err := service.Create(ctx)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if first.ID == second.ID || firstToken == secondToken {
		t.Fatal("two profiles share an id or a token")
	}
	if id, err := service.Authenticate(ctx, secondToken); err != nil || id != second.ID {
		t.Errorf("the second token resolved to %s, %v", id, err)
	}
	if _, err := service.UpdatePreferences(ctx, first.ID, Preferences{Locale: "vi", ReducedMotion: "on"}); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}
	if _, preferences, err := service.Get(ctx, second.ID); err != nil || preferences != DefaultPreferences() {
		t.Errorf("the second profile's preferences = %+v, %v; want the defaults", preferences, err)
	}
}

func TestPostgresMissingProfile(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	service, store, _, clock := newPostgresService(t)
	missing := uuid.New()

	if _, _, err := service.Get(ctx, missing); !errors.Is(err, ErrNotFound) {
		t.Errorf("Get: error = %v, want ErrNotFound", err)
	}
	if _, err := service.UpdatePreferences(ctx, missing, DefaultPreferences()); !errors.Is(err, ErrNotFound) {
		t.Errorf("UpdatePreferences: error = %v, want ErrNotFound", err)
	}
	if _, err := store.FindByTokenHash(ctx, []byte("no such hash")); !errors.Is(err, ErrNotFound) {
		t.Errorf("FindByTokenHash: error = %v, want ErrNotFound", err)
	}
	// Touching a missing profile is a harmless no-op.
	if err := store.Touch(ctx, missing, clock.Now()); err != nil {
		t.Errorf("Touch: %v", err)
	}
}

func TestPostgresDuplicateTokenHashIsRejected(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	_, store, _, clock := newPostgresService(t)

	hash := []byte("the same hash")
	first := Profile{ID: uuid.New(), CreatedAt: apitime.New(clock.Now())}
	if err := store.Create(ctx, first, hash); err != nil {
		t.Fatalf("Create: %v", err)
	}
	if err := store.Create(ctx, Profile{ID: uuid.New(), CreatedAt: apitime.New(clock.Now())}, hash); err == nil {
		t.Error("a second profile with the same token hash was stored")
	}
	if err := store.Create(ctx, first, []byte("another hash")); err == nil {
		t.Error("a second profile with the same id was stored")
	}
}

func TestPostgresLastSeenIsRecordedSparingly(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	service, store, pool, clock := newPostgresService(t)
	createdAt := clock.Now()

	created, token, err := service.Create(ctx)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	lastSeen := func() time.Time {
		t.Helper()
		var at time.Time
		if err := pool.QueryRow(ctx, `SELECT last_seen_at FROM profiles WHERE id = $1`, created.ID).Scan(&at); err != nil {
			t.Fatalf("select last_seen_at: %v", err)
		}
		return at
	}
	authenticate := func() {
		t.Helper()
		if _, err := service.Authenticate(ctx, token); err != nil {
			t.Fatalf("Authenticate: %v", err)
		}
	}

	// Requests shortly after one another do not write.
	clock.Advance(touchInterval - time.Second)
	authenticate()
	if got := lastSeen(); !got.Equal(createdAt) {
		t.Errorf("last_seen_at = %s after %v, want it unchanged", got, touchInterval-time.Second)
	}

	// Once the interval has passed, the next request records the visit.
	clock.Advance(time.Second)
	authenticate()
	if got := lastSeen(); !got.Equal(clock.Now()) {
		t.Errorf("last_seen_at = %s, want %s", got, clock.Now())
	}

	// last_seen_at never moves backwards.
	recorded := lastSeen()
	if err := store.Touch(ctx, created.ID, createdAt); err != nil {
		t.Fatalf("Touch: %v", err)
	}
	if got := lastSeen(); !got.Equal(recorded) {
		t.Errorf("last_seen_at moved back to %s", got)
	}
}
