package progress

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/httpx"
)

const (
	testToken    = "test-token"
	fixturesPath = "../../../../packages/event-system/fixtures/events.json"
)

// testAPI is the progress handler behind the same bearer and body-limit
// middleware that cmd/api puts in front of it, with the in-memory store.
type testAPI struct {
	handler   http.Handler
	store     *memoryStore
	publisher *recordingPublisher
	profileID uuid.UUID
}

func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	store := newMemoryStore()
	publisher := &recordingPublisher{}
	profileID := store.addProfile(profileCreatedAt)
	service := NewService(store, publisher, func() time.Time { return serverNow })

	auth := httpx.RequireBearer(httpx.AuthenticatorFunc(func(_ context.Context, token string) (uuid.UUID, error) {
		if token != testToken {
			return uuid.Nil, httpx.ErrUnauthenticated
		}
		return profileID, nil
	}))
	mux := http.NewServeMux()
	NewHandler(service).Register(mux, auth)

	return &testAPI{
		handler:   httpx.Chain(httpx.JSONFallback(mux), httpx.BodyLimit(httpx.MaxBodyBytes)),
		store:     store,
		publisher: publisher,
		profileID: profileID,
	}
}

func (a *testAPI) do(method, target, token string, body io.Reader) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, body)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	a.handler.ServeHTTP(rec, req)
	return rec
}

func (a *testAPI) get(target string) *httptest.ResponseRecorder {
	return a.do(http.MethodGet, target, testToken, nil)
}

func (a *testAPI) postEvents(body string) *httptest.ResponseRecorder {
	return a.do(http.MethodPost, "/api/v1/me/events", testToken, strings.NewReader(body))
}

// wantError checks the status and that the body is exactly the error envelope
// {"error":{"code","message"}}; it returns the message.
func wantError(t *testing.T, rec *httptest.ResponseRecorder, status int, code string) string {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status = %d, want %d (%s)", rec.Code, status, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q", got)
	}
	var top map[string]map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &top); err != nil {
		t.Fatalf("body is not an error envelope: %v (%s)", err, rec.Body.String())
	}
	detail := top["error"]
	if len(top) != 1 || len(detail) != 2 || detail["message"] == "" {
		t.Fatalf("body = %s, want exactly {\"error\":{\"code\",\"message\"}}", rec.Body.String())
	}
	if detail["code"] != code {
		t.Fatalf("code = %q, want %q (%s)", detail["code"], code, detail["message"])
	}
	return detail["message"]
}

func eventsBody(t testing.TB, batch ...events.Learning) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{"events": rawBatch(t, batch...)})
	if err != nil {
		t.Fatalf("encode body: %v", err)
	}
	return string(body)
}

func fixturesBody(t *testing.T) string {
	t.Helper()
	fixtures, err := os.ReadFile(fixturesPath)
	if err != nil {
		t.Fatalf("read shared fixtures: %v", err)
	}
	return `{"events":` + string(fixtures) + `}`
}

func TestEveryRouteRequiresAValidToken(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	routes := []struct{ method, target string }{
		{http.MethodGet, "/api/v1/me/progress"},
		{http.MethodDelete, "/api/v1/me/progress"},
		{http.MethodPost, "/api/v1/me/events"},
		{http.MethodGet, "/api/v1/me/history"},
	}
	body := eventsBody(t, lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)))

	for _, route := range routes {
		for name, token := range map[string]string{"no token": "", "wrong token": "not-the-token"} {
			rec := a.do(route.method, route.target, token, strings.NewReader(body))
			wantError(t, rec, http.StatusUnauthorized, "unauthorized")
			if !strings.HasPrefix(rec.Header().Get("WWW-Authenticate"), "Bearer") {
				t.Errorf("%s %s with %s: WWW-Authenticate = %q", route.method, route.target, name, rec.Header().Get("WWW-Authenticate"))
			}
		}
	}
	if a.store.applyCalls != 0 || a.store.eventCount(a.profileID) != 0 {
		t.Error("an unauthenticated request reached the store")
	}
}

func TestEmptyListsEncodeAsArrays(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)

	rec := a.get("/api/v1/me/progress")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}
	if want := `{"units":[],"labs":[],"missions":[],"updatedAt":"2026-01-01T00:00:00.000Z"}`; rec.Body.String() != want {
		t.Errorf("empty snapshot = %s\nwant %s", rec.Body.String(), want)
	}

	rec = a.get("/api/v1/me/history")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}
	if want := `{"events":[]}`; rec.Body.String() != want {
		t.Errorf("empty history = %s, want %s", rec.Body.String(), want)
	}

	// A batch that changes nothing new still returns arrays in its snapshot.
	rec = a.postEvents(eventsBody(t, missionStarted(t, missionX, minute(1))))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), "null") {
		t.Errorf("response contains null: %s", rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"units":[],"labs":[],"missions":[{`) {
		t.Errorf("response = %s", rec.Body.String())
	}
}

func TestPostEventsWithTheSharedFixtures(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	rec := a.postEvents(fixturesBody(t))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}

	// The response has exactly the contract's three members.
	var top map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &top); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(top) != 3 || string(top["accepted"]) != "8" || string(top["duplicates"]) != "0" {
		t.Fatalf("response = %s", rec.Body.String())
	}

	want := `{
		"units": [
			{"unitId":"networking.tcp-castle.refused-or-silent","domainId":"networking","kind":"challenge","status":"completed",
			 "score":85,"attempts":1,"hintsUsed":1,"completedAt":"2026-01-15T10:05:00.000Z","updatedAt":"2026-02-01T12:00:00.000Z"},
			{"unitId":"networking.tcp-castle.tcp-fundamentals","domainId":"networking","kind":"theory","status":"completed",
			 "score":100,"attempts":1,"completedAt":"2026-01-15T09:30:00.000Z","updatedAt":"2026-02-01T12:00:00.000Z"},
			{"unitId":"networking.tcp-castle.tcp-troubleshooting-lab","domainId":"networking","kind":"lab","status":"completed",
			 "attempts":2,"completedAt":"2026-01-15T09:55:00.000Z","updatedAt":"2026-02-01T12:00:00.000Z"},
			{"unitId":"networking.tcp-castle.three-way-handshake","domainId":"networking","kind":"visualization","status":"completed",
			 "attempts":1,"completedAt":"2026-01-15T09:42:10.000Z","updatedAt":"2026-02-01T12:00:00.000Z"}
		],
		"labs": [
			{"unitId":"networking.tcp-castle.tcp-troubleshooting-lab",
			 "configuration":{"serverListening":true,"firewall":"allow","rules":[{"action":"allow","port":"443"}]},
			 "updatedAt":"2026-01-15T09:50:00.000Z"}
		],
		"missions": [
			{"missionId":"production-ready-api","status":"completed","startedAt":"2026-01-15T10:06:00.000Z","completedAt":"2026-01-16T18:20:00.000Z"}
		],
		"updatedAt": "2026-02-01T12:00:00.000Z"
	}`
	if got := canonical(t, top["snapshot"]); got != canonical(t, json.RawMessage(want)) {
		t.Errorf("snapshot =\n  %s\nwant\n  %s", got, canonical(t, json.RawMessage(want)))
	}

	// Live sessions are told about the four units and the two mission events.
	calls := a.publisher.all()
	if len(calls) != 1 || len(calls[0].envelopes) != 6 {
		t.Fatalf("published = %+v, want one call with 6 envelopes", calls)
	}
}

func TestRepostingABatchIsIdempotent(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	body := fixturesBody(t)

	first := a.postEvents(body)
	if first.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", first.Code, first.Body.String())
	}
	second := a.postEvents(body)
	if second.Code != http.StatusOK {
		t.Fatalf("re-post status = %d (%s)", second.Code, second.Body.String())
	}

	var firstBody, secondBody struct {
		Accepted   int             `json:"accepted"`
		Duplicates int             `json:"duplicates"`
		Snapshot   json.RawMessage `json:"snapshot"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &firstBody); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if err := json.Unmarshal(second.Body.Bytes(), &secondBody); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if secondBody.Accepted != 0 || secondBody.Duplicates != 8 {
		t.Errorf("re-post: accepted = %d, duplicates = %d; want 0 and 8", secondBody.Accepted, secondBody.Duplicates)
	}
	if !bytes.Equal(firstBody.Snapshot, secondBody.Snapshot) {
		t.Errorf("re-post changed the snapshot:\n  %s\n  %s", firstBody.Snapshot, secondBody.Snapshot)
	}
	if got := a.store.eventCount(a.profileID); got != 8 {
		t.Errorf("stored events = %d, want 8", got)
	}
	if calls := a.publisher.all(); len(calls) != 1 {
		t.Errorf("publish calls = %d, want none for the re-post", len(calls))
	}
	if progress := a.get("/api/v1/me/progress"); !bytes.Equal(progress.Body.Bytes(), firstBody.Snapshot) {
		t.Errorf("GET /me/progress = %s\nwant the snapshot from the POST", progress.Body.String())
	}
}

func TestPostEventsValidationErrors(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	valid := rawBatch(t, lessonCompleted(t, unitA, events.KindTheory, intPtr(80), minute(1)))[0]
	batchOf := func(raws ...string) string { return `{"events":[` + strings.Join(raws, ",") + `]}` }
	withPayload := func(eventType, payload string) string {
		return fmt.Sprintf(`{"id":%q,"type":%q,"occurredAt":"2026-01-15T09:30:00.000Z","payload":%s}`, uuid.NewString(), eventType, payload)
	}
	tooMany := make([]string, events.MaxBatchSize+1)
	for i := range tooMany {
		tooMany[i] = withPayload("mission.started", `{"missionId":"m"}`)
	}

	tests := []struct {
		name        string
		body        string
		wantCode    string
		wantMessage string
	}{
		{"not json", `events=1`, "invalid_json", ""},
		{"empty body", ``, "invalid_json", ""},
		{"array instead of object", `[]`, "invalid_json", ""},
		{"events is an object", `{"events":{}}`, "invalid_json", ""},
		{"truncated", `{"events":[`, "invalid_json", ""},
		{"trailing document", batchOf(string(valid)) + `{}`, "invalid_json", ""},
		{"events missing", `{}`, "invalid_batch", "events is required"},
		{"events null", `{"events":null}`, "invalid_batch", "events is required"},
		{"empty batch", `{"events":[]}`, "invalid_batch", "between 1 and 100"},
		{"too many events", batchOf(tooMany...), "invalid_batch", "got 101"},
		{"local-only event type", batchOf(string(valid), withPayload("packet.sent", `{"unitId":"networking.a.b"}`)),
			"invalid_event", `events[1]: type "packet.sent" is not a learning event type`},
		{"server-only event type", batchOf(withPayload("progress.updated", `{}`)),
			"invalid_event", `events[0]: type "progress.updated"`},
		{"event is not an object", batchOf(string(valid), string(valid), `"oops"`),
			"invalid_event", "events[2]: must be a JSON object"},
		{"bad unit id", batchOf(withPayload("lesson.completed", `{"unitId":"Networking","domainId":"networking","kind":"theory"}`)),
			"invalid_event", "events[0]: payload.unitId"},
		{"unit of another domain", batchOf(withPayload("lesson.completed", `{"unitId":"linux.a.b","domainId":"networking","kind":"theory"}`)),
			"invalid_event", "events[0]: payload.unitId must start with the domainId"},
		{"score out of range", batchOf(withPayload("challenge.completed", `{"unitId":"networking.a.b","domainId":"networking","score":101,"hintsUsed":0,"attempts":1}`)),
			"invalid_event", "events[0]: payload.score must be an integer between 0 and 100"},
		{"fractional score", batchOf(withPayload("lesson.completed", `{"unitId":"networking.a.b","domainId":"networking","kind":"theory","score":66.6}`)),
			"invalid_event", "events[0]: payload.score must be an integer"},
		{"configuration not an object", batchOf(withPayload("lab.configured", `{"unitId":"networking.a.b","domainId":"networking","configuration":[1]}`)),
			"invalid_event", "events[0]: payload.configuration must be a JSON object"},
		{"bad id", batchOf(`{"id":"42","type":"mission.started","occurredAt":"2026-01-15T09:30:00.000Z","payload":{"missionId":"m"}}`),
			"invalid_event", "events[0]: id must be a UUID"},
		{"too far in the future", batchOf(fmt.Sprintf(`{"id":%q,"type":"mission.started","occurredAt":"2026-02-02T12:00:01.000Z","payload":{"missionId":"m"}}`, uuid.NewString())),
			"invalid_event", "events[0]: occurredAt must not be more than 24 hours in the future"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			message := wantError(t, a.postEvents(tt.body), http.StatusBadRequest, tt.wantCode)
			if !strings.Contains(message, tt.wantMessage) {
				t.Errorf("message = %q, want it to contain %q", message, tt.wantMessage)
			}
		})
	}

	// None of the rejected batches stored anything, including their valid
	// events.
	if a.store.applyCalls != 0 || a.store.eventCount(a.profileID) != 0 {
		t.Errorf("a rejected batch reached the store (%d apply calls)", a.store.applyCalls)
	}
	if calls := a.publisher.all(); len(calls) != 0 {
		t.Errorf("a rejected batch was published")
	}
}

func TestRequestBodyLimit(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)

	// A real batch just under 256 KiB is accepted: 16 lab configurations of
	// nearly 16 KiB each.
	large := make([]events.Learning, 16)
	for i := range large {
		large[i] = labConfigured(t, fmt.Sprintf("networking.big-lab.unit-%d", i),
			map[string]any{"blob": strings.Repeat("x", events.MaxConfigurationBytes-250)}, minute(i))
	}
	body := eventsBody(t, large...)
	if len(body) >= httpx.MaxBodyBytes || len(body) < httpx.MaxBodyBytes*9/10 {
		t.Fatalf("test body is %d bytes, want just under %d", len(body), httpx.MaxBodyBytes)
	}
	if rec := a.postEvents(body); rec.Code != http.StatusOK {
		t.Fatalf("a %d-byte body was rejected: %d %s", len(body), rec.Code, rec.Body.String())
	}

	// Pad a valid document with whitespace until it is one byte too long.
	small := eventsBody(t, lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)))
	oversized := small + strings.Repeat(" ", httpx.MaxBodyBytes+1-len(small))
	before := a.store.applyCalls

	declared := a.do(http.MethodPost, "/api/v1/me/events", testToken, strings.NewReader(oversized))
	wantError(t, declared, http.StatusRequestEntityTooLarge, "payload_too_large")

	// The same body without a declared length, as a chunked upload.
	chunked := a.do(http.MethodPost, "/api/v1/me/events", testToken, io.MultiReader(strings.NewReader(oversized)))
	wantError(t, chunked, http.StatusRequestEntityTooLarge, "payload_too_large")

	if a.store.applyCalls != before {
		t.Error("an oversized request reached the store")
	}

	// Exactly at the limit is fine.
	atLimit := small + strings.Repeat(" ", httpx.MaxBodyBytes-len(small))
	if rec := a.postEvents(atLimit); rec.Code != http.StatusOK {
		t.Errorf("a body of exactly %d bytes was rejected: %d %s", httpx.MaxBodyBytes, rec.Code, rec.Body.String())
	}
}

func TestHistoryEndpoint(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	batch := make([]events.Learning, 7)
	for i := range batch {
		batch[i] = lessonCompleted(t, fmt.Sprintf("networking.history.unit-%d", i), events.KindTheory, intPtr(i), minute(i))
	}
	if rec := a.postEvents(eventsBody(t, batch...)); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}

	type page struct {
		Events []struct {
			ID         string          `json:"id"`
			Type       string          `json:"type"`
			OccurredAt string          `json:"occurredAt"`
			Payload    json.RawMessage `json:"payload"`
		} `json:"events"`
		NextBefore *string `json:"nextBefore"`
	}
	fetch := func(query string) page {
		t.Helper()
		rec := a.get("/api/v1/me/history" + query)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET history%s: status = %d (%s)", query, rec.Code, rec.Body.String())
		}
		var decoded page
		if err := json.Unmarshal(rec.Body.Bytes(), &decoded); err != nil {
			t.Fatalf("decode: %v", err)
		}
		return decoded
	}

	// Default limit: everything, newest first, each event a full envelope.
	all := fetch("")
	if len(all.Events) != 7 || all.NextBefore != nil {
		t.Fatalf("default page holds %d events (nextBefore %v), want 7 and none", len(all.Events), all.NextBefore)
	}
	for i, event := range all.Events {
		want := batch[len(batch)-1-i]
		if event.ID != want.ID.String() || event.Type != "lesson.completed" || event.OccurredAt != want.OccurredAt.String() {
			t.Errorf("event %d = %+v, want %s at %s", i, event, want.ID, want.OccurredAt)
		}
		if canonical(t, event.Payload) != canonical(t, want.Payload) {
			t.Errorf("event %d payload = %s, want %s", i, event.Payload, want.Payload)
		}
	}

	// Paging with limit and the returned cursor.
	var collected []string
	query := "?limit=3"
	for range 5 {
		current := fetch(query)
		for _, event := range current.Events {
			collected = append(collected, event.ID)
		}
		if current.NextBefore == nil {
			break
		}
		query = "?limit=3&before=" + url.QueryEscape(*current.NextBefore)
	}
	if len(collected) != 7 {
		t.Fatalf("paging collected %d events, want 7: %v", len(collected), collected)
	}
	for i, id := range collected {
		if id != all.Events[i].ID {
			t.Errorf("paged event %d = %s, want %s", i, id, all.Events[i].ID)
		}
	}

	// "before" accepts any RFC 3339 form once it is URL-encoded.
	offset := fetch("?before=" + url.QueryEscape("2026-01-15T16:03:00+07:00"))
	if len(offset.Events) != 3 {
		t.Errorf("before minute 3 (given with an offset) returned %d events, want 3", len(offset.Events))
	}

	for _, query := range []string{
		"?limit=0", "?limit=201", "?limit=-5", "?limit=abc", "?limit=1.5",
		"?before=yesterday", "?before=2026-01-15", "?before=1768469400",
	} {
		wantError(t, a.get("/api/v1/me/history"+query), http.StatusBadRequest, "invalid_query")
	}
	for _, query := range []string{"?limit=1", "?limit=200", "?limit=50&before=2026-01-15T09%3A00%3A00.000Z"} {
		if rec := a.get("/api/v1/me/history" + query); rec.Code != http.StatusOK {
			t.Errorf("GET history%s: status = %d (%s)", query, rec.Code, rec.Body.String())
		}
	}
}

func TestResetEndpoint(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	if rec := a.postEvents(fixturesBody(t)); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body.String())
	}

	rec := a.do(http.MethodDelete, "/api/v1/me/progress", testToken, nil)
	if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
		t.Fatalf("DELETE = %d with body %q, want 204 and no body", rec.Code, rec.Body.String())
	}

	if got := a.get("/api/v1/me/progress").Body.String(); got != `{"units":[],"labs":[],"missions":[],"updatedAt":"2026-01-01T00:00:00.000Z"}` {
		t.Errorf("snapshot after reset = %s", got)
	}
	if got := a.get("/api/v1/me/history").Body.String(); got != `{"events":[]}` {
		t.Errorf("history after reset = %s", got)
	}
	if got := a.store.eventCount(a.profileID); got != 0 {
		t.Errorf("stored events after reset = %d", got)
	}
}

func TestStoreFailuresAreHiddenBehindA500(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	a.store.failWith = errors.New(`ERROR: relation "unit_progress" does not exist (SQLSTATE 42P01)`)
	body := eventsBody(t, lessonCompleted(t, unitA, events.KindTheory, nil, minute(1)))

	requests := []struct{ method, target, body string }{
		{http.MethodGet, "/api/v1/me/progress", ""},
		{http.MethodDelete, "/api/v1/me/progress", ""},
		{http.MethodPost, "/api/v1/me/events", body},
		{http.MethodGet, "/api/v1/me/history", ""},
	}
	for _, request := range requests {
		rec := a.do(request.method, request.target, testToken, strings.NewReader(request.body))
		message := wantError(t, rec, http.StatusInternalServerError, "internal_error")
		if strings.Contains(rec.Body.String(), "unit_progress") || strings.Contains(message, "SQLSTATE") {
			t.Errorf("%s %s leaked the cause: %s", request.method, request.target, rec.Body.String())
		}
	}
}

func TestProfileRemovedAfterAuthenticationIs404(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	a.store.failWith = ErrProfileNotFound

	wantError(t, a.get("/api/v1/me/progress"), http.StatusNotFound, "profile_not_found")
	wantError(t, a.do(http.MethodDelete, "/api/v1/me/progress", testToken, nil), http.StatusNotFound, "profile_not_found")
	wantError(t, a.postEvents(eventsBody(t, missionStarted(t, missionX, minute(1)))), http.StatusNotFound, "profile_not_found")
}

func TestUnknownRoutesUseTheErrorEnvelope(t *testing.T) {
	t.Parallel()

	a := newTestAPI(t)
	wantError(t, a.get("/api/v1/me/nothing"), http.StatusNotFound, "not_found")
	rec := a.do(http.MethodPut, "/api/v1/me/events", testToken, strings.NewReader("{}"))
	wantError(t, rec, http.StatusMethodNotAllowed, "method_not_allowed")
	if rec.Header().Get("Allow") != "POST" {
		t.Errorf("Allow = %q, want POST", rec.Header().Get("Allow"))
	}
}
