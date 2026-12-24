package progress

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
)

// lockProfileSQL serialises the writers of one profile (batches and resets)
// and proves the profile exists. NO KEY UPDATE does not block the foreign-key
// checks of other tables.
const lockProfileSQL = `SELECT created_at FROM profiles WHERE id = $1 FOR NO KEY UPDATE`

const profileCreatedAtSQL = `SELECT created_at FROM profiles WHERE id = $1`

// insertEventsSQL stores a batch in one statement. Events whose id already
// exists are skipped; RETURNING lists the ones that were new.
const insertEventsSQL = `
	INSERT INTO learning_events (id, profile_id, type, payload, occurred_at, received_at)
	SELECT e.id, $1, e.type, e.payload::jsonb, e.occurred_at, $6
	FROM unnest($2::uuid[], $3::text[], $4::text[], $5::timestamptz[]) AS e (id, type, payload, occurred_at)
	ON CONFLICT (id) DO NOTHING
	RETURNING id`

// upsertUnitSQL folds one unit delta into its row (the rules are listed in
// projection.go). GREATEST and LEAST ignore NULL arguments. The array_position
// calls rank the kinds so that conflicting claims about a unit's kind resolve
// the same way in any order.
//
// The WHERE clause lets the update fire only when a column would actually
// change, so RETURNING yields a row exactly when the projection changed.
const upsertUnitSQL = `
	INSERT INTO unit_progress AS u
		(profile_id, unit_id, domain_id, kind, status, score, attempts, hints_used, completed_at, updated_at)
	VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	ON CONFLICT (profile_id, unit_id) DO UPDATE SET
		kind = CASE
			WHEN array_position(ARRAY['theory', 'visualization', 'lab', 'challenge'], EXCLUDED.kind)
			   > array_position(ARRAY['theory', 'visualization', 'lab', 'challenge'], u.kind)
			THEN EXCLUDED.kind
			ELSE u.kind
		END,
		status = CASE WHEN EXCLUDED.status = 'completed' THEN 'completed' ELSE u.status END,
		score = GREATEST(u.score, EXCLUDED.score),
		hints_used = CASE
			WHEN EXCLUDED.score IS NOT DISTINCT FROM u.score THEN LEAST(u.hints_used, EXCLUDED.hints_used)
			WHEN u.score IS NULL OR EXCLUDED.score > u.score THEN EXCLUDED.hints_used
			ELSE u.hints_used
		END,
		attempts = GREATEST(u.attempts, EXCLUDED.attempts),
		completed_at = LEAST(u.completed_at, EXCLUDED.completed_at),
		updated_at = EXCLUDED.updated_at
	WHERE array_position(ARRAY['theory', 'visualization', 'lab', 'challenge'], EXCLUDED.kind)
		> array_position(ARRAY['theory', 'visualization', 'lab', 'challenge'], u.kind)
		OR (EXCLUDED.status = 'completed' AND u.status <> 'completed')
		OR EXCLUDED.score > u.score
		OR (u.score IS NULL AND EXCLUDED.score IS NOT NULL)
		OR (EXCLUDED.score IS NOT DISTINCT FROM u.score AND EXCLUDED.hints_used < u.hints_used)
		OR (EXCLUDED.score IS NOT DISTINCT FROM u.score AND u.hints_used IS NULL AND EXCLUDED.hints_used IS NOT NULL)
		OR EXCLUDED.attempts > u.attempts
		OR EXCLUDED.completed_at < u.completed_at
		OR (u.completed_at IS NULL AND EXCLUDED.completed_at IS NOT NULL)
	RETURNING u.unit_id, u.domain_id, u.kind, u.status, u.score, u.attempts, u.hints_used, u.completed_at, u.updated_at`

// upsertLabSQL keeps the configuration with the latest occurredAt. An exact
// tie is settled by comparing the configurations themselves, so the outcome
// does not depend on arrival order. They are compared as text, byte by byte:
// jsonb's own ordering calls 1 and 1.0 equal, which would let the first
// arrival win.
const upsertLabSQL = `
	INSERT INTO lab_configurations AS c (profile_id, unit_id, configuration, configured_at)
	VALUES ($1, $2, $3::jsonb, $4)
	ON CONFLICT (profile_id, unit_id) DO UPDATE SET
		configuration = EXCLUDED.configuration,
		configured_at = EXCLUDED.configured_at
	WHERE EXCLUDED.configured_at > c.configured_at
		OR (EXCLUDED.configured_at = c.configured_at
			AND EXCLUDED.configuration::text COLLATE "C" > c.configuration::text COLLATE "C")`

const upsertMissionSQL = `
	INSERT INTO mission_progress AS m (profile_id, mission_id, status, started_at, completed_at)
	VALUES ($1, $2, $3, $4, $5)
	ON CONFLICT (profile_id, mission_id) DO UPDATE SET
		status = CASE WHEN EXCLUDED.status = 'completed' THEN 'completed' ELSE m.status END,
		started_at = LEAST(m.started_at, EXCLUDED.started_at),
		completed_at = LEAST(m.completed_at, EXCLUDED.completed_at)`

// The snapshot lists are ordered by id, byte by byte ("C"), so the order does
// not depend on the locale the database was created with.
const (
	selectUnitsSQL = `
		SELECT unit_id, domain_id, kind, status, score, attempts, hints_used, completed_at, updated_at
		FROM unit_progress WHERE profile_id = $1 ORDER BY unit_id COLLATE "C"`
	selectLabsSQL = `
		SELECT unit_id, configuration, configured_at
		FROM lab_configurations WHERE profile_id = $1 ORDER BY unit_id COLLATE "C"`
	selectMissionsSQL = `
		SELECT mission_id, status, started_at, completed_at
		FROM mission_progress WHERE profile_id = $1 ORDER BY mission_id COLLATE "C"`
)

const (
	historyPageSQL = `
		SELECT id, type, occurred_at, payload
		FROM learning_events
		WHERE profile_id = $1 AND ($2::timestamptz IS NULL OR occurred_at < $2)
		ORDER BY occurred_at DESC, id DESC
		LIMIT $3`
	// historyTiesSQL fetches the events that share the timestamp of the last
	// event on a page but did not fit on it.
	historyTiesSQL = `
		SELECT id, type, occurred_at, payload
		FROM learning_events
		WHERE profile_id = $1 AND occurred_at = $2 AND id <> ALL ($3::uuid[])
		ORDER BY id DESC`
	historyOlderExistsSQL = `
		SELECT EXISTS (SELECT 1 FROM learning_events WHERE profile_id = $1 AND occurred_at < $2)`
)

// PostgresStore is the Store backed by Postgres.
type PostgresStore struct {
	pool *pgxpool.Pool
}

// NewPostgresStore returns a Store that uses pool.
func NewPostgresStore(pool *pgxpool.Pool) *PostgresStore {
	return &PostgresStore{pool: pool}
}

// Apply implements Store.
func (s *PostgresStore) Apply(ctx context.Context, profileID uuid.UUID, batch []events.Learning, now time.Time) (Applied, error) {
	now = apitime.Normalize(now)

	var applied Applied
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		createdAt, err := lockProfile(ctx, tx, profileID)
		if err != nil {
			return err
		}
		inserted, err := insertEvents(ctx, tx, profileID, batch, now)
		if err != nil {
			return err
		}
		changed, err := project(ctx, tx, profileID, inserted, now)
		if err != nil {
			return err
		}
		snapshot, err := readSnapshot(ctx, tx, profileID, createdAt)
		if err != nil {
			return err
		}
		applied = Applied{Inserted: inserted, ChangedUnits: changed, Snapshot: snapshot}
		return nil
	})
	if err != nil {
		return Applied{}, err
	}
	return applied, nil
}

// Snapshot implements Store.
func (s *PostgresStore) Snapshot(ctx context.Context, profileID uuid.UUID) (Snapshot, error) {
	// One repeatable-read transaction so the three lists describe the same
	// moment.
	options := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}

	var snapshot Snapshot
	err := pgx.BeginTxFunc(ctx, s.pool, options, func(tx pgx.Tx) error {
		var createdAt time.Time
		err := tx.QueryRow(ctx, profileCreatedAtSQL, profileID).Scan(&createdAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrProfileNotFound
		}
		if err != nil {
			return fmt.Errorf("select profile: %w", err)
		}
		snapshot, err = readSnapshot(ctx, tx, profileID, createdAt)
		return err
	})
	if err != nil {
		return Snapshot{}, err
	}
	return snapshot, nil
}

// Reset implements Store.
func (s *PostgresStore) Reset(ctx context.Context, profileID uuid.UUID) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := lockProfile(ctx, tx, profileID); err != nil {
			return err
		}
		batch := &pgx.Batch{}
		batch.Queue(`DELETE FROM unit_progress WHERE profile_id = $1`, profileID)
		batch.Queue(`DELETE FROM lab_configurations WHERE profile_id = $1`, profileID)
		batch.Queue(`DELETE FROM mission_progress WHERE profile_id = $1`, profileID)
		batch.Queue(`DELETE FROM learning_events WHERE profile_id = $1`, profileID)
		if err := tx.SendBatch(ctx, batch).Close(); err != nil {
			return fmt.Errorf("delete progress: %w", err)
		}
		return nil
	})
}

// History implements Store.
func (s *PostgresStore) History(ctx context.Context, profileID uuid.UUID, before *time.Time, limit int) (HistoryPage, error) {
	// Ask for one extra row to learn whether older events exist.
	rows, err := s.pool.Query(ctx, historyPageSQL, profileID, before, limit+1)
	if err != nil {
		return HistoryPage{}, fmt.Errorf("select history: %w", err)
	}
	found, err := pgx.CollectRows(rows, scanEnvelope)
	if err != nil {
		return HistoryPage{}, fmt.Errorf("read history: %w", err)
	}
	if len(found) <= limit {
		return HistoryPage{Events: found}, nil
	}

	page := found[:limit]
	extra := found[limit]
	last := page[limit-1].OccurredAt
	if !extra.OccurredAt.Equal(last.Time) {
		return HistoryPage{Events: page, NextBefore: &last}, nil
	}

	// The page boundary falls inside a group of events with the same
	// timestamp. Finish the group, otherwise the next page (strictly older
	// than "last") would skip the rest of it.
	onPage := make([]uuid.UUID, len(page))
	for i, event := range page {
		onPage[i] = event.ID
	}
	rows, err = s.pool.Query(ctx, historyTiesSQL, profileID, last.Time, onPage)
	if err != nil {
		return HistoryPage{}, fmt.Errorf("select history ties: %w", err)
	}
	ties, err := pgx.CollectRows(rows, scanEnvelope)
	if err != nil {
		return HistoryPage{}, fmt.Errorf("read history ties: %w", err)
	}
	page = append(page[:limit:limit], ties...)

	var older bool
	if err := s.pool.QueryRow(ctx, historyOlderExistsSQL, profileID, last.Time).Scan(&older); err != nil {
		return HistoryPage{}, fmt.Errorf("check for older history: %w", err)
	}
	if !older {
		return HistoryPage{Events: page}, nil
	}
	return HistoryPage{Events: page, NextBefore: &last}, nil
}

func lockProfile(ctx context.Context, tx pgx.Tx, profileID uuid.UUID) (time.Time, error) {
	var createdAt time.Time
	err := tx.QueryRow(ctx, lockProfileSQL, profileID).Scan(&createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, ErrProfileNotFound
	}
	if err != nil {
		return time.Time{}, fmt.Errorf("lock profile: %w", err)
	}
	return createdAt, nil
}

// insertEvents stores the batch and returns the events that were new, in
// batch order.
func insertEvents(ctx context.Context, tx pgx.Tx, profileID uuid.UUID, batch []events.Learning, now time.Time) ([]events.Learning, error) {
	if len(batch) == 0 {
		return nil, nil
	}
	var (
		ids        = make([]uuid.UUID, len(batch))
		types      = make([]string, len(batch))
		payloads   = make([]string, len(batch))
		occurredAt = make([]time.Time, len(batch))
	)
	for i, event := range batch {
		ids[i] = event.ID
		types[i] = string(event.Type)
		payloads[i] = string(event.Payload)
		occurredAt[i] = event.OccurredAt.Time
	}

	rows, err := tx.Query(ctx, insertEventsSQL, profileID, ids, types, payloads, occurredAt, now)
	if err != nil {
		return nil, fmt.Errorf("insert learning events: %w", err)
	}
	newIDs, err := pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
	if err != nil {
		return nil, fmt.Errorf("insert learning events: %w", err)
	}

	isNew := make(map[uuid.UUID]bool, len(newIDs))
	for _, id := range newIDs {
		isNew[id] = true
	}
	inserted := make([]events.Learning, 0, len(newIDs))
	for _, event := range batch {
		if isNew[event.ID] {
			inserted = append(inserted, event)
		}
	}
	return inserted, nil
}

// project folds the new events into the projections, in batch order, and
// returns the final state of every unit whose row changed.
func project(ctx context.Context, tx pgx.Tx, profileID uuid.UUID, inserted []events.Learning, now time.Time) ([]UnitProgress, error) {
	var (
		batch   = &pgx.Batch{}
		order   []string
		changed = map[string]UnitProgress{}
	)
	for _, event := range inserted {
		delta := deltasFor(event)

		if unit := delta.unit; unit != nil {
			batch.Queue(upsertUnitSQL,
				profileID, unit.UnitID, unit.DomainID, string(unit.Kind), string(unit.Status),
				unit.Score, unit.Attempts, unit.HintsUsed, unit.CompletedAt, now,
			).Query(func(rows pgx.Rows) error {
				updated, err := pgx.CollectRows(rows, scanUnit)
				if err != nil {
					return fmt.Errorf("upsert unit progress: %w", err)
				}
				for _, row := range updated {
					if _, seen := changed[row.UnitID]; !seen {
						order = append(order, row.UnitID)
					}
					changed[row.UnitID] = row
				}
				return nil
			})
		}
		if lab := delta.lab; lab != nil {
			batch.Queue(upsertLabSQL, profileID, lab.UnitID, string(lab.Configuration), lab.ConfiguredAt)
		}
		if mission := delta.mission; mission != nil {
			batch.Queue(upsertMissionSQL,
				profileID, mission.MissionID, string(mission.Status), mission.StartedAt, mission.CompletedAt)
		}
	}
	if batch.Len() == 0 {
		return []UnitProgress{}, nil
	}
	if err := tx.SendBatch(ctx, batch).Close(); err != nil {
		return nil, fmt.Errorf("apply projections: %w", err)
	}

	units := make([]UnitProgress, 0, len(order))
	for _, unitID := range order {
		units = append(units, changed[unitID])
	}
	return units, nil
}

// querier is the read access shared by a transaction and the pool.
type querier interface {
	SendBatch(ctx context.Context, b *pgx.Batch) pgx.BatchResults
}

func readSnapshot(ctx context.Context, db querier, profileID uuid.UUID, profileCreatedAt time.Time) (Snapshot, error) {
	var (
		units    []UnitProgress
		labs     []LabConfiguration
		missions []MissionProgress
	)
	batch := &pgx.Batch{}
	batch.Queue(selectUnitsSQL, profileID).Query(func(rows pgx.Rows) (err error) {
		units, err = pgx.CollectRows(rows, scanUnit)
		return err
	})
	batch.Queue(selectLabsSQL, profileID).Query(func(rows pgx.Rows) (err error) {
		labs, err = pgx.CollectRows(rows, scanLab)
		return err
	})
	batch.Queue(selectMissionsSQL, profileID).Query(func(rows pgx.Rows) (err error) {
		missions, err = pgx.CollectRows(rows, scanMission)
		return err
	})
	if err := db.SendBatch(ctx, batch).Close(); err != nil {
		return Snapshot{}, fmt.Errorf("select snapshot: %w", err)
	}
	return NewSnapshot(profileCreatedAt, units, labs, missions), nil
}

func scanUnit(row pgx.CollectableRow) (UnitProgress, error) {
	var (
		unit        UnitProgress
		kind        string
		status      string
		completedAt *time.Time
		updatedAt   time.Time
	)
	err := row.Scan(&unit.UnitID, &unit.DomainID, &kind, &status, &unit.Score,
		&unit.Attempts, &unit.HintsUsed, &completedAt, &updatedAt)
	if err != nil {
		return UnitProgress{}, err
	}
	unit.Kind = events.UnitKind(kind)
	unit.Status = events.UnitStatus(status)
	unit.CompletedAt = apitime.NewPtr(completedAt)
	unit.UpdatedAt = apitime.New(updatedAt)
	return unit, nil
}

func scanLab(row pgx.CollectableRow) (LabConfiguration, error) {
	var (
		lab           LabConfiguration
		configuration []byte
		configuredAt  time.Time
	)
	if err := row.Scan(&lab.UnitID, &configuration, &configuredAt); err != nil {
		return LabConfiguration{}, err
	}
	lab.Configuration = json.RawMessage(configuration)
	lab.UpdatedAt = apitime.New(configuredAt)
	return lab, nil
}

func scanMission(row pgx.CollectableRow) (MissionProgress, error) {
	var (
		mission     MissionProgress
		status      string
		startedAt   time.Time
		completedAt *time.Time
	)
	if err := row.Scan(&mission.MissionID, &status, &startedAt, &completedAt); err != nil {
		return MissionProgress{}, err
	}
	mission.Status = MissionStatus(status)
	mission.StartedAt = apitime.New(startedAt)
	mission.CompletedAt = apitime.NewPtr(completedAt)
	return mission, nil
}

func scanEnvelope(row pgx.CollectableRow) (events.Envelope, error) {
	var (
		envelope   events.Envelope
		eventType  string
		occurredAt time.Time
		payload    []byte
	)
	if err := row.Scan(&envelope.ID, &eventType, &occurredAt, &payload); err != nil {
		return events.Envelope{}, err
	}
	envelope.Type = events.Type(eventType)
	envelope.OccurredAt = apitime.New(occurredAt)
	envelope.Payload = json.RawMessage(payload)
	return envelope, nil
}
