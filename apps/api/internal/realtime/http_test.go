package realtime

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/httpx"
)

const (
	aliceToken = "alice-token"
	bobToken   = "bob-token"
	webOrigin  = "http://localhost:5173"

	testTimeout = 5 * time.Second
)

// realtimeAPI is the handler behind a real HTTP server, with a stub bearer
// authenticator and a manual clock for the ticket store.
type realtimeAPI struct {
	t       *testing.T
	server  *httptest.Server
	handler *Handler
	hub     *Hub
	clock   *fakeClock
	alice   uuid.UUID
	bob     uuid.UUID
}

func newRealtimeAPI(t *testing.T, sendBuffer int, options Options) *realtimeAPI {
	t.Helper()

	api := &realtimeAPI{
		t:     t,
		clock: newFakeClock(),
		alice: uuid.New(),
		bob:   uuid.New(),
	}
	api.hub = NewHub(DefaultMaxConnectionsPerProfile, sendBuffer, quietLogger())
	if options.AllowedOrigins == nil {
		options.AllowedOrigins = []string{webOrigin}
	}
	api.handler = NewHandler(NewTicketStore(DefaultTicketTTL, api.clock.Now), api.hub, quietLogger(), options)

	auth := httpx.RequireBearer(httpx.AuthenticatorFunc(func(_ context.Context, token string) (uuid.UUID, error) {
		switch token {
		case aliceToken:
			return api.alice, nil
		case bobToken:
			return api.bob, nil
		default:
			return uuid.Nil, httpx.ErrUnauthenticated
		}
	}))
	mux := http.NewServeMux()
	api.handler.Register(mux, auth)
	api.server = httptest.NewServer(mux)

	t.Cleanup(func() {
		// Every connection handler must have returned: nothing may leak.
		ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
		defer cancel()
		if err := api.handler.Shutdown(ctx); err != nil {
			t.Errorf("connection handlers were still running at the end of the test: %v", err)
		}
		api.server.Close()
	})
	return api
}

// post sends an authenticated POST and returns the response with its body.
func (api *realtimeAPI) post(path, token string) (*http.Response, []byte) {
	api.t.Helper()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, api.server.URL+path, nil)
	if err != nil {
		api.t.Fatalf("NewRequest: %v", err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := api.server.Client().Do(req)
	if err != nil {
		api.t.Fatalf("POST %s: %v", path, err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		api.t.Fatalf("read body: %v", err)
	}
	return resp, body
}

// ticket obtains a realtime ticket for the profile behind token.
func (api *realtimeAPI) ticket(token string) string {
	api.t.Helper()
	resp, body := api.post("/api/v1/realtime/tickets", token)
	if resp.StatusCode != http.StatusCreated {
		api.t.Fatalf("ticket status = %d, body %s", resp.StatusCode, body)
	}
	var decoded struct {
		Ticket string `json:"ticket"`
	}
	if err := json.Unmarshal(body, &decoded); err != nil || decoded.Ticket == "" {
		api.t.Fatalf("ticket body %s: %v", body, err)
	}
	return decoded.Ticket
}

// dial attempts the WebSocket handshake. On failure it returns the HTTP status
// and the error code of the JSON error envelope.
func (api *realtimeAPI) dial(ticket, origin string) (conn *websocket.Conn, status int, code string) {
	api.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()

	target := "ws" + strings.TrimPrefix(api.server.URL, "http") + "/api/v1/realtime"
	if ticket != "" {
		target += "?ticket=" + ticket
	}
	var options websocket.DialOptions
	if origin != "" {
		options.HTTPHeader = http.Header{"Origin": []string{origin}}
	}
	conn, resp, err := websocket.Dial(ctx, target, &options)
	if err != nil {
		if resp == nil {
			api.t.Fatalf("dial: %v", err)
		}
		defer resp.Body.Close()
		var envelope struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		body, _ := io.ReadAll(resp.Body)
		if err := json.Unmarshal(body, &envelope); err != nil || envelope.Error.Message == "" {
			api.t.Errorf("refused handshake did not carry the error envelope: %s", body)
		}
		return nil, resp.StatusCode, envelope.Error.Code
	}
	api.t.Cleanup(func() { _ = conn.CloseNow() })
	return conn, http.StatusSwitchingProtocols, ""
}

// connect opens a session for the profile behind token and consumes the hello
// frame.
func (api *realtimeAPI) connect(token string) *websocket.Conn {
	api.t.Helper()
	conn, status, code := api.dial(api.ticket(token), webOrigin)
	if conn == nil {
		api.t.Fatalf("handshake refused: %d %s", status, code)
	}
	readFrame(api.t, conn)
	return conn
}

// readFrame reads one text frame.
func readFrame(t *testing.T, conn *websocket.Conn) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	kind, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("read frame: %v", err)
	}
	if kind != websocket.MessageText {
		t.Fatalf("frame type = %v, want text", kind)
	}
	return string(data)
}

// readUntilClosed reads until the connection ends and returns the close status
// (-1 when the connection ended without a close frame).
func readUntilClosed(t *testing.T, conn *websocket.Conn) websocket.StatusCode {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			if ctx.Err() != nil {
				t.Fatalf("the connection was still open after %v", testTimeout)
			}
			return websocket.CloseStatus(err)
		}
	}
}

func eventually(t *testing.T, what string, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(testTimeout)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting until %s", what)
		}
		time.Sleep(time.Millisecond)
	}
}

func eventFrameFor(t *testing.T, envelope events.Envelope) string {
	t.Helper()
	encoded, err := json.Marshal(envelope)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	return `{"type":"event","event":` + string(encoded) + `}`
}

func TestTicketEndpoint(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	t.Run("requires a bearer token", func(t *testing.T) {
		for _, token := range []string{"", "not-a-token"} {
			resp, body := api.post("/api/v1/realtime/tickets", token)
			if resp.StatusCode != http.StatusUnauthorized || !strings.Contains(string(body), `"code":"unauthorized"`) {
				t.Errorf("token %q: status %d, body %s", token, resp.StatusCode, body)
			}
		}
	})

	t.Run("returns the ticket and its expiry", func(t *testing.T) {
		resp, body := api.post("/api/v1/realtime/tickets", aliceToken)
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("status = %d, body %s", resp.StatusCode, body)
		}
		if got := resp.Header.Get("Content-Type"); !strings.HasPrefix(got, "application/json") {
			t.Errorf("Content-Type = %q", got)
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(body, &fields); err != nil {
			t.Fatalf("body %s: %v", body, err)
		}
		if len(fields) != 2 || fields["ticket"] == nil || fields["expiresAt"] == nil {
			t.Fatalf("body = %s, want exactly ticket and expiresAt", body)
		}
		var ticket, expiresAt string
		if err := json.Unmarshal(fields["ticket"], &ticket); err != nil || len(ticket) != 43 {
			t.Errorf("ticket = %s, want 43 base64url characters", fields["ticket"])
		}
		if err := json.Unmarshal(fields["expiresAt"], &expiresAt); err != nil {
			t.Fatalf("expiresAt = %s", fields["expiresAt"])
		}
		if want := "2026-01-15T09:00:30.000Z"; expiresAt != want {
			t.Errorf("expiresAt = %s, want %s (30 s after the clock)", expiresAt, want)
		}
	})

	t.Run("limits unused tickets per profile", func(t *testing.T) {
		var last *http.Response
		var body []byte
		for range maxTicketsPerProfile + 1 {
			last, body = api.post("/api/v1/realtime/tickets", bobToken)
		}
		if last.StatusCode != http.StatusTooManyRequests || !strings.Contains(string(body), `"code":"too_many_tickets"`) {
			t.Errorf("status %d, body %s; want 429 too_many_tickets", last.StatusCode, body)
		}
	})
}

func TestHandshakeRequiresAValidTicket(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	for name, ticket := range map[string]string{
		"missing": "",
		"made up": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
		"a token": aliceToken,
	} {
		if conn, status, code := api.dial(ticket, webOrigin); conn != nil || status != http.StatusUnauthorized || code != "invalid_ticket" {
			t.Errorf("%s ticket: status %d, code %q; want 401 invalid_ticket", name, status, code)
		}
	}

	// A ticket opens exactly one connection.
	ticket := api.ticket(aliceToken)
	if conn, status, code := api.dial(ticket, webOrigin); conn == nil {
		t.Fatalf("first use refused: %d %s", status, code)
	}
	if conn, status, code := api.dial(ticket, webOrigin); conn != nil || status != http.StatusUnauthorized || code != "invalid_ticket" {
		t.Errorf("second use: status %d, code %q; want 401 invalid_ticket", status, code)
	}

	// An expired ticket opens none.
	expired := api.ticket(aliceToken)
	api.clock.Advance(DefaultTicketTTL + time.Second)
	if conn, status, code := api.dial(expired, webOrigin); conn != nil || status != http.StatusUnauthorized || code != "invalid_ticket" {
		t.Errorf("expired ticket: status %d, code %q; want 401 invalid_ticket", status, code)
	}
}

func TestHandshakeChecksTheOrigin(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})
	ownOrigin := api.server.URL

	tests := []struct {
		name    string
		origin  string
		allowed bool
	}{
		{"the web app", webOrigin, true},
		{"the web app, different case", "HTTP://LocalHost:5173", true},
		{"the API's own origin", ownOrigin, true},
		{"no Origin header (not a browser)", "", true},
		{"another site", "https://evil.example", false},
		{"another port", "http://localhost:5174", false},
		{"another scheme", "https://localhost:5173", false},
		{"a suffix lookalike", "http://localhost:5173.evil.example", false},
		{"an opaque origin", "null", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ticket := api.ticket(aliceToken)
			conn, status, code := api.dial(ticket, tt.origin)
			if tt.allowed {
				if conn == nil {
					t.Fatalf("refused: %d %s", status, code)
				}
				_ = conn.Close(websocket.StatusNormalClosure, "")
				return
			}
			if conn != nil || status != http.StatusForbidden || code != "origin_not_allowed" {
				t.Fatalf("status %d, code %q; want 403 origin_not_allowed", status, code)
			}
			// The refused attempt still used the ticket up.
			if conn, status, code := api.dial(ticket, webOrigin); conn != nil || status != http.StatusUnauthorized {
				t.Errorf("the ticket survived a refused handshake: %d %s", status, code)
			}
		})
	}
}

func TestSessionReceivesHelloThenItsProfilesEvents(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	conn, status, code := api.dial(api.ticket(aliceToken), webOrigin)
	if conn == nil {
		t.Fatalf("handshake refused: %d %s", status, code)
	}
	if got, want := readFrame(t, conn), `{"type":"hello","profileId":"`+api.alice.String()+`"}`; got != want {
		t.Fatalf("first frame = %s, want %s", got, want)
	}
	second := api.connect(aliceToken)
	bobs := api.connect(bobToken)

	forBob := envelope("for-bob")
	first, last := envelope("first"), envelope("last")
	api.hub.Publish(api.bob, []events.Envelope{forBob})
	api.hub.Publish(api.alice, []events.Envelope{first, last})

	for name, session := range map[string]*websocket.Conn{"first session": conn, "second session": second} {
		for _, want := range []events.Envelope{first, last} {
			if got := readFrame(t, session); got != eventFrameFor(t, want) {
				t.Errorf("%s received\n  %s\nwant\n  %s", name, got, eventFrameFor(t, want))
			}
		}
	}
	if got := readFrame(t, bobs); got != eventFrameFor(t, forBob) {
		t.Errorf("bob received\n  %s\nwant\n  %s", got, eventFrameFor(t, forBob))
	}
}

func TestClientFramesAreIgnored(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})
	conn := api.connect(aliceToken)

	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"event","event":{"type":"lesson.completed"}}`)); err != nil {
		t.Fatalf("write text: %v", err)
	}
	if err := conn.Write(ctx, websocket.MessageBinary, []byte{0, 1, 2, 3}); err != nil {
		t.Fatalf("write binary: %v", err)
	}

	sent := envelope("still-here")
	api.hub.Publish(api.alice, []events.Envelope{sent})
	if got := readFrame(t, conn); got != eventFrameFor(t, sent) {
		t.Errorf("after sending frames the client received %s", got)
	}
	if got := api.hub.Connections(api.alice); got != 1 {
		t.Errorf("connections = %d, want the session to stay open", got)
	}
}

func TestOversizedClientFrameClosesTheConnection(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})
	conn := api.connect(aliceToken)

	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	if err := conn.Write(ctx, websocket.MessageText, []byte(strings.Repeat("x", 4*maxClientFrameBytes))); err != nil {
		t.Fatalf("write: %v", err)
	}
	if status := readUntilClosed(t, conn); status != websocket.StatusMessageTooBig {
		t.Errorf("close status = %v, want StatusMessageTooBig", status)
	}
	eventually(t, "the session is unregistered", func() bool { return api.hub.Connections(api.alice) == 0 })
}

func TestClientDisconnectFreesTheSession(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	polite := api.connect(aliceToken)
	abrupt := api.connect(aliceToken)
	if got := api.hub.Connections(api.alice); got != 2 {
		t.Fatalf("connections = %d, want 2", got)
	}

	if err := polite.Close(websocket.StatusNormalClosure, "bye"); err != nil {
		t.Errorf("close handshake: %v", err)
	}
	eventually(t, "the closed session is unregistered", func() bool { return api.hub.Connections(api.alice) == 1 })

	_ = abrupt.CloseNow()
	eventually(t, "the vanished session is unregistered", func() bool { return api.hub.Connections(api.alice) == 0 })
}

func TestConnectionsPerProfileAreCappedOverHTTP(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	sessions := make([]*websocket.Conn, 0, DefaultMaxConnectionsPerProfile)
	for range DefaultMaxConnectionsPerProfile {
		sessions = append(sessions, api.connect(aliceToken))
	}
	if conn, status, code := api.dial(api.ticket(aliceToken), webOrigin); conn != nil || status != http.StatusTooManyRequests || code != "too_many_connections" {
		t.Fatalf("ninth session: status %d, code %q; want 429 too_many_connections", status, code)
	}
	// Another profile is unaffected.
	api.connect(bobToken)

	if err := sessions[0].Close(websocket.StatusNormalClosure, ""); err != nil {
		t.Errorf("close: %v", err)
	}
	eventually(t, "a slot is free", func() bool {
		return api.hub.Connections(api.alice) == DefaultMaxConnectionsPerProfile-1
	})
	if conn, status, code := api.dial(api.ticket(aliceToken), webOrigin); conn == nil {
		t.Errorf("after one session left: %d %s", status, code)
	}
}

func TestSlowClientIsDisconnected(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, 2, Options{})
	slow := api.connect(aliceToken)

	// Far more frames than the two-frame queue holds, queued in one go.
	burst := make([]events.Envelope, 2000)
	for i := range burst {
		burst[i] = envelope("burst")
	}
	api.hub.Publish(api.alice, burst)

	if status := readUntilClosed(t, slow); status != websocket.StatusPolicyViolation {
		t.Errorf("close status = %v, want StatusPolicyViolation", status)
	}
	if got := api.hub.Connections(api.alice); got != 0 {
		t.Errorf("connections = %d, want 0", got)
	}
}

func TestUnresponsiveClientIsDropped(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{PingInterval: 10 * time.Millisecond, PongTimeout: 100 * time.Millisecond})

	// This client never reads again, so it never answers a ping.
	api.connect(aliceToken)
	if got := api.hub.Connections(api.alice); got != 1 {
		t.Fatalf("connections = %d, want 1", got)
	}
	eventually(t, "the silent session is dropped", func() bool { return api.hub.Connections(api.alice) == 0 })
}

func TestResponsiveClientSurvivesPings(t *testing.T) {
	t.Parallel()
	const pingInterval = 5 * time.Millisecond
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{PingInterval: pingInterval, PongTimeout: 2 * time.Second})
	conn := api.connect(aliceToken)

	// While the client waits in Read it answers pings. Had it missed one, the
	// server would have dropped it long before the event is published.
	sent := envelope("after-pings")
	timer := time.AfterFunc(40*pingInterval, func() { api.hub.Publish(api.alice, []events.Envelope{sent}) })
	defer timer.Stop()

	if got := readFrame(t, conn); got != eventFrameFor(t, sent) {
		t.Errorf("received %s", got)
	}
	if got := api.hub.Connections(api.alice); got != 1 {
		t.Errorf("connections = %d, want 1", got)
	}
}

func TestShutdownClosesSessionsAndRefusesNewOnes(t *testing.T) {
	t.Parallel()
	api := newRealtimeAPI(t, DefaultSendBuffer, Options{})

	sessions := []*websocket.Conn{api.connect(aliceToken), api.connect(aliceToken), api.connect(bobToken)}
	spare := api.ticket(aliceToken)

	finished := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
		defer cancel()
		finished <- api.handler.Shutdown(ctx)
	}()

	for i, session := range sessions {
		if status := readUntilClosed(t, session); status != websocket.StatusGoingAway {
			t.Errorf("session %d: close status = %v, want StatusGoingAway", i, status)
		}
	}
	select {
	case err := <-finished:
		if err != nil {
			t.Fatalf("Shutdown: %v", err)
		}
	case <-time.After(testTimeout):
		t.Fatal("Shutdown did not return")
	}

	if got := api.hub.Connections(api.alice) + api.hub.Connections(api.bob); got != 0 {
		t.Errorf("connections = %d after shutdown", got)
	}
	if conn, status, code := api.dial(spare, webOrigin); conn != nil || status != http.StatusServiceUnavailable || code != "shutting_down" {
		t.Errorf("handshake during shutdown: status %d, code %q; want 503 shutting_down", status, code)
	}
}

func TestShutdownGivesUpWhenItsContextEnds(t *testing.T) {
	t.Parallel()

	hub := NewHub(DefaultMaxConnectionsPerProfile, DefaultSendBuffer, quietLogger())
	handler := NewHandler(NewTicketStore(DefaultTicketTTL, time.Now), hub, quietLogger(), Options{})

	// A handler that has not returned yet.
	if !handler.begin() {
		t.Fatal("begin refused before shutdown")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := handler.Shutdown(ctx); err == nil {
		t.Fatal("Shutdown returned nil while a connection handler was still running")
	}
	if handler.begin() {
		t.Error("begin succeeded after shutdown started")
	}

	handler.connections.Done()
	if err := handler.Shutdown(context.Background()); err != nil {
		t.Errorf("Shutdown after the handler returned: %v", err)
	}
}
