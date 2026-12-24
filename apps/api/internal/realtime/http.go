package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
	"techverse/apps/api/internal/platform/httpx"
)

// Frame types sent to clients.
const (
	frameHello       = "hello"
	frameEvent       = "event"
	framePreferences = "preferences"
)

// maxClientFrameBytes bounds what a client may send. Client frames carry no
// meaning; a larger one closes the connection.
const maxClientFrameBytes = 4 << 10

// helloFrame is the first frame of every connection.
type helloFrame struct {
	Type      string    `json:"type"`
	ProfileID uuid.UUID `json:"profileId"`
}

// eventFrame carries one event envelope.
type eventFrame struct {
	Type  string          `json:"type"`
	Event events.Envelope `json:"event"`
}

// preferencesFrame carries a profile's preferences after they changed.
type preferencesFrame struct {
	Type        string          `json:"type"`
	Preferences preferencesBody `json:"preferences"`
}

// preferencesBody mirrors profile.Preferences without importing that package.
type preferencesBody struct {
	Locale        string `json:"locale"`
	ReducedMotion string `json:"reducedMotion"`
}

type ticketResponse struct {
	Ticket    string       `json:"ticket"`
	ExpiresAt apitime.Time `json:"expiresAt"`
}

// Options tune the WebSocket endpoint. Zero values select the defaults.
type Options struct {
	// AllowedOrigins are the browser origins, besides the API's own, that may
	// connect: lowercase "scheme://host[:port]".
	AllowedOrigins []string
	// PingInterval is the time between keep-alive pings.
	PingInterval time.Duration
	// PongTimeout is how long a client has to answer a ping.
	PongTimeout time.Duration
	// WriteTimeout is how long one frame may take to write.
	WriteTimeout time.Duration
}

// Handler exposes the ticket endpoint and the WebSocket endpoint.
type Handler struct {
	tickets        *TicketStore
	hub            *Hub
	logger         *slog.Logger
	allowedOrigins map[string]bool
	pingInterval   time.Duration
	pongTimeout    time.Duration
	writeTimeout   time.Duration

	mu       sync.Mutex
	stopping bool
	// connections counts the handlers that own an upgraded connection.
	connections sync.WaitGroup
}

// NewHandler returns the HTTP handler.
func NewHandler(tickets *TicketStore, hub *Hub, logger *slog.Logger, options Options) *Handler {
	h := &Handler{
		tickets:        tickets,
		hub:            hub,
		logger:         logger,
		allowedOrigins: make(map[string]bool, len(options.AllowedOrigins)),
		pingInterval:   options.PingInterval,
		pongTimeout:    options.PongTimeout,
		writeTimeout:   options.WriteTimeout,
	}
	for _, origin := range options.AllowedOrigins {
		h.allowedOrigins[strings.ToLower(origin)] = true
	}
	if h.pingInterval <= 0 {
		h.pingInterval = 25 * time.Second
	}
	if h.pongTimeout <= 0 {
		h.pongTimeout = 10 * time.Second
	}
	if h.writeTimeout <= 0 {
		h.writeTimeout = 10 * time.Second
	}
	return h
}

// Register adds the routes to mux. auth protects the ticket endpoint; the
// WebSocket endpoint is authenticated by the ticket itself.
func (h *Handler) Register(mux *http.ServeMux, auth httpx.Middleware) {
	mux.Handle("POST /api/v1/realtime/tickets", auth(httpx.Authenticated(h.issueTicket)))
	mux.HandleFunc("GET /api/v1/realtime", h.connect)
}

// Shutdown closes every connection with "going away" and waits for their
// handlers to return, or for ctx to end.
func (h *Handler) Shutdown(ctx context.Context) error {
	h.mu.Lock()
	h.stopping = true
	h.mu.Unlock()

	h.hub.Close()

	finished := make(chan struct{})
	go func() {
		h.connections.Wait()
		close(finished)
	}()
	select {
	case <-finished:
		return nil
	case <-ctx.Done():
		return fmt.Errorf("wait for realtime connections to close: %w", ctx.Err())
	}
}

func (h *Handler) issueTicket(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	text, expiresAt, err := h.tickets.Issue(profileID)
	if errors.Is(err, ErrTooManyTickets) {
		httpx.Fail(w, r, httpx.NewError(http.StatusTooManyRequests, "too_many_tickets",
			"too many unused realtime tickets; use one or wait for them to expire"))
		return
	}
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, ticketResponse{Ticket: text, ExpiresAt: apitime.New(expiresAt)})
}

func (h *Handler) connect(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.tickets.Consume(r.URL.Query().Get("ticket"))
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "invalid_ticket", "the ticket is missing, expired or already used")
		return
	}
	if !h.originAllowed(r) {
		httpx.WriteError(w, http.StatusForbidden, "origin_not_allowed", "this origin may not open a realtime connection")
		return
	}
	if !h.begin() {
		httpx.WriteError(w, http.StatusServiceUnavailable, "shutting_down", "the server is shutting down")
		return
	}
	defer h.connections.Done()

	client, err := h.hub.Register(profileID)
	switch {
	case errors.Is(err, ErrTooManyConnections):
		httpx.WriteError(w, http.StatusTooManyRequests, "too_many_connections", "this profile has too many realtime connections")
		return
	case err != nil:
		httpx.WriteError(w, http.StatusServiceUnavailable, "shutting_down", "the server is shutting down")
		return
	}
	defer h.hub.Unregister(client)

	// The Origin header was checked above against ALLOWED_ORIGINS, so the
	// library's own (pattern-based) origin check is switched off.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		// Accept has already answered the request.
		h.logger.Debug("websocket upgrade failed", "error", err.Error())
		return
	}
	h.serve(conn, client)
}

// begin registers a connection handler unless the server is stopping. Doing
// the WaitGroup.Add under the same lock as the stopping flag guarantees that
// Shutdown waits for every handler that got past this point.
func (h *Handler) begin() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.stopping {
		return false
	}
	h.connections.Add(1)
	return true
}

// originAllowed implements the cross-site check for the WebSocket handshake.
// Requests without an Origin header do not come from a browser page. A browser
// origin must be the API's own host or be listed in ALLOWED_ORIGINS.
func (h *Handler) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	parsed, err := url.Parse(origin)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return false
	}
	if strings.EqualFold(parsed.Host, r.Host) {
		return true
	}
	return h.allowedOrigins[strings.ToLower(parsed.Scheme+"://"+parsed.Host)]
}

// serve owns an upgraded connection until it ends.
func (h *Handler) serve(conn *websocket.Conn, client *Client) {
	conn.SetReadLimit(maxClientFrameBytes)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	// The reader discards client frames. It has to run for pings, pongs and
	// close frames to be processed, and it is how a vanished peer is noticed.
	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		defer cancel()
		for {
			if _, _, err := conn.Read(ctx); err != nil {
				return
			}
		}
	}()

	status, reason := h.write(ctx, conn, client)
	if status == 0 {
		// The peer is gone or unresponsive: no close handshake to attempt.
		_ = conn.CloseNow()
	} else {
		// Close's error only says the peer did not complete the handshake.
		_ = conn.Close(status, reason)
	}
	cancel()
	<-readerDone
}

// write sends the hello frame and then every queued frame, with periodic
// pings. It returns the close status to send, or 0 when the connection is
// already unusable.
func (h *Handler) write(ctx context.Context, conn *websocket.Conn, client *Client) (websocket.StatusCode, string) {
	hello, err := json.Marshal(helloFrame{Type: frameHello, ProfileID: client.profileID})
	if err != nil {
		h.logger.Error("encode hello frame", "error", err.Error())
		return websocket.StatusInternalError, "internal error"
	}
	if err := h.writeFrame(ctx, conn, hello); err != nil {
		return 0, ""
	}

	ping := time.NewTicker(h.pingInterval)
	defer ping.Stop()

	for {
		select {
		case <-ctx.Done():
			return 0, ""
		case <-client.Done():
			switch client.Reason() {
			case DropSlow:
				return websocket.StatusPolicyViolation, "client too slow"
			case DropShutdown:
				return websocket.StatusGoingAway, "server shutting down"
			default:
				return websocket.StatusNormalClosure, ""
			}
		case frame := <-client.Frames():
			if err := h.writeFrame(ctx, conn, frame); err != nil {
				return 0, ""
			}
		case <-ping.C:
			pingCtx, cancelPing := context.WithTimeout(ctx, h.pongTimeout)
			err := conn.Ping(pingCtx)
			cancelPing()
			if err != nil {
				return 0, ""
			}
		}
	}
}

func (h *Handler) writeFrame(ctx context.Context, conn *websocket.Conn, frame []byte) error {
	writeCtx, cancel := context.WithTimeout(ctx, h.writeTimeout)
	defer cancel()
	return conn.Write(writeCtx, websocket.MessageText, frame)
}
