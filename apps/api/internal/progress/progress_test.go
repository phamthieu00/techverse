package progress

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
)

// modelUnderTest runs the store suites against the in-memory reference model.
func modelUnderTest() (storeUnderTest, *memoryStore) {
	model := newMemoryStore()
	return storeUnderTest{
		store:      model,
		newProfile: func(*testing.T) uuid.UUID { return model.addProfile(profileCreatedAt) },
	}, model
}

func TestModelProjectionRules(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testProjectionRules(t, sut)
}

func TestModelChangedUnits(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testChangedUnits(t, sut)
}

func TestModelIdempotency(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testIdempotency(t, sut)
}

func TestModelConvergesUnderShuffledReplay(t *testing.T) {
	t.Parallel()
	for seed := uint64(1); seed <= 25; seed++ {
		t.Run(fmt.Sprintf("seed %d", seed), func(t *testing.T) {
			t.Parallel()
			sut, _ := modelUnderTest()
			testConvergence(t, sut, seed)
		})
	}
}

func TestModelReset(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testReset(t, sut)
}

func TestModelHistory(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testHistory(t, sut)
}

func TestModelUnknownProfile(t *testing.T) {
	t.Parallel()
	sut, _ := modelUnderTest()
	testUnknownProfile(t, sut)
}

func TestDeltasFor(t *testing.T) {
	t.Parallel()

	at := minute(3)
	configuration := map[string]any{"firewall": "allow"}

	tests := []struct {
		name  string
		event events.Learning
		want  deltas
	}{
		{
			"lesson.completed with a score",
			lessonCompleted(t, unitA, events.KindVisualization, intPtr(80), at),
			deltas{unit: &unitDelta{
				UnitID: unitA, DomainID: "networking", Kind: events.KindVisualization,
				Status: events.StatusCompleted, Score: intPtr(80), Attempts: 1, CompletedAt: &at,
			}},
		},
		{
			"lesson.completed without a score",
			lessonCompleted(t, unitA, events.KindTheory, nil, at),
			deltas{unit: &unitDelta{
				UnitID: unitA, DomainID: "networking", Kind: events.KindTheory,
				Status: events.StatusCompleted, Attempts: 1, CompletedAt: &at,
			}},
		},
		{
			"lab.configured",
			labConfigured(t, unitC, configuration, at),
			deltas{
				unit: &unitDelta{UnitID: unitC, DomainID: "linux", Kind: events.KindLab, Status: events.StatusInProgress},
				lab:  &labDelta{UnitID: unitC, Configuration: json.RawMessage(`{"firewall":"allow"}`), ConfiguredAt: at},
			},
		},
		{
			"lab.completed",
			labCompleted(t, unitC, 4, at),
			deltas{unit: &unitDelta{
				UnitID: unitC, DomainID: "linux", Kind: events.KindLab,
				Status: events.StatusCompleted, Attempts: 4, CompletedAt: &at,
			}},
		},
		{
			"challenge.completed",
			challengeCompleted(t, unitA, 85, 2, 3, at),
			deltas{unit: &unitDelta{
				UnitID: unitA, DomainID: "networking", Kind: events.KindChallenge,
				Status: events.StatusCompleted, Score: intPtr(85), HintsUsed: intPtr(2), Attempts: 3, CompletedAt: &at,
			}},
		},
		{
			"challenge.completed with zero hints still records them",
			challengeCompleted(t, unitA, 100, 0, 1, at),
			deltas{unit: &unitDelta{
				UnitID: unitA, DomainID: "networking", Kind: events.KindChallenge,
				Status: events.StatusCompleted, Score: intPtr(100), HintsUsed: intPtr(0), Attempts: 1, CompletedAt: &at,
			}},
		},
		{
			"scenario.failed",
			scenarioFailed(t, unitA, events.KindChallenge, at),
			deltas{unit: &unitDelta{UnitID: unitA, DomainID: "networking", Kind: events.KindChallenge, Status: events.StatusInProgress}},
		},
		{
			"mission.started",
			missionStarted(t, missionX, at),
			deltas{mission: &missionDelta{MissionID: missionX, Status: MissionActive, StartedAt: at}},
		},
		{
			"mission.completed",
			missionCompleted(t, missionX, at),
			deltas{mission: &missionDelta{MissionID: missionX, Status: MissionCompleted, StartedAt: at, CompletedAt: &at}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got := deltasFor(tt.event)
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("deltasFor =\n  unit %+v\n  lab %+v\n  mission %+v\nwant\n  unit %+v\n  lab %+v\n  mission %+v",
					got.unit, got.lab, got.mission, tt.want.unit, tt.want.lab, tt.want.mission)
			}
		})
	}
}

func TestDeltasForCoversEveryLearningType(t *testing.T) {
	t.Parallel()

	samples := map[events.Type]events.Learning{
		events.TypeLessonCompleted:    lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)),
		events.TypeLabConfigured:      labConfigured(t, unitA, map[string]any{}, minute(1)),
		events.TypeLabCompleted:       labCompleted(t, unitA, 1, minute(1)),
		events.TypeChallengeCompleted: challengeCompleted(t, unitA, 1, 1, 1, minute(1)),
		events.TypeScenarioFailed:     scenarioFailed(t, unitA, events.KindLab, minute(1)),
		events.TypeMissionStarted:     missionStarted(t, missionX, minute(1)),
		events.TypeMissionCompleted:   missionCompleted(t, missionX, minute(1)),
	}
	for _, eventType := range events.LearningTypes() {
		sample, ok := samples[eventType]
		if !ok {
			t.Errorf("no sample for %s: add one here and a case in deltasFor", eventType)
			continue
		}
		if got := deltasFor(sample); got.unit == nil && got.lab == nil && got.mission == nil {
			t.Errorf("%s is stored but projects nothing", eventType)
		}
	}
}

// recordingPublisher remembers what was published.
type recordingPublisher struct {
	mu    sync.Mutex
	calls []published
	// onPublish, when set, runs inside Publish.
	onPublish func()
}

type published struct {
	profileID uuid.UUID
	envelopes []events.Envelope
}

func (p *recordingPublisher) Publish(profileID uuid.UUID, envelopes []events.Envelope) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.onPublish != nil {
		p.onPublish()
	}
	p.calls = append(p.calls, published{profileID: profileID, envelopes: envelopes})
}

func (p *recordingPublisher) all() []published {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]published(nil), p.calls...)
}

// rawBatch encodes events the way a client would send them.
func rawBatch(t testing.TB, batch ...events.Learning) []json.RawMessage {
	t.Helper()
	raws := make([]json.RawMessage, len(batch))
	for i, event := range batch {
		raw, err := json.Marshal(event.Envelope)
		if err != nil {
			t.Fatalf("encode event: %v", err)
		}
		raws[i] = raw
	}
	return raws
}

type serviceFixture struct {
	service   *Service
	store     *memoryStore
	publisher *recordingPublisher
	profileID uuid.UUID
}

func newServiceFixture(t *testing.T) *serviceFixture {
	t.Helper()
	store := newMemoryStore()
	publisher := &recordingPublisher{}
	return &serviceFixture{
		service:   NewService(store, publisher, func() time.Time { return serverNow }),
		store:     store,
		publisher: publisher,
		profileID: store.addProfile(profileCreatedAt),
	}
}

func TestIngestStoresProjectsAndPublishes(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	lesson := lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1))
	started := missionStarted(t, missionX, minute(2))
	challenge := challengeCompleted(t, unitB, 90, 1, 2, minute(3))
	configured := labConfigured(t, unitC, map[string]any{"firewall": "allow"}, minute(4))
	completed := missionCompleted(t, missionX, minute(5))

	result, err := f.service.Ingest(context.Background(), f.profileID,
		rawBatch(t, lesson, started, challenge, configured, completed))
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if result.Accepted != 5 || result.Duplicates != 0 {
		t.Errorf("accepted = %d, duplicates = %d; want 5 and 0", result.Accepted, result.Duplicates)
	}
	if len(result.Snapshot.Units) != 3 || len(result.Snapshot.Labs) != 1 || len(result.Snapshot.Missions) != 1 {
		t.Errorf("snapshot = %s", canonical(t, result.Snapshot))
	}

	calls := f.publisher.all()
	if len(calls) != 1 || calls[0].profileID != f.profileID {
		t.Fatalf("publish calls = %+v, want one for the profile", calls)
	}
	envelopes := calls[0].envelopes
	if len(envelopes) != 5 {
		t.Fatalf("published %d envelopes, want 3 progress.updated and 2 mission events", len(envelopes))
	}

	// One derived progress.updated per changed unit, in order of change.
	wantPayloads := []string{
		`{"unitId":"` + unitA + `","domainId":"networking","kind":"theory","status":"completed","score":80}`,
		`{"unitId":"` + unitB + `","domainId":"networking","kind":"challenge","status":"completed","score":90}`,
		`{"unitId":"` + unitC + `","domainId":"linux","kind":"lab","status":"in_progress"}`,
	}
	inputIDs := map[uuid.UUID]bool{lesson.ID: true, started.ID: true, challenge.ID: true, configured.ID: true, completed.ID: true}
	seenIDs := map[uuid.UUID]bool{}
	for i, want := range wantPayloads {
		envelope := envelopes[i]
		if envelope.Type != events.TypeProgressUpdated {
			t.Errorf("envelope %d type = %s, want progress.updated", i, envelope.Type)
		}
		if string(envelope.Payload) != want {
			t.Errorf("envelope %d payload =\n  %s\nwant\n  %s", i, envelope.Payload, want)
		}
		if !envelope.OccurredAt.Equal(serverNow) {
			t.Errorf("envelope %d occurredAt = %s, want the server time", i, envelope.OccurredAt)
		}
		if envelope.ID == uuid.Nil || inputIDs[envelope.ID] || seenIDs[envelope.ID] {
			t.Errorf("envelope %d needs its own fresh id, got %s", i, envelope.ID)
		}
		seenIDs[envelope.ID] = true
	}

	// Then the mission events exactly as the client sent them.
	for i, original := range []events.Learning{started, completed} {
		if got := envelopes[3+i]; canonical(t, got) != canonical(t, original.Envelope) {
			t.Errorf("mission envelope %d =\n  %s\nwant the original\n  %s", i, canonical(t, got), canonical(t, original.Envelope))
		}
	}
}

func TestIngestRepostChangesNothing(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	batch := rawBatch(t,
		lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1)),
		labConfigured(t, unitB, map[string]any{"firewall": "allow"}, minute(2)),
		missionStarted(t, missionX, minute(3)),
	)

	first, err := f.service.Ingest(context.Background(), f.profileID, batch)
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	second, err := f.service.Ingest(context.Background(), f.profileID, batch)
	if err != nil {
		t.Fatalf("second Ingest: %v", err)
	}

	if second.Accepted != 0 || second.Duplicates != 3 {
		t.Errorf("re-post: accepted = %d, duplicates = %d; want 0 and 3", second.Accepted, second.Duplicates)
	}
	if canonical(t, second.Snapshot) != canonical(t, first.Snapshot) {
		t.Errorf("re-post changed the snapshot:\n  %s\n  %s", canonical(t, first.Snapshot), canonical(t, second.Snapshot))
	}
	if calls := f.publisher.all(); len(calls) != 1 {
		t.Errorf("publish was called %d times, want only for the first post", len(calls))
	}
	if got := f.store.eventCount(f.profileID); got != 3 {
		t.Errorf("stored events = %d, want 3", got)
	}
}

func TestIngestCountsRepeatsInsideABatchAsDuplicates(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	lesson := lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1))
	other := lessonCompleted(t, unitB, events.KindTheory, nil, minute(2))

	result, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t, lesson, lesson, other, lesson))
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if result.Accepted != 2 || result.Duplicates != 2 {
		t.Errorf("accepted = %d, duplicates = %d; want 2 and 2", result.Accepted, result.Duplicates)
	}
	if got := f.store.eventCount(f.profileID); got != 2 {
		t.Errorf("stored events = %d, want 2", got)
	}
}

func TestIngestRejectsTheWholeBatchBeforeTouchingTheStore(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	valid := rawBatch(t,
		lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1)),
		lessonCompleted(t, unitB, events.KindTheory, intPtr(80), minute(1)),
	)
	packet := json.RawMessage(`{"id":"0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a99","type":"packet.sent","occurredAt":"2026-01-15T09:30:00.000Z","payload":{"unitId":"networking.tcp-castle.alpha","stepIndex":1,"from":"a","to":"b","summary":"SYN"}}`)

	_, err := f.service.Ingest(context.Background(), f.profileID, []json.RawMessage{valid[0], valid[1], packet})
	var batchErr *events.BatchError
	if !errors.As(err, &batchErr) {
		t.Fatalf("error = %v (%T), want *events.BatchError", err, err)
	}
	if batchErr.Index != 2 || batchErr.Err.Field != "type" {
		t.Errorf("rejected index %d field %q, want index 2 field type", batchErr.Index, batchErr.Err.Field)
	}
	if f.store.applyCalls != 0 || f.store.eventCount(f.profileID) != 0 {
		t.Errorf("the store was touched by a rejected batch")
	}
	if calls := f.publisher.all(); len(calls) != 0 {
		t.Errorf("a rejected batch was published")
	}
}

func TestIngestBatchSizeLimits(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	many := make([]events.Learning, events.MaxBatchSize+1)
	for i := range many {
		many[i] = lessonCompleted(t, fmt.Sprintf("networking.batch.unit-%d", i), events.KindTheory, nil, minute(1))
	}

	for _, size := range []int{0, events.MaxBatchSize + 1} {
		_, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t, many[:size]...))
		var sizeErr *events.BatchSizeError
		if !errors.As(err, &sizeErr) {
			t.Errorf("batch of %d: error = %v, want *events.BatchSizeError", size, err)
		}
	}
	if f.store.applyCalls != 0 {
		t.Errorf("the store was touched by a batch of the wrong size")
	}

	result, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t, many[:events.MaxBatchSize]...))
	if err != nil {
		t.Fatalf("batch of %d: %v", events.MaxBatchSize, err)
	}
	if result.Accepted != events.MaxBatchSize {
		t.Errorf("accepted = %d, want %d", result.Accepted, events.MaxBatchSize)
	}
}

func TestIngestUsesTheServerClockForFutureEvents(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	soon := lessonCompleted(t, unitA, events.KindTheory, nil, serverNow.Add(23*time.Hour))
	tooFar := lessonCompleted(t, unitB, events.KindTheory, nil, serverNow.Add(25*time.Hour))

	if _, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t, soon)); err != nil {
		t.Errorf("an event 23h ahead of the server should be accepted: %v", err)
	}
	_, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t, tooFar))
	var batchErr *events.BatchError
	if !errors.As(err, &batchErr) || batchErr.Err.Field != "occurredAt" {
		t.Errorf("error = %v, want occurredAt rejected", err)
	}
}

func TestIngestPublishesOnlyAfterTheStoreHasCommitted(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	storedAtPublish := -1
	f.publisher.onPublish = func() { storedAtPublish = f.store.eventCount(f.profileID) }

	if _, err := f.service.Ingest(context.Background(), f.profileID,
		rawBatch(t, lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)))); err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if storedAtPublish != 1 {
		t.Errorf("at publish time the store held %d events, want the batch already applied", storedAtPublish)
	}

	// A failing store means nothing is published.
	f.store.failWith = errors.New("connection reset")
	_, err := f.service.Ingest(context.Background(), f.profileID,
		rawBatch(t, lessonCompleted(t, unitB, events.KindTheory, nil, minute(2))))
	if err == nil {
		t.Fatal("Ingest succeeded although the store failed")
	}
	if calls := f.publisher.all(); len(calls) != 1 {
		t.Errorf("publish calls = %d, want none for the failed batch", len(calls))
	}
}

func TestIngestDoesNotPublishWhenNoProjectionChanged(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	ctx := context.Background()
	if _, err := f.service.Ingest(ctx, f.profileID, rawBatch(t,
		lessonCompleted(t, unitA, events.KindTheory, intPtr(90), minute(1)),
		labConfigured(t, unitB, map[string]any{"v": 1}, minute(2)),
	)); err != nil {
		t.Fatalf("Ingest: %v", err)
	}

	// New events, but the unit rows stay as they are: a worse score, and a
	// configuration-only change.
	result, err := f.service.Ingest(ctx, f.profileID, rawBatch(t,
		lessonCompleted(t, unitA, events.KindTheory, intPtr(10), minute(5)),
		labConfigured(t, unitB, map[string]any{"v": 2}, minute(6)),
	))
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if result.Accepted != 2 {
		t.Errorf("accepted = %d, want 2", result.Accepted)
	}
	if calls := f.publisher.all(); len(calls) != 1 {
		t.Errorf("publish calls = %d, want none for the second batch", len(calls))
	}
}

func TestIngestForAMissingProfile(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	_, err := f.service.Ingest(context.Background(), uuid.New(),
		rawBatch(t, lessonCompleted(t, unitA, events.KindTheory, nil, minute(1))))
	if !errors.Is(err, ErrProfileNotFound) {
		t.Errorf("error = %v, want ErrProfileNotFound", err)
	}
	if calls := f.publisher.all(); len(calls) != 0 {
		t.Errorf("published for a missing profile")
	}
}

func TestHistoryLimitBounds(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	for _, limit := range []int{-1, 0, MaxHistoryLimit + 1} {
		if _, err := f.service.History(context.Background(), f.profileID, nil, limit); err == nil {
			t.Errorf("limit %d was accepted", limit)
		}
	}
	page, err := f.service.History(context.Background(), f.profileID, nil, MaxHistoryLimit)
	if err != nil {
		t.Fatalf("History: %v", err)
	}
	if page.Events == nil {
		t.Error("an empty page must hold an empty list, not nil")
	}
}

func TestNewSnapshotNeverHoldsNilLists(t *testing.T) {
	t.Parallel()

	snapshot := NewSnapshot(profileCreatedAt, nil, nil, nil)
	raw, err := json.Marshal(snapshot)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	want := `{"units":[],"labs":[],"missions":[],"updatedAt":"2026-01-01T00:00:00.000Z"}`
	if string(raw) != want {
		t.Errorf("empty snapshot = %s, want %s", raw, want)
	}
}

func TestNewSnapshotUpdatedAtIsTheLatestTimestamp(t *testing.T) {
	t.Parallel()

	f := newServiceFixture(t)
	result, err := f.service.Ingest(context.Background(), f.profileID, rawBatch(t,
		missionStarted(t, missionX, minute(1)),
	))
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if !result.Snapshot.UpdatedAt.Equal(minute(1)) {
		t.Errorf("updatedAt = %s, want the mission start (the latest timestamp held)", result.Snapshot.UpdatedAt)
	}

	result, err = f.service.Ingest(context.Background(), f.profileID, rawBatch(t,
		lessonCompleted(t, unitA, events.KindTheory, nil, minute(2)),
	))
	if err != nil {
		t.Fatalf("Ingest: %v", err)
	}
	if !result.Snapshot.UpdatedAt.Equal(serverNow) {
		t.Errorf("updatedAt = %s, want the unit's server-side updatedAt", result.Snapshot.UpdatedAt)
	}
}
