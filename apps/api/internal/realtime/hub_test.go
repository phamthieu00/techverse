package realtime

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
)

func quietLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

// envelope builds a small mission.started envelope whose mission id is label.
func envelope(label string) events.Envelope {
	return events.Envelope{
		ID:         uuid.New(),
		Type:       events.TypeMissionStarted,
		OccurredAt: apitime.New(time.Date(2026, 1, 15, 10, 6, 0, 0, time.UTC)),
		Payload:    json.RawMessage(`{"missionId":"` + label + `"}`),
	}
}

// queued drains what is currently queued for a client, without waiting.
func queued(client *Client) [][]byte {
	var frames [][]byte
	for {
		select {
		case frame := <-client.Frames():
			frames = append(frames, frame)
		default:
			return frames
		}
	}
}

func isDone(client *Client) bool {
	select {
	case <-client.Done():
		return true
	default:
		return false
	}
}

func mustRegister(t *testing.T, hub *Hub, profileID uuid.UUID) *Client {
	t.Helper()
	client, err := hub.Register(profileID)
	if err != nil {
		t.Fatalf("Register: %v", err)
	}
	return client
}

func TestPublishReachesEverySessionOfTheProfileOnly(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	alice, bob := uuid.New(), uuid.New()
	laptop := mustRegister(t, hub, alice)
	phone := mustRegister(t, hub, alice)
	stranger := mustRegister(t, hub, bob)

	first, second := envelope("first"), envelope("second")
	hub.Publish(alice, []events.Envelope{first, second})

	for name, client := range map[string]*Client{"laptop": laptop, "phone": phone} {
		frames := queued(client)
		if len(frames) != 2 {
			t.Fatalf("%s received %d frames, want 2", name, len(frames))
		}
		for i, want := range []events.Envelope{first, second} {
			wantJSON, err := json.Marshal(want)
			if err != nil {
				t.Fatalf("Marshal: %v", err)
			}
			if expected := `{"type":"event","event":` + string(wantJSON) + `}`; string(frames[i]) != expected {
				t.Errorf("%s frame %d =\n  %s\nwant\n  %s", name, i, frames[i], expected)
			}
		}
	}
	if frames := queued(stranger); len(frames) != 0 {
		t.Errorf("another profile received %d frames", len(frames))
	}

	// Publishing nothing, or to a profile with no sessions, is harmless.
	hub.Publish(alice, nil)
	hub.Publish(uuid.New(), []events.Envelope{first})
	if frames := queued(laptop); len(frames) != 0 {
		t.Errorf("an empty publish queued %d frames", len(frames))
	}
}

func TestFrameShape(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	profileID := uuid.New()
	client := mustRegister(t, hub, profileID)

	sent := events.Envelope{
		ID:         uuid.MustParse("5f0c1f0e-5a8e-4a43-9d0a-3a1f4b6c7d8e"),
		Type:       events.TypeProgressUpdated,
		OccurredAt: apitime.New(time.Date(2026, 1, 15, 10, 0, 0, 0, time.UTC)),
		Payload:    json.RawMessage(`{"unitId":"networking.tcp-castle.lab","domainId":"networking","kind":"lab","status":"completed"}`),
	}
	hub.Publish(profileID, []events.Envelope{sent})

	frames := queued(client)
	if len(frames) != 1 {
		t.Fatalf("frames = %d, want 1", len(frames))
	}
	want := `{"type":"event","event":{"id":"5f0c1f0e-5a8e-4a43-9d0a-3a1f4b6c7d8e","type":"progress.updated",` +
		`"occurredAt":"2026-01-15T10:00:00.000Z","payload":{"unitId":"networking.tcp-castle.lab","domainId":"networking","kind":"lab","status":"completed"}}}`
	if string(frames[0]) != want {
		t.Errorf("frame =\n  %s\nwant\n  %s", frames[0], want)
	}
}

func TestPublishPreferencesReachesTheProfileOnly(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	alice, bob := uuid.New(), uuid.New()
	laptop := mustRegister(t, hub, alice)
	phone := mustRegister(t, hub, alice)
	stranger := mustRegister(t, hub, bob)

	hub.PublishPreferences(alice, "vi", "on")

	want := `{"type":"preferences","preferences":{"locale":"vi","reducedMotion":"on"}}`
	for name, client := range map[string]*Client{"laptop": laptop, "phone": phone} {
		frames := queued(client)
		if len(frames) != 1 || string(frames[0]) != want {
			t.Errorf("%s received %q, want one frame %s", name, frames, want)
		}
	}
	if frames := queued(stranger); len(frames) != 0 {
		t.Errorf("another profile received %d frames", len(frames))
	}
}

func TestSlowClientIsDroppedAndOthersKeepReceiving(t *testing.T) {
	t.Parallel()

	const buffer = 4
	hub := NewHub(DefaultMaxConnectionsPerProfile, buffer, quietLogger())
	profileID := uuid.New()
	slow := mustRegister(t, hub, profileID)
	healthy := mustRegister(t, hub, profileID)

	// Fill both buffers; only the healthy client reads.
	received := 0
	for i := range buffer {
		hub.Publish(profileID, []events.Envelope{envelope("fill")})
		received += len(queued(healthy))
		if isDone(slow) {
			t.Fatalf("the slow client was dropped after %d frames, but its buffer holds %d", i+1, buffer)
		}
	}
	if slow.Reason() != DropNone {
		t.Errorf("Reason = %v before the drop", slow.Reason())
	}

	// One more frame does not fit in the slow client's buffer.
	hub.Publish(profileID, []events.Envelope{envelope("overflow")})
	received += len(queued(healthy))

	if !isDone(slow) {
		t.Fatal("the slow client was not dropped when its buffer overflowed")
	}
	if slow.Reason() != DropSlow {
		t.Errorf("Reason = %v, want DropSlow", slow.Reason())
	}
	if isDone(healthy) {
		t.Error("the healthy client was dropped too")
	}
	if received != buffer+1 {
		t.Errorf("the healthy client received %d frames, want %d", received, buffer+1)
	}
	if got := hub.Connections(profileID); got != 1 {
		t.Errorf("connections = %d, want only the healthy one", got)
	}

	// The dropped client gets nothing further and the hub never blocks.
	before := len(queued(slow))
	hub.Publish(profileID, []events.Envelope{envelope("after")})
	if after := len(queued(slow)); after != 0 {
		t.Errorf("the dropped client received %d more frames (had %d queued)", after, before)
	}
	if got := len(queued(healthy)); got != 1 {
		t.Errorf("the healthy client received %d frames after the drop, want 1", got)
	}
}

func TestBurstLargerThanTheBufferDropsTheClient(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, 3, quietLogger())
	profileID := uuid.New()
	client := mustRegister(t, hub, profileID)

	burst := []events.Envelope{envelope("a"), envelope("b"), envelope("c"), envelope("d"), envelope("e")}
	hub.Publish(profileID, burst)

	if !isDone(client) || client.Reason() != DropSlow {
		t.Fatalf("done = %v, reason = %v; want the client dropped as slow", isDone(client), client.Reason())
	}
	if got := hub.Connections(profileID); got != 0 {
		t.Errorf("connections = %d, want 0", got)
	}
}

func TestConnectionsPerProfileAreCapped(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	profileID := uuid.New()

	clients := make([]*Client, 0, DefaultMaxConnectionsPerProfile)
	for i := range DefaultMaxConnectionsPerProfile {
		client, err := hub.Register(profileID)
		if err != nil {
			t.Fatalf("connection %d: %v", i+1, err)
		}
		clients = append(clients, client)
	}
	if DefaultMaxConnectionsPerProfile != 8 {
		t.Errorf("cap = %d, the contract says 8", DefaultMaxConnectionsPerProfile)
	}
	if _, err := hub.Register(profileID); !errors.Is(err, ErrTooManyConnections) {
		t.Fatalf("error = %v, want ErrTooManyConnections", err)
	}
	if _, err := hub.Register(uuid.New()); err != nil {
		t.Errorf("another profile was refused: %v", err)
	}

	hub.Unregister(clients[0])
	if _, err := hub.Register(profileID); err != nil {
		t.Errorf("after one connection left: %v", err)
	}
	if got := hub.Connections(profileID); got != DefaultMaxConnectionsPerProfile {
		t.Errorf("connections = %d, want %d", got, DefaultMaxConnectionsPerProfile)
	}
}

func TestUnregisterIsIdempotent(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	profileID := uuid.New()
	client := mustRegister(t, hub, profileID)

	hub.Unregister(client)
	hub.Unregister(client)

	if !isDone(client) || client.Reason() != DropUnregistered {
		t.Errorf("done = %v, reason = %v", isDone(client), client.Reason())
	}
	if got := hub.Connections(profileID); got != 0 {
		t.Errorf("connections = %d, want 0", got)
	}
	hub.Publish(profileID, []events.Envelope{envelope("late")})
	if frames := queued(client); len(frames) != 0 {
		t.Errorf("an unregistered client received %d frames", len(frames))
	}
}

func TestUnregisterAfterADropKeepsTheDropReason(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, 1, quietLogger())
	profileID := uuid.New()
	client := mustRegister(t, hub, profileID)

	hub.Publish(profileID, []events.Envelope{envelope("a"), envelope("b")})
	hub.Unregister(client)
	if client.Reason() != DropSlow {
		t.Errorf("Reason = %v, want DropSlow to survive the later Unregister", client.Reason())
	}
}

func TestCloseDropsEveryoneAndRefusesNewSessions(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	alice, bob := uuid.New(), uuid.New()
	clients := []*Client{mustRegister(t, hub, alice), mustRegister(t, hub, alice), mustRegister(t, hub, bob)}

	hub.Close()
	hub.Close()

	for i, client := range clients {
		if !isDone(client) || client.Reason() != DropShutdown {
			t.Errorf("client %d: done = %v, reason = %v; want DropShutdown", i, isDone(client), client.Reason())
		}
	}
	if hub.Connections(alice)+hub.Connections(bob) != 0 {
		t.Error("connections remain after Close")
	}
	if _, err := hub.Register(alice); !errors.Is(err, ErrHubClosed) {
		t.Errorf("error = %v, want ErrHubClosed", err)
	}
	hub.Publish(alice, []events.Envelope{envelope("late")})
	hub.Unregister(clients[0])
}

func TestHubConcurrentUse(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, 16, quietLogger())
	profiles := []uuid.UUID{uuid.New(), uuid.New(), uuid.New()}

	var wg sync.WaitGroup
	for worker := range 12 {
		wg.Go(func() {
			profileID := profiles[worker%len(profiles)]
			for range 200 {
				client, err := hub.Register(profileID)
				if err != nil {
					continue
				}
				hub.Publish(profileID, []events.Envelope{envelope("x")})
				queued(client)
				_ = client.Reason()
				hub.Unregister(client)
			}
		})
	}
	for range 4 {
		wg.Go(func() {
			for range 200 {
				for _, profileID := range profiles {
					hub.Publish(profileID, []events.Envelope{envelope("y"), envelope("z")})
					hub.Connections(profileID)
				}
			}
		})
	}
	wg.Wait()

	hub.Close()
	for _, profileID := range profiles {
		if got := hub.Connections(profileID); got != 0 {
			t.Errorf("connections = %d after everything unregistered", got)
		}
	}
}
