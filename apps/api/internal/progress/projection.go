package progress

import (
	"encoding/json"
	"time"

	"techverse/apps/api/internal/events"
)

// The projections are designed so that replaying the same set of events in any
// order, any number of times, ends in the same rows. Each event is first
// reduced to a "delta" (what it claims about a unit, a lab or a mission) and
// the store folds deltas into rows with merge rules that are commutative,
// associative and idempotent:
//
//	unit.status       completed wins over in_progress
//	unit.score        greatest
//	unit.hintsUsed    belongs to the best score; at equal scores, the fewest
//	unit.attempts     greatest
//	unit.completedAt  earliest
//	unit.kind         the highest of theory < visualization < lab < challenge;
//	                  only matters if events disagree about a unit's kind
//	lab               the configuration with the latest occurredAt wins
//	mission.status    completed wins over active
//	mission.startedAt, mission.completedAt   earliest
//
// The merge itself is written in SQL (store_postgres.go) so each one is a
// single atomic statement.

// unitDelta is what one event claims about a unit.
type unitDelta struct {
	UnitID      string
	DomainID    string
	Kind        events.UnitKind
	Status      events.UnitStatus
	Score       *int
	HintsUsed   *int
	Attempts    int
	CompletedAt *time.Time
}

// labDelta is a lab configuration and the moment it was chosen.
type labDelta struct {
	UnitID        string
	Configuration json.RawMessage
	ConfiguredAt  time.Time
}

// missionDelta is what one event claims about a mission. A completion also
// counts as a start at the same moment, which keeps startedAt <= completedAt
// whatever order the two events arrive in.
type missionDelta struct {
	MissionID   string
	Status      MissionStatus
	StartedAt   time.Time
	CompletedAt *time.Time
}

// deltas groups the claims of one event; unused parts are nil.
type deltas struct {
	unit    *unitDelta
	lab     *labDelta
	mission *missionDelta
}

// deltasFor maps a learning event to the rows it affects.
func deltasFor(event events.Learning) deltas {
	at := event.OccurredAt.Time

	switch payload := event.Data.(type) {
	case events.LessonCompleted:
		return deltas{unit: &unitDelta{
			UnitID:      payload.UnitID,
			DomainID:    payload.DomainID,
			Kind:        payload.Kind,
			Status:      events.StatusCompleted,
			Score:       payload.Score,
			Attempts:    1,
			CompletedAt: &at,
		}}

	case events.LabConfigured:
		return deltas{
			unit: &unitDelta{
				UnitID:   payload.UnitID,
				DomainID: payload.DomainID,
				Kind:     events.KindLab,
				Status:   events.StatusInProgress,
			},
			lab: &labDelta{
				UnitID:        payload.UnitID,
				Configuration: payload.Configuration,
				ConfiguredAt:  at,
			},
		}

	case events.LabCompleted:
		return deltas{unit: &unitDelta{
			UnitID:      payload.UnitID,
			DomainID:    payload.DomainID,
			Kind:        events.KindLab,
			Status:      events.StatusCompleted,
			Attempts:    payload.Attempts,
			CompletedAt: &at,
		}}

	case events.ChallengeCompleted:
		score, hintsUsed := payload.Score, payload.HintsUsed
		return deltas{unit: &unitDelta{
			UnitID:      payload.UnitID,
			DomainID:    payload.DomainID,
			Kind:        events.KindChallenge,
			Status:      events.StatusCompleted,
			Score:       &score,
			HintsUsed:   &hintsUsed,
			Attempts:    payload.Attempts,
			CompletedAt: &at,
		}}

	case events.ScenarioFailed:
		return deltas{unit: &unitDelta{
			UnitID:   payload.UnitID,
			DomainID: payload.DomainID,
			Kind:     payload.Kind,
			Status:   events.StatusInProgress,
		}}

	case events.MissionStarted:
		return deltas{mission: &missionDelta{
			MissionID: payload.MissionID,
			Status:    MissionActive,
			StartedAt: at,
		}}

	case events.MissionCompleted:
		return deltas{mission: &missionDelta{
			MissionID:   payload.MissionID,
			Status:      MissionCompleted,
			StartedAt:   at,
			CompletedAt: &at,
		}}
	}
	return deltas{}
}
