//go:build integration

package progress

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/postgres/pgtest"
)

// These tests need a running Postgres (see pgtest). Each top-level test gets a
// private, freshly migrated database that is dropped when the test ends.

// insertProfile creates a profile row directly.
func insertProfile(t testing.TB, pool *pgxpool.Pool, createdAt time.Time) uuid.UUID {
	t.Helper()
	id := uuid.New()
	tokenHash := sha256.Sum256(id[:])
	_, err := pool.Exec(context.Background(),
		`INSERT INTO profiles (id, token_hash, created_at, last_seen_at) VALUES ($1, $2, $3, $3)`,
		id, tokenHash[:], createdAt)
	if err != nil {
		t.Fatalf("insert profile: %v", err)
	}
	return id
}

// postgresUnderTest runs the store suites against Postgres.
func postgresUnderTest(t *testing.T) (storeUnderTest, *pgxpool.Pool) {
	t.Helper()
	pool := pgtest.NewPool(t)
	return storeUnderTest{
		store:      NewPostgresStore(pool),
		newProfile: func(t *testing.T) uuid.UUID { return insertProfile(t, pool, profileCreatedAt) },
	}, pool
}

func count(t testing.TB, pool *pgxpool.Pool, query string, args ...any) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(), query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

func TestPostgresProjectionRules(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)
	testProjectionRules(t, sut)
}

func TestPostgresChangedUnits(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)
	testChangedUnits(t, sut)
}

func TestPostgresIdempotency(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)
	testIdempotency(t, sut)
}

func TestPostgresConvergesUnderShuffledReplay(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)
	for seed := uint64(1); seed <= 8; seed++ {
		t.Run(fmt.Sprintf("seed %d", seed), func(t *testing.T) {
			t.Parallel()
			testConvergence(t, sut, seed)
		})
	}
}

func TestPostgresReset(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	testReset(t, sut)

	// Reset leaves the profile itself and its preferences alone.
	ctx := context.Background()
	profileID := sut.newProfile(t)
	if _, err := pool.Exec(ctx, `INSERT INTO user_preferences (profile_id, locale) VALUES ($1, 'vi')`, profileID); err != nil {
		t.Fatalf("insert preferences: %v", err)
	}
	apply(t, sut.store, profileID, serverNow,
		lessonCompleted(t, unitA, events.KindTheory, intPtr(90), minute(1)),
		labConfigured(t, unitB, map[string]any{"mode": "drop"}, minute(2)),
		missionStarted(t, missionX, minute(3)))
	if err := sut.store.Reset(ctx, profileID); err != nil {
		t.Fatalf("Reset: %v", err)
	}
	for table, want := range map[string]int{
		"profiles WHERE id = $1":                   1,
		"user_preferences WHERE profile_id = $1":   1,
		"unit_progress WHERE profile_id = $1":      0,
		"lab_configurations WHERE profile_id = $1": 0,
		"mission_progress WHERE profile_id = $1":   0,
		"learning_events WHERE profile_id = $1":    0,
	} {
		if got := count(t, pool, `SELECT count(*) FROM `+table, profileID); got != want {
			t.Errorf("rows in %s = %d, want %d", table, got, want)
		}
	}
}

func TestPostgresHistory(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)
	testHistory(t, sut)
}

func TestPostgresUnknownProfile(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	testUnknownProfile(t, sut)

	// History of a profile that does not exist is simply empty.
	page, err := sut.store.History(context.Background(), uuid.New(), nil, 10)
	if err != nil || len(page.Events) != 0 || page.Events == nil || page.NextBefore != nil {
		t.Errorf("History for a missing profile = %+v, %v; want an empty page", page, err)
	}
	if got := count(t, pool, `SELECT count(*) FROM learning_events`); got != 1 {
		t.Errorf("learning_events holds %d rows, want only the one accepted event", got)
	}
}

// TestPostgresMatchesTheReferenceModel replays random streams into Postgres
// and into the in-memory model, batch by batch, and requires the same answer
// from both at every step: which events were new, which units changed and the
// whole snapshot. The unit tests pin the model to the rules; this pins the SQL
// to the model.
func TestPostgresMatchesTheReferenceModel(t *testing.T) {
	t.Parallel()
	sut, _ := postgresUnderTest(t)

	for seed := uint64(101); seed <= 112; seed++ {
		t.Run(fmt.Sprintf("seed %d", seed), func(t *testing.T) {
			t.Parallel()
			ctx := context.Background()
			rng := rand.New(rand.NewPCG(seed, seed*31))

			model := newMemoryStore()
			modelProfile := model.addProfile(profileCreatedAt)
			postgresProfile := sut.newProfile(t)

			// Exact lab.configured ties are settled by comparing the stored
			// documents, which the two stores serialise differently, so the
			// stream gives every configuration its own timestamp. Ties are
			// covered by the convergence suite.
			minted := mint(t, randomStream(rng, 150, true))
			for step, batch := range deliveries(rng, minted) {
				now := serverNow.Add(time.Duration(step) * time.Second)
				batch = uniqueByID(batch)

				want, err := model.Apply(ctx, modelProfile, batch, now)
				if err != nil {
					t.Fatalf("model Apply: %v", err)
				}
				got, err := sut.store.Apply(ctx, postgresProfile, batch, now)
				if err != nil {
					t.Fatalf("postgres Apply: %v", err)
				}

				if gotIDs, wantIDs := idsOf(got.Inserted), idsOf(want.Inserted); !slices.Equal(gotIDs, wantIDs) {
					t.Fatalf("step %d: inserted %v, the model inserted %v", step, gotIDs, wantIDs)
				}
				if canonical(t, got.ChangedUnits) != canonical(t, want.ChangedUnits) {
					t.Fatalf("step %d: changed units differ.\npostgres:\n  %s\nmodel:\n  %s\nbatch:\n  %s",
						step, canonical(t, got.ChangedUnits), canonical(t, want.ChangedUnits), canonical(t, envelopesOf(batch)))
				}
				if canonical(t, got.Snapshot) != canonical(t, want.Snapshot) {
					t.Fatalf("step %d: snapshots differ.\npostgres:\n  %s\nmodel:\n  %s\nbatch:\n  %s",
						step, canonical(t, got.Snapshot), canonical(t, want.Snapshot), canonical(t, envelopesOf(batch)))
				}
			}

			// A separate read agrees with what Apply returned.
			want := snapshotOf(t, model, modelProfile)
			if got := snapshotOf(t, sut.store, postgresProfile); canonical(t, got) != canonical(t, want) {
				t.Errorf("final snapshots differ.\npostgres:\n  %s\nmodel:\n  %s", canonical(t, got), canonical(t, want))
			}
			if len(want.Units) < 3 || len(want.Labs) < 2 || len(want.Missions) < 2 {
				t.Fatalf("seed %d produced a thin snapshot, pick another", seed)
			}

			// The history pages are the same too, for several page sizes.
			for _, limit := range []int{1, 7, 50, MaxHistoryLimit} {
				var modelBefore, postgresBefore *time.Time
				for page := 0; ; page++ {
					wantPage, err := model.History(ctx, modelProfile, modelBefore, limit)
					if err != nil {
						t.Fatalf("model History: %v", err)
					}
					gotPage, err := sut.store.History(ctx, postgresProfile, postgresBefore, limit)
					if err != nil {
						t.Fatalf("postgres History: %v", err)
					}
					if canonical(t, gotPage) != canonical(t, wantPage) {
						t.Fatalf("limit %d page %d: history differs.\npostgres:\n  %s\nmodel:\n  %s",
							limit, page, canonical(t, gotPage), canonical(t, wantPage))
					}
					if wantPage.NextBefore == nil {
						break
					}
					modelBefore, postgresBefore = &wantPage.NextBefore.Time, &gotPage.NextBefore.Time
				}
			}
		})
	}
}

func idsOf(batch []events.Learning) []uuid.UUID {
	ids := make([]uuid.UUID, len(batch))
	for i, event := range batch {
		ids[i] = event.ID
	}
	return ids
}

func envelopesOf(batch []events.Learning) []events.Envelope {
	envelopes := make([]events.Envelope, len(batch))
	for i, event := range batch {
		envelopes[i] = event.Envelope
	}
	return envelopes
}

// TestPostgresConcurrentBatches sends overlapping batches for one profile from
// many connections at once. Every event must be stored exactly once, by
// exactly one of the writers, and the result must equal a sequential replay.
func TestPostgresConcurrentBatches(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	ctx := context.Background()

	rng := rand.New(rand.NewPCG(2026, 7))
	stream := randomStream(rng, 120, false)
	minted := mint(t, stream)
	profileID := sut.newProfile(t)

	// Each writer delivers the whole stream in its own order and batching.
	const writers = 8
	plans := make([][][]events.Learning, writers)
	for w := range plans {
		plans[w] = deliveries(rng, minted)
	}

	var (
		wg       sync.WaitGroup
		mu       sync.Mutex
		inserted = map[uuid.UUID]int{}
		failures []error
	)
	for _, plan := range plans {
		wg.Go(func() {
			for _, batch := range plan {
				applied, err := sut.store.Apply(ctx, profileID, uniqueByID(batch), serverNow)
				mu.Lock()
				if err != nil {
					failures = append(failures, err)
				}
				for _, event := range applied.Inserted {
					inserted[event.ID]++
				}
				mu.Unlock()
				if err != nil {
					return
				}
			}
		})
	}
	wg.Wait()

	if len(failures) > 0 {
		t.Fatalf("%d concurrent batches failed, first: %v", len(failures), failures[0])
	}
	if len(inserted) != len(minted) {
		t.Errorf("%d distinct events were reported as inserted, want %d", len(inserted), len(minted))
	}
	for id, times := range inserted {
		if times != 1 {
			t.Errorf("event %s was reported as new by %d writers", id, times)
		}
	}
	if got := count(t, pool, `SELECT count(*) FROM learning_events WHERE profile_id = $1`, profileID); got != len(minted) {
		t.Errorf("learning_events holds %d rows, want %d", got, len(minted))
	}

	// The same stream replayed quietly into another profile gives the same
	// projections.
	quiet := sut.newProfile(t)
	apply(t, sut.store, quiet, serverNow, mint(t, stream)...)
	if got, want := canonical(t, snapshotOf(t, sut.store, profileID)), canonical(t, snapshotOf(t, sut.store, quiet)); got != want {
		t.Errorf("concurrent delivery did not converge.\nconcurrent:\n  %s\nsequential:\n  %s", got, want)
	}
}

// TestPostgresResetRacingWithBatches interleaves resets with batches. Whatever
// the interleaving, the projections must equal a replay of exactly the events
// that are still stored: a reset never leaves projections without their
// events, or events without their projections.
func TestPostgresResetRacingWithBatches(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	ctx := context.Background()

	rng := rand.New(rand.NewPCG(99, 1))
	minted := mint(t, randomStream(rng, 90, true))
	profileID := sut.newProfile(t)
	batches := deliveries(rng, minted)

	var wg sync.WaitGroup
	errs := make(chan error, len(batches)+8)
	wg.Go(func() {
		for _, batch := range batches {
			if _, err := sut.store.Apply(ctx, profileID, uniqueByID(batch), serverNow); err != nil {
				errs <- err
				return
			}
		}
	})
	wg.Go(func() {
		for range 8 {
			if err := sut.store.Reset(ctx, profileID); err != nil {
				errs <- err
				return
			}
		}
	})
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatalf("racing writer failed: %v", err)
	}

	// Rebuild the expected projections from the events that survived.
	rows, err := pool.Query(ctx, `SELECT id FROM learning_events WHERE profile_id = $1`, profileID)
	if err != nil {
		t.Fatalf("select surviving events: %v", err)
	}
	surviving := map[uuid.UUID]bool{}
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			t.Fatalf("scan: %v", err)
		}
		surviving[id] = true
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("read surviving events: %v", err)
	}

	model := newMemoryStore()
	modelProfile := model.addProfile(profileCreatedAt)
	var replay []events.Learning
	for _, event := range minted {
		if surviving[event.ID] {
			replay = append(replay, event)
		}
	}
	want, err := model.Apply(ctx, modelProfile, replay, serverNow)
	if err != nil {
		t.Fatalf("model Apply: %v", err)
	}
	got := snapshotOf(t, sut.store, profileID)
	// updatedAt of a unit is the server time of its last change, which the
	// replay cannot know; here every batch used the same server time.
	if canonical(t, got) != canonical(t, want.Snapshot) {
		t.Errorf("projections do not match the %d surviving events.\npostgres:\n  %s\nreplay:\n  %s",
			len(replay), canonical(t, got), canonical(t, want.Snapshot))
	}
}

// TestPostgresApplyIsAtomic checks that a batch which fails half-way leaves
// nothing behind: neither events nor projections.
func TestPostgresApplyIsAtomic(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	ctx := context.Background()
	profileID := sut.newProfile(t)

	good := lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1))
	mission := missionStarted(t, missionX, minute(2))
	// A score outside 0..100 cannot come out of the decoder; forging one makes
	// the unit_progress CHECK constraint fail after the events were inserted.
	bad := challengeCompleted(t, unitB, 100, 0, 1, minute(3))
	payload, ok := bad.Data.(events.ChallengeCompleted)
	if !ok {
		t.Fatalf("payload type = %T", bad.Data)
	}
	payload.Score = 101
	bad.Data = payload

	_, err := sut.store.Apply(ctx, profileID, []events.Learning{good, mission, bad}, serverNow)
	if err == nil {
		t.Fatal("Apply accepted a row that violates a CHECK constraint")
	}
	if errors.Is(err, ErrProfileNotFound) {
		t.Fatalf("unexpected error: %v", err)
	}
	for _, table := range []string{"learning_events", "unit_progress", "lab_configurations", "mission_progress"} {
		if got := count(t, pool, `SELECT count(*) FROM `+table); got != 0 {
			t.Errorf("%s holds %d rows after a failed batch, want 0", table, got)
		}
	}

	// The store is still usable and the good events can be sent again.
	applied := apply(t, sut.store, profileID, serverNow, good, mission)
	if len(applied.Inserted) != 2 {
		t.Errorf("after the failed batch %d of 2 events were accepted", len(applied.Inserted))
	}
}

// TestPostgresStoredRows looks at the tables directly, so the suites (which
// read through the store) cannot be fooled by a read that mirrors a bad write.
func TestPostgresStoredRows(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	ctx := context.Background()
	profileID := sut.newProfile(t)

	challenge := challengeCompleted(t, unitA, 85, 1, 3, minute(5))
	configured := labConfigured(t, unitB, map[string]any{"rules": []any{"allow 443", "drop all"}, "ttl": 64}, minute(6))
	started := missionStarted(t, missionX, minute(7))
	received := serverNow.Add(1234 * time.Millisecond)
	apply(t, sut.store, profileID, received, challenge, configured, started)

	var (
		domainID, kind, status string
		score, attempts, hints int
		completedAt, updatedAt time.Time
	)
	err := pool.QueryRow(ctx, `
		SELECT domain_id, kind, status, score, attempts, hints_used, completed_at, updated_at
		FROM unit_progress WHERE profile_id = $1 AND unit_id = $2`, profileID, unitA).
		Scan(&domainID, &kind, &status, &score, &attempts, &hints, &completedAt, &updatedAt)
	if err != nil {
		t.Fatalf("select unit_progress: %v", err)
	}
	if domainID != "networking" || kind != "challenge" || status != "completed" || score != 85 || attempts != 3 || hints != 1 {
		t.Errorf("unit_progress row = %s %s %s score %d attempts %d hints %d", domainID, kind, status, score, attempts, hints)
	}
	if !completedAt.Equal(minute(5)) || !updatedAt.Equal(received) {
		t.Errorf("completed_at = %s (want %s), updated_at = %s (want %s)", completedAt, minute(5), updatedAt, received)
	}

	var configuration string
	var configuredAt time.Time
	err = pool.QueryRow(ctx, `
		SELECT configuration::text, configured_at FROM lab_configurations WHERE profile_id = $1 AND unit_id = $2`,
		profileID, unitB).Scan(&configuration, &configuredAt)
	if err != nil {
		t.Fatalf("select lab_configurations: %v", err)
	}
	if configuration != `{"ttl": 64, "rules": ["allow 443", "drop all"]}` || !configuredAt.Equal(minute(6)) {
		t.Errorf("lab_configurations row = %s at %s", configuration, configuredAt)
	}

	var missionStatus string
	var startedAt time.Time
	var missionCompletedAt *time.Time
	err = pool.QueryRow(ctx, `
		SELECT status, started_at, completed_at FROM mission_progress WHERE profile_id = $1 AND mission_id = $2`,
		profileID, missionX).Scan(&missionStatus, &startedAt, &missionCompletedAt)
	if err != nil {
		t.Fatalf("select mission_progress: %v", err)
	}
	if missionStatus != "active" || !startedAt.Equal(minute(7)) || missionCompletedAt != nil {
		t.Errorf("mission_progress row = %s started %s completed %v", missionStatus, startedAt, missionCompletedAt)
	}

	var eventType, payload string
	var occurredAt, receivedAt time.Time
	err = pool.QueryRow(ctx, `
		SELECT type, payload::text, occurred_at, received_at FROM learning_events WHERE id = $1 AND profile_id = $2`,
		challenge.ID, profileID).Scan(&eventType, &payload, &occurredAt, &receivedAt)
	if err != nil {
		t.Fatalf("select learning_events: %v", err)
	}
	if eventType != "challenge.completed" || !occurredAt.Equal(minute(5)) || !receivedAt.Equal(received) {
		t.Errorf("learning_events row = %s occurred %s received %s", eventType, occurredAt, receivedAt)
	}
	if canonical(t, rawJSON(payload)) != canonical(t, challenge.Payload) {
		t.Errorf("stored payload = %s, sent %s", payload, challenge.Payload)
	}
	if got := count(t, pool, `SELECT count(*) FROM learning_events WHERE profile_id = $1`, profileID); got != 3 {
		t.Errorf("learning_events holds %d rows, want 3", got)
	}
}

// rawJSON marks a string as already-encoded JSON.
type rawJSON string

// MarshalJSON implements json.Marshaler.
func (r rawJSON) MarshalJSON() ([]byte, error) {
	return []byte(r), nil
}

// TestPostgresDeletingAProfileCascades checks the foreign keys.
func TestPostgresDeletingAProfileCascades(t *testing.T) {
	t.Parallel()
	sut, pool := postgresUnderTest(t)
	profileID := sut.newProfile(t)
	keeper := sut.newProfile(t)

	build := func() []events.Learning {
		return []events.Learning{
			lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)),
			labConfigured(t, unitB, map[string]any{"a": 1}, minute(2)),
			missionCompleted(t, missionX, minute(3)),
		}
	}
	apply(t, sut.store, profileID, serverNow, build()...)
	apply(t, sut.store, keeper, serverNow, build()...)

	if _, err := pool.Exec(context.Background(), `DELETE FROM profiles WHERE id = $1`, profileID); err != nil {
		t.Fatalf("delete profile: %v", err)
	}
	for _, table := range []string{"learning_events", "unit_progress", "lab_configurations", "mission_progress"} {
		if got := count(t, pool, `SELECT count(*) FROM `+table+` WHERE profile_id = $1`, profileID); got != 0 {
			t.Errorf("%s still holds %d rows of the deleted profile", table, got)
		}
		if got := count(t, pool, `SELECT count(*) FROM `+table+` WHERE profile_id = $1`, keeper); got == 0 {
			t.Errorf("%s lost the rows of another profile", table)
		}
	}
}
