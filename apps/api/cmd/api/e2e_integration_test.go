//go:build integration

package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net"
	"net/http"
	"os"
	"testing"
	"time"

	"github.com/coder/websocket"

	"techverse/apps/api/internal/platform/postgres/pgtest"
	"techverse/apps/api/internal/profile"
	"techverse/apps/api/internal/progress"
)

// fixturesPath is the event fixture shared with the TypeScript contract.
const fixturesPath = "../../../../packages/event-system/fixtures/events.json"

// TestEndToEndAgainstPostgres serves the real application on a test listener,
// backed by a private, migrated Postgres database, and drives it the way the
// web client does: profile, two live sessions, one batch of events, replay.
func TestEndToEndAgainstPostgres(t *testing.T) {
	pool := pgtest.NewPool(t)

	logs := &syncBuffer{}
	logger := slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	application := newApp(testConfig(), logger, dependencies{
		profiles: profile.NewPostgresStore(pool),
		progress: progress.NewPostgresStore(pool),
		database: pool,
	}, time.Now)

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	finished := make(chan error, 1)
	go func() { finished <- application.serve(ctx, listener) }()
	t.Cleanup(func() {
		cancel()
		select {
		case err := <-finished:
			if err != nil {
				t.Errorf("serve: %v", err)
			}
		case <-time.After(testTimeout):
			t.Error("the server did not shut down")
		}
		if t.Failed() {
			t.Logf("server log:\n%s", logs.String())
		}
	})

	client := &http.Client{Timeout: testTimeout}
	t.Cleanup(client.CloseIdleConnections)
	api := &wired{t: t, base: "http://" + listener.Addr().String(), client: client, logs: logs}

	if got := api.do(http.MethodGet, "/readyz", "", nil); got.status != http.StatusOK {
		t.Fatalf("/readyz = %d %s", got.status, got.body)
	}

	id, token := api.createProfile()

	// Two live sessions, each with its own one-time ticket. The hello frame
	// is written after the session is registered with the hub, so once it is
	// read the session will see everything published afterwards.
	first := api.openSession(token)
	second := api.openSession(token)
	wantHello := `{"type":"hello","profileId":"` + id.String() + `"}`
	for name, conn := range map[string]*websocket.Conn{"first": first, "second": second} {
		if got := readText(t, conn); got != wantHello {
			t.Fatalf("%s session: first frame = %s, want %s", name, got, wantHello)
		}
	}

	fixtures, err := os.ReadFile(fixturesPath)
	if err != nil {
		t.Fatalf("read fixtures: %v", err)
	}
	var batch []json.RawMessage
	if err := json.Unmarshal(fixtures, &batch); err != nil {
		t.Fatalf("decode fixtures: %v", err)
	}
	body, err := json.Marshal(map[string]any{"events": batch})
	if err != nil {
		t.Fatalf("encode batch: %v", err)
	}

	posted := api.do(http.MethodPost, "/api/v1/me/events", token, body)
	if posted.status != http.StatusOK {
		t.Fatalf("POST /me/events = %d %s", posted.status, posted.body)
	}
	var result ingestResult
	if err := json.Unmarshal(posted.body, &result); err != nil {
		t.Fatalf("ingest body %s: %v", posted.body, err)
	}
	if result.Accepted != len(batch) || result.Duplicates != 0 {
		t.Fatalf("ingest accepted %d, duplicates %d; want %d and 0", result.Accepted, result.Duplicates, len(batch))
	}
	if len(result.Snapshot.Units) == 0 {
		t.Fatalf("the snapshot after ingest holds no units: %s", posted.body)
	}

	// The second session receives one progress.updated per changed unit,
	// carrying that unit's resulting state.
	wantUnits := map[string]snapshotUnit{}
	for _, unit := range result.Snapshot.Units {
		wantUnits[unit.UnitID] = unit
	}
	gotUnits := map[string]progressPayload{}
	missions := 0
	// The batch holds two mission events, which are forwarded after the
	// progress.updated frames.
	for len(gotUnits) < len(wantUnits) || missions < 2 {
		var frame struct {
			Type  string `json:"type"`
			Event struct {
				Type    string          `json:"type"`
				Payload json.RawMessage `json:"payload"`
			} `json:"event"`
		}
		raw := readText(t, second)
		if err := json.Unmarshal([]byte(raw), &frame); err != nil || frame.Type != "event" {
			t.Fatalf("second session: frame %s is not an event frame (%v)", raw, err)
		}
		switch frame.Event.Type {
		case "progress.updated":
			var payload progressPayload
			if err := json.Unmarshal(frame.Event.Payload, &payload); err != nil {
				t.Fatalf("progress.updated payload %s: %v", frame.Event.Payload, err)
			}
			if _, seen := gotUnits[payload.UnitID]; seen {
				t.Errorf("progress.updated for %s was sent twice", payload.UnitID)
			}
			gotUnits[payload.UnitID] = payload
		case "mission.started", "mission.completed":
			missions++
		default:
			t.Fatalf("second session: unexpected event %s", raw)
		}
	}
	for unitID, want := range wantUnits {
		got, ok := gotUnits[unitID]
		if !ok {
			t.Errorf("no progress.updated for %s", unitID)
			continue
		}
		if got.DomainID != want.DomainID || got.Kind != want.Kind || got.Status != want.Status || !equalScore(got.Score, want.Score) {
			t.Errorf("progress.updated for %s = %+v, want the snapshot state %+v", unitID, got, want)
		}
	}
	for unitID := range gotUnits {
		if _, ok := wantUnits[unitID]; !ok {
			t.Errorf("progress.updated for %s, which is not in the snapshot", unitID)
		}
	}

	// GET /me/progress returns the snapshot the ingest reported.
	read := api.do(http.MethodGet, "/api/v1/me/progress", token, nil)
	if read.status != http.StatusOK {
		t.Fatalf("GET /me/progress = %d %s", read.status, read.body)
	}
	if !equalJSON(t, read.body, result.Snapshot.raw) {
		t.Errorf("GET /me/progress =\n  %s\nwant the ingest snapshot\n  %s", read.body, result.Snapshot.raw)
	}

	// Replaying the same batch changes nothing and pushes nothing.
	replayed := api.do(http.MethodPost, "/api/v1/me/events", token, body)
	if replayed.status != http.StatusOK {
		t.Fatalf("replay = %d %s", replayed.status, replayed.body)
	}
	var replay ingestResult
	if err := json.Unmarshal(replayed.body, &replay); err != nil {
		t.Fatalf("replay body %s: %v", replayed.body, err)
	}
	if replay.Accepted != 0 || replay.Duplicates != len(batch) {
		t.Errorf("replay accepted %d, duplicates %d; want 0 and %d", replay.Accepted, replay.Duplicates, len(batch))
	}
	if !equalJSON(t, replay.Snapshot.raw, result.Snapshot.raw) {
		t.Errorf("replay snapshot =\n  %s\nwant\n  %s", replay.Snapshot.raw, result.Snapshot.raw)
	}
	quiet, cancelQuiet := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancelQuiet()
	if _, data, err := second.Read(quiet); err == nil {
		t.Errorf("the replay pushed a frame: %s", data)
	}
}

type snapshotUnit struct {
	UnitID   string `json:"unitId"`
	DomainID string `json:"domainId"`
	Kind     string `json:"kind"`
	Status   string `json:"status"`
	Score    *int   `json:"score"`
}

type progressPayload struct {
	UnitID   string `json:"unitId"`
	DomainID string `json:"domainId"`
	Kind     string `json:"kind"`
	Status   string `json:"status"`
	Score    *int   `json:"score"`
}

// snapshot keeps its raw JSON next to the decoded units.
type snapshot struct {
	Units []snapshotUnit
	raw   json.RawMessage
}

func (s *snapshot) UnmarshalJSON(data []byte) error {
	var decoded struct {
		Units []snapshotUnit `json:"units"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	s.Units = decoded.Units
	s.raw = append(json.RawMessage(nil), data...)
	return nil
}

type ingestResult struct {
	Accepted   int      `json:"accepted"`
	Duplicates int      `json:"duplicates"`
	Snapshot   snapshot `json:"snapshot"`
}

func equalScore(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// equalJSON compares two JSON documents by value.
func equalJSON(t *testing.T, a, b []byte) bool {
	t.Helper()
	var left, right any
	if err := json.Unmarshal(a, &left); err != nil {
		t.Fatalf("decode %s: %v", a, err)
	}
	if err := json.Unmarshal(b, &right); err != nil {
		t.Fatalf("decode %s: %v", b, err)
	}
	l, _ := json.Marshal(left)
	r, _ := json.Marshal(right)
	return string(l) == string(r)
}
