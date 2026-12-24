package progress

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
)

// The suites in this file describe how any Store must behave. The unit tests
// run them against the in-memory reference model (model_test.go); the
// integration tests run the very same suites against Postgres.

// storeUnderTest is a Store plus a way to create profiles in it.
type storeUnderTest struct {
	store      Store
	newProfile func(t *testing.T) uuid.UUID
}

var (
	// profileCreatedAt is the creation time of every test profile.
	profileCreatedAt = time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	// base is the origin of event timestamps in tests.
	base = time.Date(2026, 1, 15, 9, 0, 0, 0, time.UTC)
	// serverNow is the default server clock for applying batches.
	serverNow = time.Date(2026, 2, 1, 12, 0, 0, 0, time.UTC)
	// decodeNow is far enough ahead that no test timestamp is "in the future".
	decodeNow = time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
)

// minute returns base plus n minutes.
func minute(n int) time.Time {
	return base.Add(time.Duration(n) * time.Minute)
}

func intPtr(v int) *int { return &v }

// newEvent builds a learning event with a fresh id by running a JSON document
// through the real decoder, so tests exercise the same normalisation as the
// API.
func newEvent(t testing.TB, eventType events.Type, at time.Time, payload map[string]any) events.Learning {
	t.Helper()
	raw, err := json.Marshal(map[string]any{
		"id":         uuid.NewString(),
		"type":       eventType,
		"occurredAt": apitime.Format(at),
		"payload":    payload,
	})
	if err != nil {
		t.Fatalf("encode test event: %v", err)
	}
	event, err := events.Decode(raw, decodeNow)
	if err != nil {
		t.Fatalf("test event is invalid: %v (%s)", err, raw)
	}
	return event
}

// unitPayload starts a payload for unitID; the domain is its first segment.
func unitPayload(unitID string, extra map[string]any) map[string]any {
	domainID, _, _ := strings.Cut(unitID, ".")
	payload := map[string]any{"unitId": unitID, "domainId": domainID}
	for key, value := range extra {
		payload[key] = value
	}
	return payload
}

func lessonCompleted(t testing.TB, unitID string, kind events.UnitKind, score *int, at time.Time) events.Learning {
	extra := map[string]any{"kind": kind}
	if score != nil {
		extra["score"] = *score
	}
	return newEvent(t, events.TypeLessonCompleted, at, unitPayload(unitID, extra))
}

func labConfigured(t testing.TB, unitID string, configuration map[string]any, at time.Time) events.Learning {
	return newEvent(t, events.TypeLabConfigured, at, unitPayload(unitID, map[string]any{"configuration": configuration}))
}

func labCompleted(t testing.TB, unitID string, attempts int, at time.Time) events.Learning {
	return newEvent(t, events.TypeLabCompleted, at, unitPayload(unitID, map[string]any{"attempts": attempts}))
}

func challengeCompleted(t testing.TB, unitID string, score, hintsUsed, attempts int, at time.Time) events.Learning {
	return newEvent(t, events.TypeChallengeCompleted, at, unitPayload(unitID, map[string]any{
		"score": score, "hintsUsed": hintsUsed, "attempts": attempts,
	}))
}

func scenarioFailed(t testing.TB, unitID string, kind events.UnitKind, at time.Time) events.Learning {
	return newEvent(t, events.TypeScenarioFailed, at, unitPayload(unitID, map[string]any{"kind": kind, "reason": "objective-not-met"}))
}

func missionStarted(t testing.TB, missionID string, at time.Time) events.Learning {
	return newEvent(t, events.TypeMissionStarted, at, map[string]any{"missionId": missionID})
}

func missionCompleted(t testing.TB, missionID string, at time.Time) events.Learning {
	return newEvent(t, events.TypeMissionCompleted, at, map[string]any{"missionId": missionID})
}

// apply folds one batch into the store and fails the test on error.
func apply(t testing.TB, store Store, profileID uuid.UUID, now time.Time, batch ...events.Learning) Applied {
	t.Helper()
	applied, err := store.Apply(context.Background(), profileID, uniqueByID(batch), now)
	if err != nil {
		t.Fatalf("Apply: %v", err)
	}
	return applied
}

func snapshotOf(t testing.TB, store Store, profileID uuid.UUID) Snapshot {
	t.Helper()
	snapshot, err := store.Snapshot(context.Background(), profileID)
	if err != nil {
		t.Fatalf("Snapshot: %v", err)
	}
	return snapshot
}

// canonical renders any value as JSON with sorted keys and normalised
// numbers, so values that mean the same compare equal as strings. It hides
// the formatting differences between Go's and Postgres's JSON output.
func canonical(t testing.TB, value any) string {
	t.Helper()
	first, err := json.Marshal(value)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	var generic any
	if err := json.Unmarshal(first, &generic); err != nil {
		t.Fatalf("decode: %v", err)
	}
	second, err := json.Marshal(generic)
	if err != nil {
		t.Fatalf("encode: %v", err)
	}
	return string(second)
}

func findUnit(t testing.TB, snapshot Snapshot, unitID string) UnitProgress {
	t.Helper()
	for _, unit := range snapshot.Units {
		if unit.UnitID == unitID {
			return unit
		}
	}
	t.Fatalf("unit %s is not in the snapshot %s", unitID, canonical(t, snapshot))
	return UnitProgress{}
}

func findLab(t testing.TB, snapshot Snapshot, unitID string) LabConfiguration {
	t.Helper()
	for _, lab := range snapshot.Labs {
		if lab.UnitID == unitID {
			return lab
		}
	}
	t.Fatalf("lab %s is not in the snapshot %s", unitID, canonical(t, snapshot))
	return LabConfiguration{}
}

func findMission(t testing.TB, snapshot Snapshot, missionID string) MissionProgress {
	t.Helper()
	for _, mission := range snapshot.Missions {
		if mission.MissionID == missionID {
			return mission
		}
	}
	t.Fatalf("mission %s is not in the snapshot %s", missionID, canonical(t, snapshot))
	return MissionProgress{}
}

// wantUnit is the expected state of a unit. UpdatedAt is not compared.
type wantUnit struct {
	Kind        events.UnitKind
	Status      events.UnitStatus
	Score       *int
	Attempts    int
	HintsUsed   *int
	CompletedAt *time.Time
}

func checkUnit(t testing.TB, snapshot Snapshot, unitID string, want wantUnit) {
	t.Helper()
	got := findUnit(t, snapshot, unitID)
	domainID, _, _ := strings.Cut(unitID, ".")
	expected := UnitProgress{
		UnitID:      unitID,
		DomainID:    domainID,
		Kind:        want.Kind,
		Status:      want.Status,
		Score:       want.Score,
		Attempts:    want.Attempts,
		HintsUsed:   want.HintsUsed,
		CompletedAt: apitime.NewPtr(want.CompletedAt),
		UpdatedAt:   got.UpdatedAt,
	}
	if canonical(t, got) != canonical(t, expected) {
		t.Errorf("unit %s =\n  %s\nwant\n  %s", unitID, canonical(t, got), canonical(t, expected))
	}
}

func timePtr(at time.Time) *time.Time { return &at }

const (
	unitA    = "networking.tcp-castle.alpha"
	unitB    = "networking.dns-harbor.beta"
	unitC    = "linux.kernel-keep.gamma"
	missionX = "production-ready-api"
	missionY = "secure-the-harbor"
)

// testProjectionRules checks each projection rule. Every case is applied in
// the order given and in reverse, and must end in the same rows.
func testProjectionRules(t *testing.T, sut storeUnderTest) {
	configA := map[string]any{"firewall": "allow", "port": 443}
	configB := map[string]any{"firewall": "drop", "port": 80}
	configC := map[string]any{"firewall": "reject", "nested": map[string]any{"on": true}}

	cases := []struct {
		name string
		// build mints the events of the case with fresh ids.
		build func(t testing.TB) []events.Learning
		check func(t testing.TB, snapshot Snapshot)
	}{
		{
			name: "lesson.completed creates a completed unit of the payload kind",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1))}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindTheory, Status: events.StatusCompleted,
					Score: intPtr(80), Attempts: 1, CompletedAt: timePtr(minute(1)),
				})
				if len(snapshot.Labs) != 0 || len(snapshot.Missions) != 0 {
					t.Errorf("a lesson must not create labs or missions: %s", canonical(t, snapshot))
				}
			},
		},
		{
			name: "lesson.completed keeps the greatest score and the earliest completion",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					lessonCompleted(t, unitA, events.KindVisualization, intPtr(70), minute(10)),
					lessonCompleted(t, unitA, events.KindVisualization, intPtr(90), minute(5)),
					lessonCompleted(t, unitA, events.KindVisualization, intPtr(40), minute(20)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindVisualization, Status: events.StatusCompleted,
					Score: intPtr(90), Attempts: 1, CompletedAt: timePtr(minute(5)),
				})
			},
		},
		{
			name: "a lesson without a score does not erase a score",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					lessonCompleted(t, unitA, events.KindTheory, intPtr(60), minute(1)),
					lessonCompleted(t, unitA, events.KindTheory, nil, minute(2)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindTheory, Status: events.StatusCompleted,
					Score: intPtr(60), Attempts: 1, CompletedAt: timePtr(minute(1)),
				})
			},
		},
		{
			name: "lab.configured stores the configuration and opens the unit",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{labConfigured(t, unitA, configA, minute(3))}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{Kind: events.KindLab, Status: events.StatusInProgress})
				lab := findLab(t, snapshot, unitA)
				if canonical(t, lab.Configuration) != canonical(t, configA) {
					t.Errorf("configuration = %s", lab.Configuration)
				}
				if !lab.UpdatedAt.Equal(minute(3)) {
					t.Errorf("lab updatedAt = %s, want the event's occurredAt", lab.UpdatedAt)
				}
			},
		},
		{
			name: "lab.configured: the latest occurredAt wins, older ones are ignored",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					labConfigured(t, unitA, configA, minute(1)),
					labConfigured(t, unitA, configB, minute(3)),
					labConfigured(t, unitA, configC, minute(2)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				lab := findLab(t, snapshot, unitA)
				if canonical(t, lab.Configuration) != canonical(t, configB) {
					t.Errorf("configuration = %s, want the one from minute 3", lab.Configuration)
				}
				if !lab.UpdatedAt.Equal(minute(3)) {
					t.Errorf("lab updatedAt = %s", lab.UpdatedAt)
				}
				if len(snapshot.Labs) != 1 {
					t.Errorf("labs = %d, want one row per unit", len(snapshot.Labs))
				}
			},
		},
		{
			name: "lab.configured does not downgrade a completed lab",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					labCompleted(t, unitA, 2, minute(5)),
					labConfigured(t, unitA, configA, minute(9)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindLab, Status: events.StatusCompleted, Attempts: 2, CompletedAt: timePtr(minute(5)),
				})
				findLab(t, snapshot, unitA)
			},
		},
		{
			name: "lab.completed keeps the greatest attempts and the earliest completion",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					labCompleted(t, unitA, 3, minute(8)),
					labCompleted(t, unitA, 2, minute(4)),
					labCompleted(t, unitA, 1, minute(6)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindLab, Status: events.StatusCompleted, Attempts: 3, CompletedAt: timePtr(minute(4)),
				})
			},
		},
		{
			name: "challenge.completed: hintsUsed follows the best score, attempts are the greatest",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					challengeCompleted(t, unitA, 70, 0, 4, minute(1)),
					challengeCompleted(t, unitA, 90, 3, 1, minute(2)),
					challengeCompleted(t, unitA, 80, 1, 2, minute(3)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindChallenge, Status: events.StatusCompleted,
					Score: intPtr(90), HintsUsed: intPtr(3), Attempts: 4, CompletedAt: timePtr(minute(1)),
				})
			},
		},
		{
			name: "challenge.completed: equal best scores keep the fewest hints",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					challengeCompleted(t, unitA, 90, 3, 1, minute(1)),
					challengeCompleted(t, unitA, 90, 1, 1, minute(2)),
					challengeCompleted(t, unitA, 90, 2, 1, minute(3)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindChallenge, Status: events.StatusCompleted,
					Score: intPtr(90), HintsUsed: intPtr(1), Attempts: 1, CompletedAt: timePtr(minute(1)),
				})
			},
		},
		{
			name: "scenario.failed opens the unit with the payload kind",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					scenarioFailed(t, unitA, events.KindChallenge, minute(1)),
					scenarioFailed(t, unitA, events.KindChallenge, minute(2)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{Kind: events.KindChallenge, Status: events.StatusInProgress})
			},
		},
		{
			name: "scenario.failed never downgrades a completed unit",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					challengeCompleted(t, unitA, 85, 1, 2, minute(4)),
					scenarioFailed(t, unitA, events.KindChallenge, minute(9)),
					scenarioFailed(t, unitA, events.KindChallenge, minute(1)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindChallenge, Status: events.StatusCompleted,
					Score: intPtr(85), HintsUsed: intPtr(1), Attempts: 2, CompletedAt: timePtr(minute(4)),
				})
			},
		},
		{
			name: "events that disagree about a unit's kind settle on the highest kind",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					lessonCompleted(t, unitA, events.KindTheory, intPtr(95), minute(1)),
					challengeCompleted(t, unitA, 60, 2, 1, minute(2)),
					scenarioFailed(t, unitA, events.KindLab, minute(3)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				// The lesson holds the best score and carries no hint count.
				checkUnit(t, snapshot, unitA, wantUnit{
					Kind: events.KindChallenge, Status: events.StatusCompleted,
					Score: intPtr(95), Attempts: 1, CompletedAt: timePtr(minute(1)),
				})
			},
		},
		{
			name: "mission.started creates an active mission with the earliest start",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					missionStarted(t, missionX, minute(6)),
					missionStarted(t, missionX, minute(2)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				mission := findMission(t, snapshot, missionX)
				if mission.Status != MissionActive || !mission.StartedAt.Equal(minute(2)) || mission.CompletedAt != nil {
					t.Errorf("mission = %s", canonical(t, mission))
				}
				if len(snapshot.Units) != 0 {
					t.Errorf("a mission must not create units: %s", canonical(t, snapshot))
				}
			},
		},
		{
			name: "mission.completed without a start uses its own time as the start",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{missionCompleted(t, missionX, minute(7))}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				mission := findMission(t, snapshot, missionX)
				if mission.Status != MissionCompleted || !mission.StartedAt.Equal(minute(7)) ||
					mission.CompletedAt == nil || !mission.CompletedAt.Equal(minute(7)) {
					t.Errorf("mission = %s", canonical(t, mission))
				}
			},
		},
		{
			name: "a completed mission stays completed and keeps the earliest times",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					missionStarted(t, missionX, minute(1)),
					missionCompleted(t, missionX, minute(5)),
					missionStarted(t, missionX, minute(9)),
					missionCompleted(t, missionX, minute(8)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				mission := findMission(t, snapshot, missionX)
				if mission.Status != MissionCompleted || !mission.StartedAt.Equal(minute(1)) ||
					mission.CompletedAt == nil || !mission.CompletedAt.Equal(minute(5)) {
					t.Errorf("mission = %s", canonical(t, mission))
				}
			},
		},
		{
			name: "a start reported after the completion cannot move the start past it",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					missionCompleted(t, missionX, minute(3)),
					missionStarted(t, missionX, minute(6)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				mission := findMission(t, snapshot, missionX)
				if mission.Status != MissionCompleted || !mission.StartedAt.Equal(minute(3)) ||
					mission.CompletedAt == nil || !mission.CompletedAt.Equal(minute(3)) {
					t.Errorf("mission = %s", canonical(t, mission))
				}
			},
		},
		{
			name: "units, labs and missions are kept apart by id",
			build: func(t testing.TB) []events.Learning {
				return []events.Learning{
					lessonCompleted(t, unitA, events.KindTheory, intPtr(100), minute(1)),
					labConfigured(t, unitB, configA, minute(2)),
					challengeCompleted(t, unitC, 50, 0, 1, minute(3)),
					missionStarted(t, missionX, minute(4)),
					missionCompleted(t, missionY, minute(5)),
				}
			},
			check: func(t testing.TB, snapshot Snapshot) {
				if len(snapshot.Units) != 3 || len(snapshot.Labs) != 1 || len(snapshot.Missions) != 2 {
					t.Fatalf("snapshot = %s", canonical(t, snapshot))
				}
				ids := []string{snapshot.Units[0].UnitID, snapshot.Units[1].UnitID, snapshot.Units[2].UnitID}
				if !slices.IsSorted(ids) {
					t.Errorf("units are not ordered by id: %v", ids)
				}
				if snapshot.Missions[0].MissionID != missionX || snapshot.Missions[1].MissionID != missionY {
					t.Errorf("missions are not ordered by id: %s", canonical(t, snapshot.Missions))
				}
				checkUnit(t, snapshot, unitC, wantUnit{
					Kind: events.KindChallenge, Status: events.StatusCompleted,
					Score: intPtr(50), HintsUsed: intPtr(0), Attempts: 1, CompletedAt: timePtr(minute(3)),
				})
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			orders := map[string]func([]events.Learning){
				"as listed": func([]events.Learning) {},
				"reversed":  slices.Reverse[[]events.Learning],
			}
			for label, reorder := range orders {
				profileID := sut.newProfile(t)
				batch := tc.build(t)
				reorder(batch)
				// One event per batch, so each one meets the stored row.
				for _, event := range batch {
					apply(t, sut.store, profileID, serverNow, event)
				}
				tc.check(t, snapshotOf(t, sut.store, profileID))
				if t.Failed() {
					t.Fatalf("failed with the events applied one at a time, %s", label)
				}
			}

			// The same events in a single batch must give the same rows.
			profileID := sut.newProfile(t)
			applied := apply(t, sut.store, profileID, serverNow, tc.build(t)...)
			tc.check(t, applied.Snapshot)
			if t.Failed() {
				t.Fatalf("failed with the events applied in one batch")
			}
		})
	}
}

// testChangedUnits checks that Apply reports exactly the units whose stored
// row changed, and that updatedAt moves only then.
func testChangedUnits(t *testing.T, sut storeUnderTest) {
	profileID := sut.newProfile(t)
	first := serverNow
	second := serverNow.Add(time.Hour)
	third := serverNow.Add(2 * time.Hour)

	changedIDs := func(applied Applied) []string {
		ids := []string{}
		for _, unit := range applied.ChangedUnits {
			ids = append(ids, unit.UnitID)
		}
		return ids
	}

	// A new unit is a change.
	applied := apply(t, sut.store, profileID, first, lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(5)))
	if got := changedIDs(applied); !slices.Equal(got, []string{unitA}) {
		t.Fatalf("changed = %v, want [%s]", got, unitA)
	}
	if !applied.ChangedUnits[0].UpdatedAt.Equal(first) {
		t.Errorf("updatedAt = %s, want the server time of the batch", applied.ChangedUnits[0].UpdatedAt)
	}

	// A new event that teaches nothing new is not a change.
	applied = apply(t, sut.store, profileID, second, lessonCompleted(t, unitA, events.KindTheory, intPtr(50), minute(9)))
	if len(applied.Inserted) != 1 {
		t.Fatalf("inserted = %d, want the event stored", len(applied.Inserted))
	}
	if got := changedIDs(applied); len(got) != 0 {
		t.Errorf("changed = %v, want none: the row is the same", got)
	}
	if unit := findUnit(t, applied.Snapshot, unitA); !unit.UpdatedAt.Equal(first) {
		t.Errorf("updatedAt = %s moved although nothing changed", unit.UpdatedAt)
	}

	// An improvement is a change and moves updatedAt.
	applied = apply(t, sut.store, profileID, third, lessonCompleted(t, unitA, events.KindTheory, intPtr(95), minute(12)))
	if got := changedIDs(applied); !slices.Equal(got, []string{unitA}) {
		t.Fatalf("changed = %v, want [%s]", got, unitA)
	}
	if unit := applied.ChangedUnits[0]; !unit.UpdatedAt.Equal(third) || *unit.Score != 95 {
		t.Errorf("changed unit = %s", canonical(t, unit))
	}

	// Several events for one unit in a batch report it once, in its final
	// state; units are listed in the order they first changed.
	applied = apply(t, sut.store, profileID, third,
		scenarioFailed(t, unitC, events.KindChallenge, minute(1)),
		challengeCompleted(t, unitB, 40, 2, 1, minute(2)),
		challengeCompleted(t, unitC, 70, 1, 3, minute(3)),
		challengeCompleted(t, unitB, 90, 0, 2, minute(4)),
		missionStarted(t, missionX, minute(5)),
	)
	if got := changedIDs(applied); !slices.Equal(got, []string{unitC, unitB}) {
		t.Fatalf("changed = %v, want [%s %s]", got, unitC, unitB)
	}
	if unit := applied.ChangedUnits[0]; unit.Status != events.StatusCompleted || *unit.Score != 70 {
		t.Errorf("unit C = %s, want its final state", canonical(t, unit))
	}
	if unit := applied.ChangedUnits[1]; *unit.Score != 90 || *unit.HintsUsed != 0 || unit.Attempts != 2 {
		t.Errorf("unit B = %s, want its final state", canonical(t, unit))
	}

	// Reconfiguring a lab changes the stored configuration, not the unit.
	apply(t, sut.store, profileID, third, labConfigured(t, unitA, map[string]any{"v": 1}, minute(20)))
	applied = apply(t, sut.store, profileID, third, labConfigured(t, unitA, map[string]any{"v": 2}, minute(21)))
	if got := changedIDs(applied); len(got) != 0 {
		t.Errorf("changed = %v, want none for a configuration-only change", got)
	}
	if lab := findLab(t, applied.Snapshot, unitA); canonical(t, lab.Configuration) != `{"v":2}` {
		t.Errorf("configuration = %s", lab.Configuration)
	}
}

// testIdempotency checks that known events are no-ops.
func testIdempotency(t *testing.T, sut storeUnderTest) {
	profileID := sut.newProfile(t)
	batch := []events.Learning{
		lessonCompleted(t, unitA, events.KindTheory, intPtr(100), minute(1)),
		labConfigured(t, unitB, map[string]any{"firewall": "allow"}, minute(2)),
		labCompleted(t, unitB, 2, minute(3)),
		challengeCompleted(t, unitC, 85, 1, 1, minute(4)),
		missionStarted(t, missionX, minute(5)),
		missionCompleted(t, missionX, minute(6)),
	}

	first := apply(t, sut.store, profileID, serverNow, batch...)
	if len(first.Inserted) != len(batch) {
		t.Fatalf("inserted = %d, want %d", len(first.Inserted), len(batch))
	}
	for i, event := range first.Inserted {
		if event.ID != batch[i].ID {
			t.Fatalf("inserted events are not in batch order")
		}
	}

	// The same batch again, later: nothing is inserted, nothing changes.
	again := apply(t, sut.store, profileID, serverNow.Add(time.Hour), batch...)
	if len(again.Inserted) != 0 || len(again.ChangedUnits) != 0 {
		t.Errorf("re-post inserted %d and changed %d, want 0 and 0", len(again.Inserted), len(again.ChangedUnits))
	}
	if canonical(t, again.Snapshot) != canonical(t, first.Snapshot) {
		t.Errorf("re-post changed the snapshot:\n  %s\n  %s", canonical(t, first.Snapshot), canonical(t, again.Snapshot))
	}

	// A batch that mixes known and new events only applies the new ones.
	fresh := lessonCompleted(t, unitC, events.KindVisualization, nil, minute(7))
	mixed := apply(t, sut.store, profileID, serverNow.Add(2*time.Hour), batch[0], fresh, batch[3])
	if len(mixed.Inserted) != 1 || mixed.Inserted[0].ID != fresh.ID {
		t.Errorf("mixed batch inserted %d events, want only the new one", len(mixed.Inserted))
	}

	// A known id with different content is still a duplicate: first write wins.
	forged := lessonCompleted(t, unitA, events.KindTheory, intPtr(1), minute(0))
	forged.ID = batch[0].ID
	replay := apply(t, sut.store, profileID, serverNow.Add(3*time.Hour), forged)
	if len(replay.Inserted) != 0 {
		t.Errorf("an event with a known id was stored again")
	}
	if unit := findUnit(t, replay.Snapshot, unitA); !unit.CompletedAt.Equal(minute(1)) {
		t.Errorf("a duplicate id changed the unit: %s", canonical(t, unit))
	}

	// Event ids are unique across profiles: an id another profile already
	// used is a duplicate and changes nothing.
	other := sut.newProfile(t)
	crossed := apply(t, sut.store, other, serverNow, batch...)
	if len(crossed.Inserted) != 0 {
		t.Errorf("ids already stored by another profile were inserted again")
	}
	if len(crossed.Snapshot.Units)+len(crossed.Snapshot.Labs)+len(crossed.Snapshot.Missions) != 0 {
		t.Errorf("the other profile's snapshot = %s, want it empty", canonical(t, crossed.Snapshot))
	}
}

// logicalEvent is an event without an id, so a stream can be replayed to many
// profiles with fresh ids each time.
type logicalEvent struct {
	eventType events.Type
	at        time.Time
	payload   map[string]any
}

// randomStream generates n plausible-but-adversarial events over a handful of
// units and missions: timestamps collide often, and events sometimes disagree
// about the kind of a unit. With distinctLabTimes every lab.configured gets
// its own timestamp.
func randomStream(rng *rand.Rand, n int, distinctLabTimes bool) []logicalEvent {
	units := []string{unitA, unitB, unitC, "ai-lab.rag-tower.delta"}
	missions := []string{missionX, missionY}
	kinds := []events.UnitKind{events.KindTheory, events.KindVisualization}
	failKinds := []events.UnitKind{events.KindLab, events.KindChallenge}
	pick := func(options []string) string { return options[rng.IntN(len(options))] }

	stream := make([]logicalEvent, 0, n)
	for i := range n {
		at := minute(rng.IntN(12))
		unitID := pick(units)
		var event logicalEvent
		switch rng.IntN(7) {
		case 0:
			extra := map[string]any{"kind": kinds[rng.IntN(len(kinds))]}
			if rng.IntN(3) > 0 {
				extra["score"] = rng.IntN(5) * 25
			}
			event = logicalEvent{events.TypeLessonCompleted, at, unitPayload(unitID, extra)}
		case 1:
			if distinctLabTimes {
				at = base.Add(time.Duration(i) * time.Millisecond)
			}
			configuration := map[string]any{
				"mode":   pick([]string{"allow", "drop", "reject"}),
				"level":  rng.IntN(4),
				"ratio":  float64(rng.IntN(8)) / 4,
				"nested": map[string]any{"on": rng.IntN(2) == 0, "tags": []any{"x", rng.IntN(3)}},
				"note":   pick([]string{"mặc định", "<tcp & udp>", ""}),
			}
			event = logicalEvent{events.TypeLabConfigured, at, unitPayload(unitID, map[string]any{"configuration": configuration})}
		case 2:
			event = logicalEvent{events.TypeLabCompleted, at, unitPayload(unitID, map[string]any{"attempts": rng.IntN(6)})}
		case 3:
			event = logicalEvent{events.TypeChallengeCompleted, at, unitPayload(unitID, map[string]any{
				"score": rng.IntN(5) * 25, "hintsUsed": rng.IntN(4), "attempts": 1 + rng.IntN(5),
			})}
		case 4:
			event = logicalEvent{events.TypeScenarioFailed, at, unitPayload(unitID, map[string]any{
				"kind": failKinds[rng.IntN(len(failKinds))], "reason": "timeout",
			})}
		case 5:
			event = logicalEvent{events.TypeMissionStarted, at, map[string]any{"missionId": pick(missions)}}
		default:
			event = logicalEvent{events.TypeMissionCompleted, at, map[string]any{"missionId": pick(missions)}}
		}
		stream = append(stream, event)
	}
	return stream
}

// mint gives every logical event a fresh id.
func mint(t testing.TB, stream []logicalEvent) []events.Learning {
	t.Helper()
	minted := make([]events.Learning, len(stream))
	for i, event := range stream {
		minted[i] = newEvent(t, event.eventType, event.at, event.payload)
	}
	return minted
}

// deliveries turns a set of events into what a flaky multi-device client
// would send: a shuffled order, some events delivered more than once, cut into
// batches of random size.
func deliveries(rng *rand.Rand, minted []events.Learning) [][]events.Learning {
	sequence := slices.Clone(minted)
	rng.Shuffle(len(sequence), func(i, j int) { sequence[i], sequence[j] = sequence[j], sequence[i] })
	for range len(minted) / 4 {
		position := rng.IntN(len(sequence) + 1)
		sequence = slices.Insert(sequence, position, minted[rng.IntN(len(minted))])
	}

	var batches [][]events.Learning
	for len(sequence) > 0 {
		size := min(1+rng.IntN(12), len(sequence))
		batches = append(batches, sequence[:size])
		sequence = sequence[size:]
	}
	return batches
}

// testConvergence replays one stream of events to several profiles, each in a
// different order with different batching and re-deliveries. Every profile
// must end with the same snapshot.
func testConvergence(t *testing.T, sut storeUnderTest, seed uint64) {
	const (
		streamLength = 80
		replays      = 6
	)
	rng := rand.New(rand.NewPCG(seed, seed^0x9e3779b97f4a7c15))
	stream := randomStream(rng, streamLength, false)

	var reference string
	for replay := range replays {
		profileID := sut.newProfile(t)
		minted := mint(t, stream)
		inserted := 0
		for _, batch := range deliveries(rng, minted) {
			inserted += len(apply(t, sut.store, profileID, serverNow, batch...).Inserted)
		}
		if inserted != streamLength {
			t.Fatalf("seed %d replay %d: %d events were inserted, want each of the %d exactly once",
				seed, replay, inserted, streamLength)
		}

		got := canonical(t, snapshotOf(t, sut.store, profileID))
		if replay == 0 {
			reference = got
			continue
		}
		if got != reference {
			t.Fatalf("seed %d: replay %d did not converge.\nfirst replay:\n  %s\nthis replay:\n  %s",
				seed, replay, reference, got)
		}
	}

	// The stream is not trivial: it touches every projection.
	var snapshot Snapshot
	if err := json.Unmarshal([]byte(reference), &snapshot); err != nil {
		t.Fatalf("decode reference snapshot: %v", err)
	}
	if len(snapshot.Units) < 3 || len(snapshot.Labs) < 2 || len(snapshot.Missions) < 2 {
		t.Fatalf("seed %d produced a thin snapshot, pick another: %s", seed, reference)
	}
}

// testReset checks that Reset removes a profile's projections and events and
// nothing else.
func testReset(t *testing.T, sut storeUnderTest) {
	ctx := context.Background()
	profileID := sut.newProfile(t)
	bystander := sut.newProfile(t)

	build := func() []events.Learning {
		return []events.Learning{
			lessonCompleted(t, unitA, events.KindTheory, intPtr(100), minute(1)),
			labConfigured(t, unitB, map[string]any{"firewall": "allow"}, minute(2)),
			labCompleted(t, unitB, 2, minute(3)),
			missionStarted(t, missionX, minute(4)),
		}
	}
	batch := build()
	apply(t, sut.store, profileID, serverNow, batch...)
	bystanderBefore := apply(t, sut.store, bystander, serverNow, build()...).Snapshot

	if err := sut.store.Reset(ctx, profileID); err != nil {
		t.Fatalf("Reset: %v", err)
	}

	snapshot := snapshotOf(t, sut.store, profileID)
	if snapshot.Units == nil || snapshot.Labs == nil || snapshot.Missions == nil {
		t.Errorf("an empty snapshot must hold empty lists, not nil: %#v", snapshot)
	}
	if len(snapshot.Units)+len(snapshot.Labs)+len(snapshot.Missions) != 0 {
		t.Errorf("snapshot after reset = %s", canonical(t, snapshot))
	}
	if !snapshot.UpdatedAt.Equal(profileCreatedAt) {
		t.Errorf("updatedAt after reset = %s, want the profile creation time", snapshot.UpdatedAt)
	}
	page, err := sut.store.History(ctx, profileID, nil, MaxHistoryLimit)
	if err != nil {
		t.Fatalf("History: %v", err)
	}
	if len(page.Events) != 0 || page.NextBefore != nil {
		t.Errorf("history after reset holds %d events", len(page.Events))
	}

	if got := snapshotOf(t, sut.store, bystander); canonical(t, got) != canonical(t, bystanderBefore) {
		t.Errorf("reset touched another profile: %s", canonical(t, got))
	}

	// Reset is idempotent.
	if err := sut.store.Reset(ctx, profileID); err != nil {
		t.Fatalf("second Reset: %v", err)
	}

	// Reset also forgets the event ids, so a client that replays its log
	// rebuilds the progress.
	replayed := apply(t, sut.store, profileID, serverNow, batch...)
	if len(replayed.Inserted) != len(batch) {
		t.Errorf("after a reset %d of %d replayed events were accepted", len(replayed.Inserted), len(batch))
	}
}

// testHistory checks ordering, the "before" filter and paging, including
// pages that end inside a group of events with the same timestamp.
func testHistory(t *testing.T, sut storeUnderTest) {
	ctx := context.Background()
	profileID := sut.newProfile(t)
	other := sut.newProfile(t)

	// 3 events at minute 9, 1 at minute 8, 4 at minute 7, 2 at minute 6.
	counts := []struct{ minute, count int }{{9, 3}, {8, 1}, {7, 4}, {6, 2}}
	var batch []events.Learning
	for _, group := range counts {
		for i := range group.count {
			batch = append(batch, lessonCompleted(t, fmt.Sprintf("networking.history.unit-%d-%d", group.minute, i),
				events.KindTheory, intPtr(group.minute), minute(group.minute)))
		}
	}
	rand.New(rand.NewPCG(7, 7)).Shuffle(len(batch), func(i, j int) { batch[i], batch[j] = batch[j], batch[i] })
	apply(t, sut.store, profileID, serverNow, batch...)
	apply(t, sut.store, other, serverNow, lessonCompleted(t, unitA, events.KindTheory, nil, minute(9)))

	history := func(before *time.Time, limit int) HistoryPage {
		t.Helper()
		page, err := sut.store.History(ctx, profileID, before, limit)
		if err != nil {
			t.Fatalf("History: %v", err)
		}
		return page
	}
	minutesOf := func(page HistoryPage) []int {
		out := []int{}
		for _, event := range page.Events {
			out = append(out, int(event.OccurredAt.Sub(base)/time.Minute))
		}
		return out
	}

	// Everything at once: newest first, ties ordered by id descending, and
	// the stored envelope is returned as it was sent.
	all := history(nil, MaxHistoryLimit)
	if got := minutesOf(all); !slices.Equal(got, []int{9, 9, 9, 8, 7, 7, 7, 7, 6, 6}) {
		t.Fatalf("history order = %v", got)
	}
	if all.NextBefore != nil {
		t.Errorf("nextBefore = %s on the last page", all.NextBefore)
	}
	for i := 1; i < len(all.Events); i++ {
		previous, current := all.Events[i-1], all.Events[i]
		if previous.OccurredAt.Equal(current.OccurredAt.Time) && strings.Compare(previous.ID.String(), current.ID.String()) <= 0 {
			t.Errorf("events with equal timestamps are not ordered by id descending")
		}
	}
	sent := map[uuid.UUID]events.Envelope{}
	for _, event := range batch {
		sent[event.ID] = event.Envelope
	}
	for _, event := range all.Events {
		if canonical(t, event) != canonical(t, sent[event.ID]) {
			t.Errorf("stored event differs from what was sent:\n  %s\n  %s", canonical(t, event), canonical(t, sent[event.ID]))
		}
	}

	// A page that ends exactly at a timestamp boundary.
	page := history(nil, 4)
	if got := minutesOf(page); !slices.Equal(got, []int{9, 9, 9, 8}) {
		t.Errorf("limit 4 = %v", got)
	}
	if page.NextBefore == nil || !page.NextBefore.Equal(minute(8)) {
		t.Fatalf("nextBefore = %v, want minute 8", page.NextBefore)
	}

	// A page whose limit falls inside the minute-7 group is extended to the
	// end of that group, so the next page (strictly before minute 7) skips
	// nothing.
	page = history(&page.NextBefore.Time, 2)
	if got := minutesOf(page); !slices.Equal(got, []int{7, 7, 7, 7}) {
		t.Errorf("limit 2 inside a group of 4 = %v, want the whole group", got)
	}
	if page.NextBefore == nil || !page.NextBefore.Equal(minute(7)) {
		t.Fatalf("nextBefore = %v, want minute 7", page.NextBefore)
	}

	// The last page: the group fills the page and nothing older exists.
	page = history(&page.NextBefore.Time, 1)
	if got := minutesOf(page); !slices.Equal(got, []int{6, 6}) {
		t.Errorf("last page = %v", got)
	}
	if page.NextBefore != nil {
		t.Errorf("nextBefore = %s, want none after the oldest events", page.NextBefore)
	}

	// Walking the pages with any limit visits every event exactly once.
	for _, limit := range []int{1, 2, 3, 5, 9, 10, 11} {
		seen := map[uuid.UUID]int{}
		var before *time.Time
		for pages := 0; ; pages++ {
			if pages > len(batch) {
				t.Fatalf("limit %d: paging does not terminate", limit)
			}
			page := history(before, limit)
			for _, event := range page.Events {
				seen[event.ID]++
			}
			if page.NextBefore == nil {
				break
			}
			if len(page.Events) < limit {
				t.Errorf("limit %d: a page with nextBefore holds only %d events", limit, len(page.Events))
			}
			before = &page.NextBefore.Time
		}
		if len(seen) != len(batch) {
			t.Errorf("limit %d: paging visited %d of %d events", limit, len(seen), len(batch))
		}
		for id, count := range seen {
			if count != 1 {
				t.Errorf("limit %d: event %s was returned %d times", limit, id, count)
			}
		}
	}

	// "before" is exclusive.
	if got := minutesOf(history(timePtr(minute(7)), MaxHistoryLimit)); !slices.Equal(got, []int{6, 6}) {
		t.Errorf("before minute 7 = %v", got)
	}
	if got := history(timePtr(minute(6)), MaxHistoryLimit); len(got.Events) != 0 || got.NextBefore != nil {
		t.Errorf("before the oldest event = %v", minutesOf(got))
	}
}

// testUnknownProfile checks that every method reports a missing profile.
func testUnknownProfile(t *testing.T, sut storeUnderTest) {
	ctx := context.Background()
	missing := uuid.New()
	event := lessonCompleted(t, unitA, events.KindTheory, nil, minute(1))

	if _, err := sut.store.Apply(ctx, missing, []events.Learning{event}, serverNow); !errors.Is(err, ErrProfileNotFound) {
		t.Errorf("Apply: error = %v, want ErrProfileNotFound", err)
	}
	if _, err := sut.store.Snapshot(ctx, missing); !errors.Is(err, ErrProfileNotFound) {
		t.Errorf("Snapshot: error = %v, want ErrProfileNotFound", err)
	}
	if err := sut.store.Reset(ctx, missing); !errors.Is(err, ErrProfileNotFound) {
		t.Errorf("Reset: error = %v, want ErrProfileNotFound", err)
	}

	// The rejected event must not have been stored under any profile.
	profileID := sut.newProfile(t)
	if applied := apply(t, sut.store, profileID, serverNow, event); len(applied.Inserted) != 1 {
		t.Errorf("an event rejected for a missing profile was stored anyway")
	}
}
