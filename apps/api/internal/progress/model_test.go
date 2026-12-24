package progress

import (
	"bytes"
	"context"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
)

// memoryStore is the reference model of Store: the projection rules written
// out in plain Go. The unit tests run against it, and the integration tests
// check that the SQL in store_postgres.go behaves the same.
type memoryStore struct {
	mu       sync.Mutex
	profiles map[uuid.UUID]time.Time
	// events is keyed by event id alone, like the learning_events primary key.
	events   map[uuid.UUID]storedEvent
	units    map[uuid.UUID]map[string]UnitProgress
	labs     map[uuid.UUID]map[string]LabConfiguration
	missions map[uuid.UUID]map[string]MissionProgress

	// failWith, when set, makes every method fail.
	failWith error
	// applyCalls counts calls to Apply.
	applyCalls int
}

type storedEvent struct {
	profileID uuid.UUID
	envelope  events.Envelope
}

func newMemoryStore() *memoryStore {
	return &memoryStore{
		profiles: map[uuid.UUID]time.Time{},
		events:   map[uuid.UUID]storedEvent{},
		units:    map[uuid.UUID]map[string]UnitProgress{},
		labs:     map[uuid.UUID]map[string]LabConfiguration{},
		missions: map[uuid.UUID]map[string]MissionProgress{},
	}
}

// addProfile registers a profile and returns its id.
func (m *memoryStore) addProfile(createdAt time.Time) uuid.UUID {
	m.mu.Lock()
	defer m.mu.Unlock()
	id := uuid.New()
	m.profiles[id] = apitime.Normalize(createdAt)
	m.units[id] = map[string]UnitProgress{}
	m.labs[id] = map[string]LabConfiguration{}
	m.missions[id] = map[string]MissionProgress{}
	return id
}

func (m *memoryStore) eventCount(profileID uuid.UUID) int {
	m.mu.Lock()
	defer m.mu.Unlock()
	count := 0
	for _, stored := range m.events {
		if stored.profileID == profileID {
			count++
		}
	}
	return count
}

func (m *memoryStore) Apply(_ context.Context, profileID uuid.UUID, batch []events.Learning, now time.Time) (Applied, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.applyCalls++
	if m.failWith != nil {
		return Applied{}, m.failWith
	}
	if _, ok := m.profiles[profileID]; !ok {
		return Applied{}, ErrProfileNotFound
	}
	now = apitime.Normalize(now)

	var (
		inserted []events.Learning
		order    []string
		changed  = map[string]UnitProgress{}
	)
	for _, event := range batch {
		if _, known := m.events[event.ID]; known {
			continue
		}
		m.events[event.ID] = storedEvent{profileID: profileID, envelope: event.Envelope}
		inserted = append(inserted, event)

		delta := deltasFor(event)
		if delta.unit != nil {
			existing, exists := m.units[profileID][delta.unit.UnitID]
			merged, didChange := mergeUnit(existing, exists, *delta.unit, now)
			if didChange {
				m.units[profileID][merged.UnitID] = merged
				if _, seen := changed[merged.UnitID]; !seen {
					order = append(order, merged.UnitID)
				}
				changed[merged.UnitID] = merged
			}
		}
		if delta.lab != nil {
			existing, exists := m.labs[profileID][delta.lab.UnitID]
			m.labs[profileID][delta.lab.UnitID] = mergeLab(existing, exists, *delta.lab)
		}
		if delta.mission != nil {
			existing, exists := m.missions[profileID][delta.mission.MissionID]
			m.missions[profileID][delta.mission.MissionID] = mergeMission(existing, exists, *delta.mission)
		}
	}

	changedUnits := make([]UnitProgress, 0, len(order))
	for _, unitID := range order {
		changedUnits = append(changedUnits, changed[unitID])
	}
	return Applied{Inserted: inserted, ChangedUnits: changedUnits, Snapshot: m.snapshotLocked(profileID)}, nil
}

func (m *memoryStore) Snapshot(_ context.Context, profileID uuid.UUID) (Snapshot, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failWith != nil {
		return Snapshot{}, m.failWith
	}
	if _, ok := m.profiles[profileID]; !ok {
		return Snapshot{}, ErrProfileNotFound
	}
	return m.snapshotLocked(profileID), nil
}

func (m *memoryStore) Reset(_ context.Context, profileID uuid.UUID) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failWith != nil {
		return m.failWith
	}
	if _, ok := m.profiles[profileID]; !ok {
		return ErrProfileNotFound
	}
	m.units[profileID] = map[string]UnitProgress{}
	m.labs[profileID] = map[string]LabConfiguration{}
	m.missions[profileID] = map[string]MissionProgress{}
	for id, stored := range m.events {
		if stored.profileID == profileID {
			delete(m.events, id)
		}
	}
	return nil
}

func (m *memoryStore) History(_ context.Context, profileID uuid.UUID, before *time.Time, limit int) (HistoryPage, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failWith != nil {
		return HistoryPage{}, m.failWith
	}

	var matching []events.Envelope
	for _, stored := range m.events {
		if stored.profileID != profileID {
			continue
		}
		if before != nil && !stored.envelope.OccurredAt.Before(*before) {
			continue
		}
		matching = append(matching, stored.envelope)
	}
	// Newest first; ids break ties the way Postgres compares uuid values.
	slices.SortFunc(matching, func(a, b events.Envelope) int {
		if c := b.OccurredAt.Compare(a.OccurredAt.Time); c != 0 {
			return c
		}
		return bytes.Compare(b.ID[:], a.ID[:])
	})
	if len(matching) <= limit {
		return HistoryPage{Events: matching}, nil
	}

	// Extend the page over events that share the last timestamp.
	end := limit
	last := matching[limit-1].OccurredAt
	for end < len(matching) && matching[end].OccurredAt.Equal(last.Time) {
		end++
	}
	page := HistoryPage{Events: matching[:end]}
	if end < len(matching) {
		page.NextBefore = &last
	}
	return page, nil
}

func (m *memoryStore) snapshotLocked(profileID uuid.UUID) Snapshot {
	units := make([]UnitProgress, 0, len(m.units[profileID]))
	for _, unit := range m.units[profileID] {
		units = append(units, unit)
	}
	slices.SortFunc(units, func(a, b UnitProgress) int { return strings.Compare(a.UnitID, b.UnitID) })

	labs := make([]LabConfiguration, 0, len(m.labs[profileID]))
	for _, lab := range m.labs[profileID] {
		labs = append(labs, lab)
	}
	slices.SortFunc(labs, func(a, b LabConfiguration) int { return strings.Compare(a.UnitID, b.UnitID) })

	missions := make([]MissionProgress, 0, len(m.missions[profileID]))
	for _, mission := range m.missions[profileID] {
		missions = append(missions, mission)
	}
	slices.SortFunc(missions, func(a, b MissionProgress) int { return strings.Compare(a.MissionID, b.MissionID) })

	return NewSnapshot(m.profiles[profileID], units, labs, missions)
}

// kindRank orders kinds for the "highest kind wins" rule.
func kindRank(kind events.UnitKind) int {
	return slices.Index([]events.UnitKind{events.KindTheory, events.KindVisualization, events.KindLab, events.KindChallenge}, kind)
}

// mergeUnit folds a delta into a unit row and reports whether the row changed.
func mergeUnit(existing UnitProgress, exists bool, delta unitDelta, now time.Time) (UnitProgress, bool) {
	if !exists {
		return UnitProgress{
			UnitID:      delta.UnitID,
			DomainID:    delta.DomainID,
			Kind:        delta.Kind,
			Status:      delta.Status,
			Score:       cloneInt(delta.Score),
			Attempts:    delta.Attempts,
			HintsUsed:   cloneInt(delta.HintsUsed),
			CompletedAt: apitime.NewPtr(delta.CompletedAt),
			UpdatedAt:   apitime.New(now),
		}, true
	}

	merged := existing
	if kindRank(delta.Kind) > kindRank(existing.Kind) {
		merged.Kind = delta.Kind
	}
	if delta.Status == events.StatusCompleted {
		merged.Status = events.StatusCompleted
	}
	switch compareOptional(delta.Score, existing.Score) {
	case 0:
		// Same score (or both absent): the fewest hints are kept.
		merged.HintsUsed = smallest(existing.HintsUsed, delta.HintsUsed)
	case 1:
		// A better score brings its own hint count with it, even if absent.
		merged.Score = cloneInt(delta.Score)
		merged.HintsUsed = cloneInt(delta.HintsUsed)
	}
	merged.Attempts = max(existing.Attempts, delta.Attempts)
	if delta.CompletedAt != nil && (existing.CompletedAt == nil || delta.CompletedAt.Before(existing.CompletedAt.Time)) {
		merged.CompletedAt = apitime.NewPtr(delta.CompletedAt)
	}

	if sameUnit(merged, existing) {
		return existing, false
	}
	merged.UpdatedAt = apitime.New(now)
	return merged, true
}

// mergeLab keeps the configuration with the latest timestamp. An exact tie is
// settled by comparing the canonical JSON, so the result is order-independent.
// (Postgres settles ties with its own jsonb ordering, which may pick the other
// one; both are deterministic.)
func mergeLab(existing LabConfiguration, exists bool, delta labDelta) LabConfiguration {
	incoming := LabConfiguration{
		UnitID:        delta.UnitID,
		Configuration: delta.Configuration,
		UpdatedAt:     apitime.New(delta.ConfiguredAt),
	}
	switch {
	case !exists:
		return incoming
	case incoming.UpdatedAt.After(existing.UpdatedAt.Time):
		return incoming
	case incoming.UpdatedAt.Equal(existing.UpdatedAt.Time) && bytes.Compare(incoming.Configuration, existing.Configuration) > 0:
		return incoming
	default:
		return existing
	}
}

func mergeMission(existing MissionProgress, exists bool, delta missionDelta) MissionProgress {
	if !exists {
		return MissionProgress{
			MissionID:   delta.MissionID,
			Status:      delta.Status,
			StartedAt:   apitime.New(delta.StartedAt),
			CompletedAt: apitime.NewPtr(delta.CompletedAt),
		}
	}
	merged := existing
	if delta.Status == MissionCompleted {
		merged.Status = MissionCompleted
	}
	if delta.StartedAt.Before(existing.StartedAt.Time) {
		merged.StartedAt = apitime.New(delta.StartedAt)
	}
	if delta.CompletedAt != nil && (existing.CompletedAt == nil || delta.CompletedAt.Before(existing.CompletedAt.Time)) {
		merged.CompletedAt = apitime.NewPtr(delta.CompletedAt)
	}
	return merged
}

// compareOptional orders optional ints with "absent" below every value.
func compareOptional(a, b *int) int {
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return -1
	case b == nil:
		return 1
	case *a < *b:
		return -1
	case *a > *b:
		return 1
	default:
		return 0
	}
}

// smallest returns the smaller of two optional ints, ignoring absent ones.
func smallest(a, b *int) *int {
	switch {
	case a == nil:
		return cloneInt(b)
	case b == nil:
		return cloneInt(a)
	case *b < *a:
		return cloneInt(b)
	default:
		return cloneInt(a)
	}
}

func cloneInt(v *int) *int {
	if v == nil {
		return nil
	}
	clone := *v
	return &clone
}

func sameOptional(a, b *int) bool {
	return compareOptional(a, b) == 0
}

func sameTime(a, b *apitime.Time) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Equal(b.Time)
}

// sameUnit compares everything except UpdatedAt.
func sameUnit(a, b UnitProgress) bool {
	return a.UnitID == b.UnitID &&
		a.DomainID == b.DomainID &&
		a.Kind == b.Kind &&
		a.Status == b.Status &&
		sameOptional(a.Score, b.Score) &&
		a.Attempts == b.Attempts &&
		sameOptional(a.HintsUsed, b.HintsUsed) &&
		sameTime(a.CompletedAt, b.CompletedAt)
}
