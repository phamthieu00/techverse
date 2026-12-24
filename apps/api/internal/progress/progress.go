// Package progress ingests learning events and keeps the projections derived
// from them: unit progress, lab configurations and mission progress.
//
// Units, domains and missions are opaque identifiers here. The catalogue is
// owned by the frontend; the server only stores what the events report.
package progress

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
)

// ErrProfileNotFound is returned when the profile row no longer exists.
var ErrProfileNotFound = errors.New("profile not found")

// History page sizes.
const (
	DefaultHistoryLimit = 50
	MaxHistoryLimit     = 200
)

// UnitProgress is the stored state of one unit for one profile.
type UnitProgress struct {
	UnitID      string            `json:"unitId"`
	DomainID    string            `json:"domainId"`
	Kind        events.UnitKind   `json:"kind"`
	Status      events.UnitStatus `json:"status"`
	Score       *int              `json:"score,omitempty"`
	Attempts    int               `json:"attempts"`
	HintsUsed   *int              `json:"hintsUsed,omitempty"`
	CompletedAt *apitime.Time     `json:"completedAt,omitempty"`
	// UpdatedAt is the server time at which the row last changed.
	UpdatedAt apitime.Time `json:"updatedAt"`
}

// LabConfiguration is the last configuration a learner gave a lab.
type LabConfiguration struct {
	UnitID        string          `json:"unitId"`
	Configuration json.RawMessage `json:"configuration"`
	// UpdatedAt is the occurredAt of the event that set the configuration.
	UpdatedAt apitime.Time `json:"updatedAt"`
}

// MissionStatus is the stored state of a mission.
type MissionStatus string

// Mission statuses.
const (
	MissionActive    MissionStatus = "active"
	MissionCompleted MissionStatus = "completed"
)

// MissionProgress is the stored state of one mission for one profile.
type MissionProgress struct {
	MissionID   string        `json:"missionId"`
	Status      MissionStatus `json:"status"`
	StartedAt   apitime.Time  `json:"startedAt"`
	CompletedAt *apitime.Time `json:"completedAt,omitempty"`
}

// Snapshot is everything the server knows about a profile's progress.
type Snapshot struct {
	Units    []UnitProgress     `json:"units"`
	Labs     []LabConfiguration `json:"labs"`
	Missions []MissionProgress  `json:"missions"`
	// UpdatedAt is the latest timestamp found in the snapshot, or the
	// profile's creation time when it is empty.
	UpdatedAt apitime.Time `json:"updatedAt"`
}

// NewSnapshot assembles a snapshot. Lists are never nil, so they encode as []
// rather than null. Callers pass the lists ordered by id.
func NewSnapshot(profileCreatedAt time.Time, units []UnitProgress, labs []LabConfiguration, missions []MissionProgress) Snapshot {
	snapshot := Snapshot{
		Units:     units,
		Labs:      labs,
		Missions:  missions,
		UpdatedAt: apitime.New(profileCreatedAt),
	}
	if snapshot.Units == nil {
		snapshot.Units = []UnitProgress{}
	}
	if snapshot.Labs == nil {
		snapshot.Labs = []LabConfiguration{}
	}
	if snapshot.Missions == nil {
		snapshot.Missions = []MissionProgress{}
	}

	latest := func(candidate apitime.Time) {
		if candidate.After(snapshot.UpdatedAt.Time) {
			snapshot.UpdatedAt = candidate
		}
	}
	for _, unit := range snapshot.Units {
		latest(unit.UpdatedAt)
	}
	for _, lab := range snapshot.Labs {
		latest(lab.UpdatedAt)
	}
	for _, mission := range snapshot.Missions {
		latest(mission.StartedAt)
		if mission.CompletedAt != nil {
			latest(*mission.CompletedAt)
		}
	}
	return snapshot
}

// HistoryPage is one page of stored learning events, newest first.
type HistoryPage struct {
	Events []events.Envelope `json:"events"`
	// NextBefore is set when older events exist: pass it as "before" to get
	// the next page.
	NextBefore *apitime.Time `json:"nextBefore,omitempty"`
}

// IngestResult is the outcome of one batch.
type IngestResult struct {
	// Accepted counts the events stored by this request.
	Accepted int `json:"accepted"`
	// Duplicates counts the events that were already known (or repeated
	// within the batch) and therefore changed nothing.
	Duplicates int      `json:"duplicates"`
	Snapshot   Snapshot `json:"snapshot"`
}

// Applied is what the store reports after folding a batch into the
// projections.
type Applied struct {
	// Inserted are the events that were new, in batch order.
	Inserted []events.Learning
	// ChangedUnits holds the resulting state of each unit whose row changed,
	// ordered by first change.
	ChangedUnits []UnitProgress
	// Snapshot is the state after the batch, read in the same transaction.
	Snapshot Snapshot
}

// Store is the persistence the service needs. Apply, Snapshot and Reset
// return ErrProfileNotFound when the profile does not exist.
type Store interface {
	// Apply stores the events that are not known yet and applies the
	// projections for exactly those, atomically. The ids in batch are unique.
	Apply(ctx context.Context, profileID uuid.UUID, batch []events.Learning, now time.Time) (Applied, error)
	// Snapshot reads the current projections.
	Snapshot(ctx context.Context, profileID uuid.UUID) (Snapshot, error)
	// Reset deletes the projections and the stored events of a profile.
	Reset(ctx context.Context, profileID uuid.UUID) error
	// History returns stored events older than before (when set), newest
	// first. A page holds limit events, plus any further events that share
	// the timestamp of the last one, so that paging by timestamp never skips.
	History(ctx context.Context, profileID uuid.UUID, before *time.Time, limit int) (HistoryPage, error)
}

// Publisher pushes events to a profile's live sessions.
type Publisher interface {
	Publish(profileID uuid.UUID, envelopes []events.Envelope)
}

// Service implements the progress use cases.
type Service struct {
	store     Store
	publisher Publisher
	now       func() time.Time
	newID     func() uuid.UUID
}

// NewService returns a Service. now is the clock; pass time.Now outside tests.
func NewService(store Store, publisher Publisher, now func() time.Time) *Service {
	return &Service{store: store, publisher: publisher, now: now, newID: uuid.New}
}

// Ingest validates a batch, stores the events that are new and updates the
// projections in one transaction. Only after the commit are the changes pushed
// to the profile's live sessions.
//
// Validation failures are *events.BatchError or *events.BatchSizeError and
// leave the database untouched.
func (s *Service) Ingest(ctx context.Context, profileID uuid.UUID, raws []json.RawMessage) (IngestResult, error) {
	now := s.now()
	batch, err := events.DecodeBatch(raws, now)
	if err != nil {
		return IngestResult{}, err
	}

	applied, err := s.store.Apply(ctx, profileID, uniqueByID(batch), now)
	if err != nil {
		return IngestResult{}, fmt.Errorf("apply events: %w", err)
	}

	notifications, err := s.notifications(applied, now)
	if err != nil {
		return IngestResult{}, err
	}
	if len(notifications) > 0 {
		s.publisher.Publish(profileID, notifications)
	}

	return IngestResult{
		Accepted:   len(applied.Inserted),
		Duplicates: len(batch) - len(applied.Inserted),
		Snapshot:   applied.Snapshot,
	}, nil
}

// Snapshot returns the current progress of a profile.
func (s *Service) Snapshot(ctx context.Context, profileID uuid.UUID) (Snapshot, error) {
	snapshot, err := s.store.Snapshot(ctx, profileID)
	if err != nil {
		return Snapshot{}, fmt.Errorf("read snapshot: %w", err)
	}
	return snapshot, nil
}

// Reset deletes a profile's progress and its stored events.
func (s *Service) Reset(ctx context.Context, profileID uuid.UUID) error {
	if err := s.store.Reset(ctx, profileID); err != nil {
		return fmt.Errorf("reset progress: %w", err)
	}
	return nil
}

// History returns a page of stored events, newest first. limit must be
// between 1 and MaxHistoryLimit.
func (s *Service) History(ctx context.Context, profileID uuid.UUID, before *time.Time, limit int) (HistoryPage, error) {
	if limit < 1 || limit > MaxHistoryLimit {
		return HistoryPage{}, fmt.Errorf("history limit %d is out of range", limit)
	}
	page, err := s.store.History(ctx, profileID, before, limit)
	if err != nil {
		return HistoryPage{}, fmt.Errorf("read history: %w", err)
	}
	if page.Events == nil {
		page.Events = []events.Envelope{}
	}
	return page, nil
}

// notifications builds what live sessions are told about a batch: one derived
// progress.updated per unit whose stored state changed, then the mission
// events that were new, in batch order.
func (s *Service) notifications(applied Applied, now time.Time) ([]events.Envelope, error) {
	var out []events.Envelope
	for _, unit := range applied.ChangedUnits {
		envelope, err := events.NewProgressUpdated(s.newID(), now, events.ProgressUpdated{
			UnitID:   unit.UnitID,
			DomainID: unit.DomainID,
			Kind:     unit.Kind,
			Status:   unit.Status,
			Score:    unit.Score,
		})
		if err != nil {
			return nil, fmt.Errorf("build progress.updated: %w", err)
		}
		out = append(out, envelope)
	}
	for _, event := range applied.Inserted {
		if event.Type == events.TypeMissionStarted || event.Type == events.TypeMissionCompleted {
			out = append(out, event.Envelope)
		}
	}
	return out, nil
}

// uniqueByID keeps the first occurrence of each event id.
func uniqueByID(batch []events.Learning) []events.Learning {
	seen := make(map[uuid.UUID]bool, len(batch))
	unique := make([]events.Learning, 0, len(batch))
	for _, event := range batch {
		if seen[event.ID] {
			continue
		}
		seen[event.ID] = true
		unique = append(unique, event)
	}
	return unique
}
