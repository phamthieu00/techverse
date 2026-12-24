-- +goose Up

-- An anonymous device profile. The bearer token is returned once at creation;
-- only its SHA-256 hash is stored.
CREATE TABLE profiles (
    id           uuid PRIMARY KEY,
    token_hash   bytea NOT NULL UNIQUE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_seen_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_preferences (
    profile_id     uuid PRIMARY KEY REFERENCES profiles (id) ON DELETE CASCADE,
    locale         text NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'vi')),
    reduced_motion text NOT NULL DEFAULT 'system' CHECK (reduced_motion IN ('system', 'on', 'off')),
    updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Projection: one row per unit a profile has touched. unit_id and domain_id
-- are opaque identifiers owned by the frontend catalogue.
CREATE TABLE unit_progress (
    profile_id   uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    unit_id      text NOT NULL,
    domain_id    text NOT NULL,
    kind         text NOT NULL CHECK (kind IN ('theory', 'visualization', 'lab', 'challenge')),
    status       text NOT NULL CHECK (status IN ('in_progress', 'completed')),
    score        integer CHECK (score BETWEEN 0 AND 100),
    attempts     integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    hints_used   integer CHECK (hints_used >= 0),
    completed_at timestamptz,
    updated_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (profile_id, unit_id),
    CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

-- Projection: the last configuration of each lab. configured_at is the
-- occurredAt of the event that set it.
CREATE TABLE lab_configurations (
    profile_id    uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    unit_id       text NOT NULL,
    configuration jsonb NOT NULL,
    configured_at timestamptz NOT NULL,
    PRIMARY KEY (profile_id, unit_id)
);

CREATE TABLE mission_progress (
    profile_id   uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    mission_id   text NOT NULL,
    status       text NOT NULL CHECK (status IN ('active', 'completed')),
    started_at   timestamptz NOT NULL,
    completed_at timestamptz,
    PRIMARY KEY (profile_id, mission_id),
    CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

-- The append-only log the projections are derived from. The client-generated
-- id is the idempotency key.
CREATE TABLE learning_events (
    id          uuid PRIMARY KEY,
    profile_id  uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
    type        text NOT NULL,
    payload     jsonb NOT NULL,
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX learning_events_profile_occurred_idx
    ON learning_events (profile_id, occurred_at DESC);

-- +goose Down

DROP TABLE learning_events;
DROP TABLE mission_progress;
DROP TABLE lab_configurations;
DROP TABLE unit_progress;
DROP TABLE user_preferences;
DROP TABLE profiles;
