package realtime

import (
	"encoding/json"
	"errors"
	"log/slog"
	"sync"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
)

const (
	// DefaultMaxConnectionsPerProfile caps the live sessions of one profile.
	DefaultMaxConnectionsPerProfile = 8
	// DefaultSendBuffer is the number of frames queued per connection before
	// the connection counts as too slow. One batch produces at most
	// events.MaxBatchSize frames, so this leaves room for two full batches.
	DefaultSendBuffer = 256
)

// Errors returned by Hub.Register.
var (
	ErrTooManyConnections = errors.New("too many connections for this profile")
	ErrHubClosed          = errors.New("realtime hub is closed")
)

// DropReason says why a client stopped receiving frames.
type DropReason int

// Drop reasons.
const (
	// DropNone: the client is still registered.
	DropNone DropReason = iota
	// DropUnregistered: the connection ended and removed itself.
	DropUnregistered
	// DropSlow: the client's send buffer was full.
	DropSlow
	// DropShutdown: the hub was closed.
	DropShutdown
)

// Client is one live session's queue of outgoing frames.
type Client struct {
	profileID uuid.UUID
	frames    chan []byte
	done      chan struct{}
	// reason is written once, under the hub lock, before done is closed.
	reason DropReason
}

// Frames is the queue the connection writer drains.
func (c *Client) Frames() <-chan []byte {
	return c.frames
}

// Done is closed when the hub stops delivering to this client.
func (c *Client) Done() <-chan struct{} {
	return c.done
}

// Reason reports why the client was dropped. It is only meaningful after Done
// is closed.
func (c *Client) Reason() DropReason {
	select {
	case <-c.done:
		return c.reason
	default:
		return DropNone
	}
}

// Hub fans events out to the live sessions of each profile. It never blocks on
// a session: a client that cannot keep up is dropped.
type Hub struct {
	maxPerProfile int
	sendBuffer    int
	logger        *slog.Logger

	mu      sync.Mutex
	closed  bool
	clients map[uuid.UUID]map[*Client]struct{}
}

// NewHub returns an empty hub.
func NewHub(maxPerProfile, sendBuffer int, logger *slog.Logger) *Hub {
	return &Hub{
		maxPerProfile: maxPerProfile,
		sendBuffer:    sendBuffer,
		logger:        logger,
		clients:       make(map[uuid.UUID]map[*Client]struct{}),
	}
}

// Register adds a session for profileID. It fails with ErrTooManyConnections
// when the profile is at its cap and with ErrHubClosed after Close.
func (h *Hub) Register(profileID uuid.UUID) (*Client, error) {
	h.mu.Lock()
	defer h.mu.Unlock()

	if h.closed {
		return nil, ErrHubClosed
	}
	if len(h.clients[profileID]) >= h.maxPerProfile {
		return nil, ErrTooManyConnections
	}
	client := &Client{
		profileID: profileID,
		frames:    make(chan []byte, h.sendBuffer),
		done:      make(chan struct{}),
	}
	if h.clients[profileID] == nil {
		h.clients[profileID] = make(map[*Client]struct{})
	}
	h.clients[profileID][client] = struct{}{}
	return client, nil
}

// Unregister removes a session. It is safe to call more than once and after
// the hub dropped the client itself.
func (h *Hub) Unregister(client *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.dropLocked(client, DropUnregistered)
}

// Publish queues the envelopes for every live session of profileID. It
// implements progress.Publisher.
func (h *Hub) Publish(profileID uuid.UUID, envelopes []events.Envelope) {
	frames := make([][]byte, 0, len(envelopes))
	for _, envelope := range envelopes {
		frame, err := json.Marshal(eventFrame{Type: frameEvent, Event: envelope})
		if err != nil {
			h.logger.Error("encode realtime frame", "error", err.Error(), "event_type", string(envelope.Type))
			continue
		}
		frames = append(frames, frame)
	}
	h.fanOut(profileID, frames)
}

// PublishPreferences tells every live session of profileID that its
// preferences changed, carrying the values so no extra request is needed. The
// session that made the change receives it too and finds nothing to apply.
func (h *Hub) PublishPreferences(profileID uuid.UUID, locale, reducedMotion string) {
	frame, err := json.Marshal(preferencesFrame{
		Type:        framePreferences,
		Preferences: preferencesBody{Locale: locale, ReducedMotion: reducedMotion},
	})
	if err != nil {
		h.logger.Error("encode realtime frame", "error", err.Error(), "frame_type", framePreferences)
		return
	}
	h.fanOut(profileID, [][]byte{frame})
}

// fanOut queues frames for every live session of profileID, dropping any
// session that has no room.
func (h *Hub) fanOut(profileID uuid.UUID, frames [][]byte) {
	if len(frames) == 0 {
		return
	}

	h.mu.Lock()
	defer h.mu.Unlock()

	for client := range h.clients[profileID] {
		for _, frame := range frames {
			if !offer(client, frame) {
				h.logger.Warn("dropping slow realtime client", "profile_id", profileID.String())
				h.dropLocked(client, DropSlow)
				break
			}
		}
	}
}

// Close drops every session and refuses new ones.
func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()

	h.closed = true
	for _, clients := range h.clients {
		for client := range clients {
			h.dropLocked(client, DropShutdown)
		}
	}
}

// Connections reports how many live sessions profileID has.
func (h *Hub) Connections(profileID uuid.UUID) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients[profileID])
}

// offer queues a frame without blocking and reports whether there was room.
func offer(client *Client, frame []byte) bool {
	select {
	case client.frames <- frame:
		return true
	default:
		return false
	}
}

// dropLocked removes a client that is still registered and signals its
// writer. The frames channel is never closed, so a late send cannot panic.
func (h *Hub) dropLocked(client *Client, reason DropReason) {
	clients := h.clients[client.profileID]
	if _, registered := clients[client]; !registered {
		return
	}
	delete(clients, client)
	if len(clients) == 0 {
		delete(h.clients, client.profileID)
	}
	client.reason = reason
	close(client.done)
}
