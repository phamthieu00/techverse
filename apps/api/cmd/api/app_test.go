package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/config"
	"techverse/apps/api/internal/platform/httpx"
	"techverse/apps/api/internal/profile"
	"techverse/apps/api/internal/progress"
)

const (
	webOrigin   = "http://localhost:5173"
	testTimeout = 10 * time.Second
)

// memoryProfiles is a profile.Store kept in memory.
type memoryProfiles struct {
	mu          sync.Mutex
	profiles    map[uuid.UUID]profile.Profile
	credentials map[string]profile.Credential
	preferences map[uuid.UUID]profile.Preferences
}

func newMemoryProfiles() *memoryProfiles {
	return &memoryProfiles{
		profiles:    map[uuid.UUID]profile.Profile{},
		credentials: map[string]profile.Credential{},
		preferences: map[uuid.UUID]profile.Preferences{},
	}
}

func (s *memoryProfiles) Create(_ context.Context, created profile.Profile, tokenHash []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.profiles[created.ID] = created
	s.credentials[string(tokenHash)] = profile.Credential{
		ProfileID:  created.ID,
		TokenHash:  bytes.Clone(tokenHash),
		LastSeenAt: created.CreatedAt.Time,
	}
	return nil
}

func (s *memoryProfiles) FindByTokenHash(_ context.Context, tokenHash []byte) (profile.Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	credential, ok := s.credentials[string(tokenHash)]
	if !ok {
		return profile.Credential{}, profile.ErrNotFound
	}
	return credential, nil
}

func (s *memoryProfiles) Touch(context.Context, uuid.UUID, time.Time) error {
	return nil
}

func (s *memoryProfiles) Get(_ context.Context, id uuid.UUID) (profile.Profile, *profile.Preferences, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	found, ok := s.profiles[id]
	if !ok {
		return profile.Profile{}, nil, profile.ErrNotFound
	}
	if saved, ok := s.preferences[id]; ok {
		return found, &saved, nil
	}
	return found, nil, nil
}

func (s *memoryProfiles) SavePreferences(_ context.Context, id uuid.UUID, preferences profile.Preferences, _ time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.profiles[id]; !ok {
		return profile.ErrNotFound
	}
	s.preferences[id] = preferences
	return nil
}

// noProgress is a progress.Store for profiles that have learned nothing. The
// projection rules have their own tests; here only the wiring matters.
type noProgress struct {
	createdAt time.Time
}

func (s noProgress) Apply(_ context.Context, _ uuid.UUID, batch []events.Learning, _ time.Time) (progress.Applied, error) {
	return progress.Applied{Inserted: batch, Snapshot: progress.NewSnapshot(s.createdAt, nil, nil, nil)}, nil
}

func (s noProgress) Snapshot(context.Context, uuid.UUID) (progress.Snapshot, error) {
	return progress.NewSnapshot(s.createdAt, nil, nil, nil), nil
}

func (s noProgress) Reset(context.Context, uuid.UUID) error {
	return nil
}

func (s noProgress) History(context.Context, uuid.UUID, *time.Time, int) (progress.HistoryPage, error) {
	return progress.HistoryPage{Events: []events.Envelope{}}, nil
}

// database is a pinger with a fixed answer.
type database struct {
	err error
}

func (d database) Ping(context.Context) error {
	return d.err
}

// syncBuffer is a bytes.Buffer that the server may write while a test reads.
type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

var fixedNow = time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC)

func testConfig() config.Config {
	return config.Config{
		Addr:           "127.0.0.1:0",
		DatabaseURL:    "postgres://unused",
		AllowedOrigins: []string{webOrigin},
		LogLevel:       slog.LevelDebug,
	}
}

func stubDependencies(databaseErr error) dependencies {
	return dependencies{
		profiles: newMemoryProfiles(),
		progress: noProgress{createdAt: fixedNow},
		database: database{err: databaseErr},
	}
}

// wired is the complete application behind a test HTTP server.
type wired struct {
	t      *testing.T
	base   string
	client *http.Client
	logs   *syncBuffer
}

// newWired serves the application built by newApp, with a frozen clock.
func newWired(t *testing.T, deps dependencies) *wired {
	t.Helper()

	logs := &syncBuffer{}
	logger := slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	application := newApp(testConfig(), logger, deps, func() time.Time { return fixedNow })
	server := httptest.NewServer(application.handler)

	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
		defer cancel()
		if err := application.realtime.Shutdown(ctx); err != nil {
			t.Errorf("realtime shutdown: %v", err)
		}
		server.Close()
	})
	return &wired{t: t, base: server.URL, client: server.Client(), logs: logs}
}

// reply is a fully read HTTP response.
type reply struct {
	status int
	header http.Header
	body   []byte
}

// do sends a request. headers are alternating names and values.
func (w *wired) do(method, path, token string, body []byte, headers ...string) reply {
	w.t.Helper()

	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(context.Background(), method, w.base+path, reader)
	if err != nil {
		w.t.Fatalf("NewRequest: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	resp, err := w.client.Do(req)
	if err != nil {
		w.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		w.t.Fatalf("read %s %s: %v", method, path, err)
	}
	return reply{status: resp.StatusCode, header: resp.Header, body: data}
}

// createProfile creates a profile and returns its id and bearer token.
func (w *wired) createProfile() (uuid.UUID, string) {
	w.t.Helper()
	got := w.do(http.MethodPost, "/api/v1/profiles", "", nil)
	if got.status != http.StatusCreated {
		w.t.Fatalf("create profile: %d %s", got.status, got.body)
	}
	var created struct {
		Profile struct {
			ID        uuid.UUID `json:"id"`
			CreatedAt string    `json:"createdAt"`
		} `json:"profile"`
		Token string `json:"token"`
	}
	if err := json.Unmarshal(got.body, &created); err != nil {
		w.t.Fatalf("create profile body %s: %v", got.body, err)
	}
	if created.Profile.ID == uuid.Nil || len(created.Token) != 43 || created.Profile.CreatedAt == "" {
		w.t.Fatalf("create profile body %s: want an id, a creation time and a 43-character token", got.body)
	}
	return created.Profile.ID, created.Token
}

// errorCode checks that body is exactly the error envelope and returns its code.
func errorCode(t *testing.T, got reply) string {
	t.Helper()
	if contentType := got.header.Get("Content-Type"); !strings.HasPrefix(contentType, "application/json") {
		t.Errorf("error Content-Type = %q, want application/json", contentType)
	}
	var envelope map[string]map[string]string
	if err := json.Unmarshal(got.body, &envelope); err != nil {
		t.Fatalf("error body %q is not the error envelope: %v", got.body, err)
	}
	detail := envelope["error"]
	if len(envelope) != 1 || len(detail) != 2 || detail["code"] == "" || detail["message"] == "" {
		t.Fatalf(`error body = %s, want {"error":{"code":"...","message":"..."}}`, got.body)
	}
	return detail["code"]
}

func TestProtectedRoutesRequireABearerToken(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))
	_, validToken := api.createProfile()

	routes := []struct {
		method, path string
		body         string
	}{
		{http.MethodGet, "/api/v1/me", ""},
		{http.MethodPut, "/api/v1/me/preferences", `{"locale":"vi","reducedMotion":"on"}`},
		{http.MethodGet, "/api/v1/me/progress", ""},
		{http.MethodDelete, "/api/v1/me/progress", ""},
		{http.MethodPost, "/api/v1/me/events", `{"events":[]}`},
		{http.MethodGet, "/api/v1/me/history", ""},
		{http.MethodPost, "/api/v1/realtime/tickets", ""},
	}
	credentials := map[string]string{
		"no header":             "",
		"empty bearer":          "Bearer ",
		"another scheme":        "Basic " + validToken,
		"the token alone":       validToken,
		"an unknown token":      "Bearer " + strings.Repeat("A", 43),
		"a truncated token":     "Bearer " + validToken[:42],
		"a token with a suffix": "Bearer " + validToken + "x",
	}

	for _, route := range routes {
		for name, header := range credentials {
			t.Run(route.method+" "+route.path+" with "+name, func(t *testing.T) {
				var body []byte
				if route.body != "" {
					body = []byte(route.body)
				}
				var headers []string
				if header != "" {
					headers = []string{"Authorization", header}
				}
				got := api.do(route.method, route.path, "", body, headers...)
				if got.status != http.StatusUnauthorized {
					t.Fatalf("status = %d, want 401; body %s", got.status, got.body)
				}
				if code := errorCode(t, got); code != "unauthorized" {
					t.Errorf("code = %q, want unauthorized", code)
				}
				if got.header.Get("WWW-Authenticate") == "" {
					t.Error("no WWW-Authenticate header on a 401")
				}
			})
		}
		// The same request succeeds with the real token.
		var body []byte
		if route.body != "" {
			body = []byte(route.body)
		}
		if got := api.do(route.method, route.path, validToken, body); got.status >= 300 && route.path != "/api/v1/me/events" {
			t.Errorf("%s %s with a valid token: %d %s", route.method, route.path, got.status, got.body)
		}
	}
}

func TestHealthAndReadiness(t *testing.T) {
	t.Parallel()

	t.Run("healthy and ready", func(t *testing.T) {
		t.Parallel()
		api := newWired(t, stubDependencies(nil))
		if got := api.do(http.MethodGet, "/healthz", "", nil); got.status != http.StatusOK || strings.TrimSpace(string(got.body)) != `{"status":"ok"}` {
			t.Errorf("/healthz = %d %s", got.status, got.body)
		}
		if got := api.do(http.MethodGet, "/readyz", "", nil); got.status != http.StatusOK || strings.TrimSpace(string(got.body)) != `{"status":"ready"}` {
			t.Errorf("/readyz = %d %s", got.status, got.body)
		}
	})

	t.Run("database down", func(t *testing.T) {
		t.Parallel()
		api := newWired(t, stubDependencies(errors.New("dial tcp 10.0.0.7:5432: connection refused (password=hunter2)")))
		// Liveness does not depend on the database.
		if got := api.do(http.MethodGet, "/healthz", "", nil); got.status != http.StatusOK {
			t.Errorf("/healthz = %d, want 200 while the database is down", got.status)
		}
		got := api.do(http.MethodGet, "/readyz", "", nil)
		if got.status != http.StatusServiceUnavailable {
			t.Fatalf("/readyz = %d, want 503", got.status)
		}
		if code := errorCode(t, got); code != "not_ready" {
			t.Errorf("code = %q, want not_ready", code)
		}
		if strings.Contains(string(got.body), "hunter2") || strings.Contains(string(got.body), "10.0.0.7") {
			t.Errorf("/readyz leaked the database error: %s", got.body)
		}
	})
}

func TestProfileJourney(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))
	id, token := api.createProfile()

	me := api.do(http.MethodGet, "/api/v1/me", token, nil)
	wantMe := `{"profile":{"id":"` + id.String() + `","createdAt":"2026-01-15T12:00:00.000Z"},"preferences":{"locale":"en","reducedMotion":"system"}}`
	if me.status != http.StatusOK || strings.TrimSpace(string(me.body)) != wantMe {
		t.Errorf("GET /me = %d %s\nwant %s", me.status, me.body, wantMe)
	}

	saved := api.do(http.MethodPut, "/api/v1/me/preferences", token, []byte(`{"locale":"vi","reducedMotion":"on"}`))
	if saved.status != http.StatusOK || strings.TrimSpace(string(saved.body)) != `{"locale":"vi","reducedMotion":"on"}` {
		t.Errorf("PUT preferences = %d %s", saved.status, saved.body)
	}
	if got := api.do(http.MethodGet, "/api/v1/me", token, nil); !strings.Contains(string(got.body), `"preferences":{"locale":"vi","reducedMotion":"on"}`) {
		t.Errorf("GET /me after saving = %s", got.body)
	}
	if got := api.do(http.MethodPut, "/api/v1/me/preferences", token, []byte(`{"locale":"fr","reducedMotion":"on"}`)); got.status != http.StatusBadRequest || errorCode(t, got) != "invalid_preferences" {
		t.Errorf("PUT preferences with an unknown locale = %d %s", got.status, got.body)
	}

	snapshot := api.do(http.MethodGet, "/api/v1/me/progress", token, nil)
	if want := `{"units":[],"labs":[],"missions":[],"updatedAt":"2026-01-15T12:00:00.000Z"}`; snapshot.status != http.StatusOK || strings.TrimSpace(string(snapshot.body)) != want {
		t.Errorf("GET progress = %d %s\nwant %s", snapshot.status, snapshot.body, want)
	}
	if got := api.do(http.MethodGet, "/api/v1/me/history", token, nil); got.status != http.StatusOK || strings.TrimSpace(string(got.body)) != `{"events":[]}` {
		t.Errorf("GET history = %d %s", got.status, got.body)
	}
	if got := api.do(http.MethodDelete, "/api/v1/me/progress", token, nil); got.status != http.StatusNoContent || len(got.body) != 0 {
		t.Errorf("DELETE progress = %d %q", got.status, got.body)
	}

	ticket := api.do(http.MethodPost, "/api/v1/realtime/tickets", token, nil)
	if ticket.status != http.StatusCreated {
		t.Fatalf("POST tickets = %d %s", ticket.status, ticket.body)
	}
	var issued struct {
		Ticket    string `json:"ticket"`
		ExpiresAt string `json:"expiresAt"`
	}
	if err := json.Unmarshal(ticket.body, &issued); err != nil || issued.Ticket == "" || issued.ExpiresAt != "2026-01-15T12:00:30.000Z" {
		t.Errorf("ticket body = %s (err %v)", ticket.body, err)
	}

	// A second profile is a different identity.
	otherID, otherToken := api.createProfile()
	if otherID == id || otherToken == token {
		t.Error("two profiles share an id or a token")
	}
	if got := api.do(http.MethodGet, "/api/v1/me", otherToken, nil); !strings.Contains(string(got.body), otherID.String()) || strings.Contains(string(got.body), id.String()) {
		t.Errorf("the second token resolved to the wrong profile: %s", got.body)
	}

	// Secrets never reach the log.
	logs := api.logs.String()
	for name, secret := range map[string]string{"profile token": token, "realtime ticket": issued.Ticket} {
		if strings.Contains(logs, secret) {
			t.Errorf("the %s was written to the log", name)
		}
	}
	if !strings.Contains(logs, `"path":"/api/v1/me"`) {
		t.Errorf("the access log has no entry for /api/v1/me:\n%s", logs)
	}
}

func TestProfileCreationIsRateLimited(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))

	for i := range profileCreateLimit {
		if got := api.do(http.MethodPost, "/api/v1/profiles", "", nil); got.status != http.StatusCreated {
			t.Fatalf("profile %d: %d %s", i+1, got.status, got.body)
		}
	}
	got := api.do(http.MethodPost, "/api/v1/profiles", "", nil)
	if got.status != http.StatusTooManyRequests {
		t.Fatalf("profile %d: status %d, want 429", profileCreateLimit+1, got.status)
	}
	if code := errorCode(t, got); code != "rate_limited" {
		t.Errorf("code = %q, want rate_limited", code)
	}
	if got.header.Get("Retry-After") == "" {
		t.Error("no Retry-After header on a 429")
	}
	// Forwarding headers do not buy a fresh allowance.
	if got := api.do(http.MethodPost, "/api/v1/profiles", "", nil, "X-Forwarded-For", "203.0.113.9"); got.status != http.StatusTooManyRequests {
		t.Errorf("with a forged X-Forwarded-For: status %d, want 429", got.status)
	}
	// Other endpoints are not throttled by it.
	if got := api.do(http.MethodGet, "/healthz", "", nil); got.status != http.StatusOK {
		t.Errorf("/healthz = %d while profile creation is throttled", got.status)
	}
}

func TestCORSIsLimitedToTheConfiguredOrigins(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))

	allowed := api.do(http.MethodGet, "/healthz", "", nil, "Origin", webOrigin)
	if got := allowed.header.Get("Access-Control-Allow-Origin"); got != webOrigin {
		t.Errorf("Access-Control-Allow-Origin = %q, want %q", got, webOrigin)
	}
	if got := allowed.header.Get("Access-Control-Allow-Credentials"); got != "" {
		t.Errorf("Access-Control-Allow-Credentials = %q; the API uses bearer tokens, not cookies", got)
	}

	preflight := api.do(http.MethodOptions, "/api/v1/me/events", "", nil,
		"Origin", webOrigin, "Access-Control-Request-Method", "POST", "Access-Control-Request-Headers", "authorization, content-type")
	if preflight.status != http.StatusNoContent {
		t.Errorf("preflight status = %d, want 204", preflight.status)
	}
	if got := preflight.header.Get("Access-Control-Allow-Headers"); !strings.Contains(got, "Authorization") || !strings.Contains(got, "Content-Type") {
		t.Errorf("Access-Control-Allow-Headers = %q", got)
	}
	for _, method := range []string{"GET", "POST", "PUT", "DELETE"} {
		if got := preflight.header.Get("Access-Control-Allow-Methods"); !strings.Contains(got, method) {
			t.Errorf("Access-Control-Allow-Methods = %q, missing %s", got, method)
		}
	}

	for _, origin := range []string{"https://evil.example", "http://localhost:5174", "null"} {
		got := api.do(http.MethodGet, "/healthz", "", nil, "Origin", origin)
		if header := got.header.Get("Access-Control-Allow-Origin"); header != "" {
			t.Errorf("origin %s was given Access-Control-Allow-Origin %q", origin, header)
		}
		refused := api.do(http.MethodOptions, "/api/v1/me/events", "", nil, "Origin", origin, "Access-Control-Request-Method", "POST")
		if header := refused.header.Get("Access-Control-Allow-Origin"); header != "" || refused.status == http.StatusNoContent {
			t.Errorf("preflight from %s was answered: %d, Access-Control-Allow-Origin %q", origin, refused.status, header)
		}
	}
}

func TestUnknownRoutesAnswerInJSON(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))

	tests := []struct {
		method, path string
		status       int
		code         string
	}{
		{http.MethodGet, "/", http.StatusNotFound, "not_found"},
		{http.MethodGet, "/api/v1/nope", http.StatusNotFound, "not_found"},
		{http.MethodGet, "/api/v1/profiles/123", http.StatusNotFound, "not_found"},
		{http.MethodDelete, "/healthz", http.StatusMethodNotAllowed, "method_not_allowed"},
		{http.MethodGet, "/api/v1/profiles", http.StatusMethodNotAllowed, "method_not_allowed"},
		{http.MethodPost, "/api/v1/me", http.StatusMethodNotAllowed, "method_not_allowed"},
		{http.MethodPut, "/api/v1/me/events", http.StatusMethodNotAllowed, "method_not_allowed"},
	}
	for _, tt := range tests {
		t.Run(tt.method+" "+tt.path, func(t *testing.T) {
			got := api.do(tt.method, tt.path, "", nil)
			if got.status != tt.status {
				t.Fatalf("status = %d, want %d; body %s", got.status, tt.status, got.body)
			}
			if code := errorCode(t, got); code != tt.code {
				t.Errorf("code = %q, want %q", code, tt.code)
			}
			if tt.status == http.StatusMethodNotAllowed && got.header.Get("Allow") == "" {
				t.Error("no Allow header on a 405")
			}
		})
	}
}

func TestEveryResponseCarriesTheCommonHeaders(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))
	_, token := api.createProfile()

	for _, got := range []reply{
		api.do(http.MethodGet, "/healthz", "", nil),
		api.do(http.MethodGet, "/api/v1/me", token, nil),
		api.do(http.MethodGet, "/api/v1/me", "", nil),
		api.do(http.MethodGet, "/api/v1/nope", "", nil),
	} {
		if cache := got.header.Get("Cache-Control"); cache != "no-store" {
			t.Errorf("status %d: Cache-Control = %q, want no-store", got.status, cache)
		}
		if got.header.Get(httpx.RequestIDHeader) == "" {
			t.Errorf("status %d: no %s header", got.status, httpx.RequestIDHeader)
		}
	}
}

func TestRequestBodyLimitIsWired(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))
	_, token := api.createProfile()

	oversized := []byte(`{"events":[],"padding":"` + strings.Repeat("x", httpx.MaxBodyBytes) + `"}`)
	got := api.do(http.MethodPost, "/api/v1/me/events", token, oversized)
	if got.status != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413", got.status)
	}
	if code := errorCode(t, got); code != "payload_too_large" {
		t.Errorf("code = %q, want payload_too_large", code)
	}
}

func TestRealtimeIsWiredToTheTicketEndpoint(t *testing.T) {
	t.Parallel()
	api := newWired(t, stubDependencies(nil))
	id, token := api.createProfile()

	conn := api.openSession(token)
	if got, want := readText(t, conn), `{"type":"hello","profileId":"`+id.String()+`"}`; got != want {
		t.Errorf("first frame = %s, want %s", got, want)
	}

	// A mission event that the store reports as new is forwarded as it came.
	started := `{"id":"6c1d1f5e-55a5-4b0e-8f61-6f3f0a8f3b11","type":"mission.started","occurredAt":"2026-01-15T11:59:00.000Z","payload":{"missionId":"first-contact"}}`
	posted := api.do(http.MethodPost, "/api/v1/me/events", token, []byte(`{"events":[`+started+`]}`))
	if posted.status != http.StatusOK {
		t.Fatalf("POST events = %d %s", posted.status, posted.body)
	}
	if got, want := readText(t, conn), `{"type":"event","event":`+started+`}`; got != want {
		t.Errorf("frame =\n  %s\nwant\n  %s", got, want)
	}
}

// openSession obtains a ticket and opens the WebSocket.
func (w *wired) openSession(token string) *websocket.Conn {
	w.t.Helper()
	issued := w.do(http.MethodPost, "/api/v1/realtime/tickets", token, nil)
	if issued.status != http.StatusCreated {
		w.t.Fatalf("POST tickets = %d %s", issued.status, issued.body)
	}
	var body struct {
		Ticket string `json:"ticket"`
	}
	if err := json.Unmarshal(issued.body, &body); err != nil {
		w.t.Fatalf("ticket body %s: %v", issued.body, err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), testTimeout)
	defer cancel()
	target := "ws" + strings.TrimPrefix(w.base, "http") + "/api/v1/realtime?ticket=" + body.Ticket
	conn, resp, err := websocket.Dial(ctx, target, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{webOrigin}},
	})
	if err != nil {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		w.t.Fatalf("open realtime session: %v (status %d)", err, status)
	}
	w.t.Cleanup(func() { _ = conn.CloseNow() })
	return conn
}

// readText reads one text frame.
func readText(t *testing.T, conn *websocket.Conn) string {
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

func TestRunServesUntilCancelledThenShutsDownGracefully(t *testing.T) {
	t.Parallel()

	logs := &syncBuffer{}
	logger := slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelInfo}))
	application := newApp(testConfig(), logger, stubDependencies(nil), time.Now)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	go func() { finished <- application.run(ctx) }()

	// The listen address is chosen by the kernel and announced in the log.
	var addr string
	deadline := time.Now().Add(testTimeout)
	for addr == "" {
		if time.Now().After(deadline) {
			t.Fatalf("the server never announced its address; log:\n%s", logs.String())
		}
		for line := range strings.SplitSeq(logs.String(), "\n") {
			var entry struct {
				Message string `json:"msg"`
				Addr    string `json:"addr"`
			}
			if json.Unmarshal([]byte(line), &entry) == nil && entry.Message == "api listening" {
				addr = entry.Addr
			}
		}
		select {
		case err := <-finished:
			t.Fatalf("run returned early: %v", err)
		case <-time.After(2 * time.Millisecond):
		}
	}

	client := &http.Client{Timeout: testTimeout}
	t.Cleanup(client.CloseIdleConnections)
	api := &wired{t: t, base: "http://" + addr, client: client, logs: logs}

	if got := api.do(http.MethodGet, "/healthz", "", nil); got.status != http.StatusOK {
		t.Fatalf("/healthz = %d", got.status)
	}
	_, token := api.createProfile()
	conn := api.openSession(token)
	readText(t, conn)

	cancel()

	// The open session is told the server is going away...
	readCtx, cancelRead := context.WithTimeout(context.Background(), testTimeout)
	defer cancelRead()
	_, _, err := conn.Read(readCtx)
	if status := websocket.CloseStatus(err); status != websocket.StatusGoingAway {
		t.Errorf("close status = %v (%v), want StatusGoingAway", status, err)
	}
	// ...and run returns cleanly.
	select {
	case err := <-finished:
		if err != nil {
			t.Fatalf("run: %v", err)
		}
	case <-time.After(testTimeout):
		t.Fatal("run did not return after its context was cancelled")
	}
	if !strings.Contains(logs.String(), "shutdown complete") {
		t.Errorf("the log does not record a completed shutdown:\n%s", logs.String())
	}

	client.CloseIdleConnections()
	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, api.base+"/healthz", nil)
	if err != nil {
		t.Fatalf("NewRequest: %v", err)
	}
	if resp, err := client.Do(req); err == nil {
		resp.Body.Close()
		t.Error("the server still answers after shutdown")
	}
}

func TestRunFailsWhenTheAddressIsTaken(t *testing.T) {
	t.Parallel()

	occupied := httptest.NewServer(http.NotFoundHandler())
	defer occupied.Close()

	cfg := testConfig()
	cfg.Addr = strings.TrimPrefix(occupied.URL, "http://")
	application := newApp(cfg, slog.New(slog.NewJSONHandler(io.Discard, nil)), stubDependencies(nil), time.Now)

	err := application.run(context.Background())
	if err == nil || !strings.Contains(err.Error(), "listen on") {
		t.Fatalf("run = %v, want a listen error", err)
	}
}

func TestCommandLine(t *testing.T) {
	t.Parallel()

	// No test below may reach a database: the address refuses connections.
	environment := map[string]string{
		"DATABASE_URL": "postgres://techverse:s3cret-password@127.0.0.1:1/techverse?sslmode=disable&connect_timeout=2",
		"API_ADDR":     "127.0.0.1:0",
	}
	lookupIn := func(env map[string]string) config.LookupFunc {
		return func(key string) (string, bool) {
			v, ok := env[key]
			return v, ok
		}
	}

	tests := []struct {
		name       string
		args       []string
		env        map[string]string
		wantCode   int
		wantStdout string
		wantStderr string
	}{
		{name: "help", args: []string{"help"}, wantCode: 0, wantStdout: "Usage:"},
		{name: "serve -h", args: []string{"serve", "-h"}, wantCode: 0, wantStdout: "Usage:"},
		{name: "-h", args: []string{"-h"}, wantCode: 0, wantStdout: "Usage:"},
		{name: "unknown command", args: []string{"frobnicate"}, wantCode: 2, wantStderr: `unknown command "frobnicate"`},
		{name: "unknown serve flag", args: []string{"serve", "-bogus"}, wantCode: 2, wantStderr: "Usage:"},
		{name: "unknown flag without a command", args: []string{"-bogus"}, wantCode: 2, wantStderr: "Usage:"},
		{name: "serve with an argument", args: []string{"serve", "extra"}, wantCode: 2, wantStderr: `unexpected argument "extra"`},
		{name: "migrate without an action", args: []string{"migrate"}, wantCode: 2, wantStderr: "expected exactly one of up, down or status"},
		{name: "migrate with two actions", args: []string{"migrate", "up", "down"}, wantCode: 2, wantStderr: "expected exactly one of up, down or status"},
		{name: "migrate with an unknown action", args: []string{"migrate", "sideways"}, wantCode: 2, wantStderr: `unknown action "sideways"`},
		{
			name:     "invalid configuration",
			args:     []string{"serve"},
			env:      map[string]string{"LOG_LEVEL": "chatty"},
			wantCode: 1, wantStderr: "configuration: LOG_LEVEL",
		},
		{
			name:     "invalid configuration for migrate",
			args:     []string{"migrate", "status"},
			env:      map[string]string{"ALLOWED_ORIGINS": "localhost:5173"},
			wantCode: 1, wantStderr: "configuration: ALLOWED_ORIGINS",
		},
		{name: "serve without a database", args: nil, env: environment, wantCode: 1, wantStderr: "api: "},
		{name: "migrate without a database", args: []string{"migrate", "up"}, env: environment, wantCode: 1, wantStderr: "api: "},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			env := tt.env
			if env == nil {
				env = map[string]string{"DATABASE_URL": environment["DATABASE_URL"]}
			}
			var stdout, stderr bytes.Buffer
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			code := run(ctx, tt.args, &stdout, &stderr, lookupIn(env))

			if code != tt.wantCode {
				t.Errorf("exit code = %d, want %d\nstdout: %s\nstderr: %s", code, tt.wantCode, stdout.String(), stderr.String())
			}
			if tt.wantStdout != "" && !strings.Contains(stdout.String(), tt.wantStdout) {
				t.Errorf("stdout = %q, want it to contain %q", stdout.String(), tt.wantStdout)
			}
			if tt.wantStderr != "" && !strings.Contains(stderr.String(), tt.wantStderr) {
				t.Errorf("stderr = %q, want it to contain %q", stderr.String(), tt.wantStderr)
			}
			if tt.wantCode == 2 && !strings.Contains(stderr.String(), "Usage:") {
				t.Errorf("a usage error did not print the usage text: %q", stderr.String())
			}
			if combined := stdout.String() + stderr.String(); strings.Contains(combined, "s3cret-password") {
				t.Errorf("the database password was printed:\n%s", combined)
			}
		})
	}
}
