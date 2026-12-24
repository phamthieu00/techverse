package profile

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/platform/httpx"
)

// fakeStore is an in-memory Store.
type fakeStore struct {
	mu          sync.Mutex
	profiles    map[uuid.UUID]Profile
	hashes      map[string]uuid.UUID
	lastSeen    map[uuid.UUID]time.Time
	preferences map[uuid.UUID]Preferences
	touches     int
	failWith    error
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		profiles:    map[uuid.UUID]Profile{},
		hashes:      map[string]uuid.UUID{},
		lastSeen:    map[uuid.UUID]time.Time{},
		preferences: map[uuid.UUID]Preferences{},
	}
}

func (s *fakeStore) Create(_ context.Context, profile Profile, tokenHash []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.failWith != nil {
		return s.failWith
	}
	s.profiles[profile.ID] = profile
	s.hashes[string(tokenHash)] = profile.ID
	s.lastSeen[profile.ID] = profile.CreatedAt.Time
	return nil
}

func (s *fakeStore) FindByTokenHash(_ context.Context, tokenHash []byte) (Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.failWith != nil {
		return Credential{}, s.failWith
	}
	id, ok := s.hashes[string(tokenHash)]
	if !ok {
		return Credential{}, ErrNotFound
	}
	return Credential{ProfileID: id, TokenHash: bytes.Clone(tokenHash), LastSeenAt: s.lastSeen[id]}, nil
}

func (s *fakeStore) Touch(_ context.Context, id uuid.UUID, seenAt time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.lastSeen[id] = seenAt
	s.touches++
	return nil
}

func (s *fakeStore) Get(_ context.Context, id uuid.UUID) (Profile, *Preferences, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	found, ok := s.profiles[id]
	if !ok {
		return Profile{}, nil, ErrNotFound
	}
	if saved, ok := s.preferences[id]; ok {
		return found, &saved, nil
	}
	return found, nil, nil
}

func (s *fakeStore) SavePreferences(_ context.Context, id uuid.UUID, preferences Preferences, _ time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.profiles[id]; !ok {
		return ErrNotFound
	}
	s.preferences[id] = preferences
	return nil
}

func (s *fakeStore) remove(id uuid.UUID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.profiles, id)
}

type clock struct {
	mu  sync.Mutex
	now time.Time
}

func newClock() *clock {
	return &clock{now: time.Date(2026, 1, 15, 9, 0, 0, 123_456_789, time.UTC)}
}

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *clock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func TestCreateReturnsTokenOnceAndStoresOnlyItsHash(t *testing.T) {
	t.Parallel()

	store := newFakeStore()
	service := NewService(store, newClock().Now)

	created, token, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}

	secret, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		t.Fatalf("token is not unpadded base64url: %v", err)
	}
	if len(secret) != 32 {
		t.Errorf("token carries %d random bytes, want 32", len(secret))
	}
	if got := created.CreatedAt.String(); got != "2026-01-15T09:00:00.123Z" {
		t.Errorf("createdAt = %s, want millisecond precision", got)
	}

	want := sha256.Sum256([]byte(token))
	if len(store.hashes) != 1 {
		t.Fatalf("store holds %d hashes, want 1", len(store.hashes))
	}
	for stored := range store.hashes {
		if stored != string(want[:]) {
			t.Error("the stored value is not the SHA-256 of the token")
		}
		if strings.Contains(stored, token) {
			t.Error("the token itself was stored")
		}
	}

	_, second, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if second == token {
		t.Error("two profiles received the same token")
	}
}

func TestAuthenticate(t *testing.T) {
	t.Parallel()

	store := newFakeStore()
	service := NewService(store, newClock().Now)
	created, token, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}

	got, err := service.Authenticate(context.Background(), token)
	if err != nil || got != created.ID {
		t.Fatalf("Authenticate(valid) = %v, %v; want %v", got, err, created.ID)
	}

	flipped := []byte(token)
	if flipped[0] == 'A' {
		flipped[0] = 'B'
	} else {
		flipped[0] = 'A'
	}
	invalid := map[string]string{
		"empty":             "",
		"wrong token":       string(flipped),
		"too short":         token[:len(token)-1],
		"too long":          token + "A",
		"padded":            token[:len(token)-1] + "=",
		"not base64url":     strings.Repeat("!", len(token)),
		"standard alphabet": strings.Repeat("+", len(token)),
		"very long":         strings.Repeat("A", 100_000),
	}
	for name, candidate := range invalid {
		if _, err := service.Authenticate(context.Background(), candidate); !errors.Is(err, ErrInvalidToken) {
			t.Errorf("%s: error = %v, want ErrInvalidToken", name, err)
		}
	}
}

func TestAuthenticateRejectsMismatchedStoredHash(t *testing.T) {
	t.Parallel()

	// A store that returns a row whose hash is not the one asked for must
	// not be trusted: the service compares the hashes itself.
	store := &mismatchStore{fakeStore: newFakeStore()}
	service := NewService(store, newClock().Now)
	_, token, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if _, err := service.Authenticate(context.Background(), token); !errors.Is(err, ErrInvalidToken) {
		t.Errorf("error = %v, want ErrInvalidToken", err)
	}
}

type mismatchStore struct {
	*fakeStore
}

func (s *mismatchStore) FindByTokenHash(ctx context.Context, tokenHash []byte) (Credential, error) {
	credential, err := s.fakeStore.FindByTokenHash(ctx, tokenHash)
	if err == nil {
		credential.TokenHash[0] ^= 0xff
	}
	return credential, err
}

func TestAuthenticateStoreFailureIsNotAnAuthFailure(t *testing.T) {
	t.Parallel()

	store := newFakeStore()
	service := NewService(store, newClock().Now)
	_, token, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	store.failWith = errors.New("connection refused")

	_, err = service.Authenticate(context.Background(), token)
	if err == nil || errors.Is(err, ErrInvalidToken) {
		t.Errorf("error = %v, want the store failure, not ErrInvalidToken", err)
	}
}

func TestAuthenticateThrottlesLastSeenWrites(t *testing.T) {
	t.Parallel()

	store := newFakeStore()
	clock := newClock()
	service := NewService(store, clock.Now)
	_, token, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}

	for range 5 {
		if _, err := service.Authenticate(context.Background(), token); err != nil {
			t.Fatalf("Authenticate: %v", err)
		}
	}
	if store.touches != 0 {
		t.Errorf("touches = %d right after creation, want 0", store.touches)
	}

	clock.Advance(touchInterval)
	for range 5 {
		if _, err := service.Authenticate(context.Background(), token); err != nil {
			t.Fatalf("Authenticate: %v", err)
		}
	}
	if store.touches != 1 {
		t.Errorf("touches = %d after the interval, want exactly 1", store.touches)
	}
}

func TestPreferencesValidate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		preferences Preferences
		wantField   string
	}{
		{Preferences{"en", "system"}, ""},
		{Preferences{"vi", "on"}, ""},
		{Preferences{"vi", "off"}, ""},
		{Preferences{"", "system"}, "locale"},
		{Preferences{"fr", "system"}, "locale"},
		{Preferences{"EN", "system"}, "locale"},
		{Preferences{"en", ""}, "reducedMotion"},
		{Preferences{"en", "reduce"}, "reducedMotion"},
		{Preferences{"en", "true"}, "reducedMotion"},
	}
	for _, tt := range tests {
		err := tt.preferences.Validate()
		var invalid *InvalidPreferencesError
		switch {
		case tt.wantField == "" && err != nil:
			t.Errorf("%+v: unexpected error %v", tt.preferences, err)
		case tt.wantField != "" && (!errors.As(err, &invalid) || invalid.Field != tt.wantField):
			t.Errorf("%+v: error = %v, want a problem with %s", tt.preferences, err, tt.wantField)
		}
	}
}

// api is the profile handler mounted the way cmd/api mounts it.
type api struct {
	handler http.Handler
	store   *fakeStore
	clock   *clock
}

func newAPI(t *testing.T, createLimit int) *api {
	t.Helper()
	store := newFakeStore()
	clock := newClock()
	service := NewService(store, clock.Now)

	mux := http.NewServeMux()
	limiter := httpx.NewRateLimiter(createLimit, time.Minute, clock.Now)
	NewHandler(service, limiter).Register(mux, httpx.RequireBearer(service.Authenticator()))
	return &api{handler: httpx.JSONFallback(mux), store: store, clock: clock}
}

func (a *api) do(method, path, token, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	a.handler.ServeHTTP(rec, req)
	return rec
}

func (a *api) createProfile(t *testing.T) (id, token string) {
	t.Helper()
	rec := a.do(http.MethodPost, "/api/v1/profiles", "", "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("create profile: status = %d (%s)", rec.Code, rec.Body.String())
	}
	var body struct {
		Profile struct {
			ID string `json:"id"`
		} `json:"profile"`
		Token string `json:"token"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return body.Profile.ID, body.Token
}

func errorCode(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("body is not an error envelope: %v (%s)", err, rec.Body.String())
	}
	if body.Error.Code == "" || body.Error.Message == "" {
		t.Fatalf("error envelope is incomplete: %s", rec.Body.String())
	}
	return body.Error.Code
}

func TestCreateProfileEndpoint(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	rec := a.do(http.MethodPost, "/api/v1/profiles", "", "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (%s)", rec.Code, rec.Body.String())
	}

	// Exactly {"profile":{"id","createdAt"},"token"}.
	var top map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &top); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(top) != 2 || top["profile"] == nil || top["token"] == nil {
		t.Fatalf("body = %s, want exactly profile and token", rec.Body.String())
	}
	var profileFields map[string]string
	if err := json.Unmarshal(top["profile"], &profileFields); err != nil {
		t.Fatalf("decode profile: %v", err)
	}
	if len(profileFields) != 2 {
		t.Errorf("profile = %s, want exactly id and createdAt", top["profile"])
	}
	if _, err := uuid.Parse(profileFields["id"]); err != nil {
		t.Errorf("profile.id = %q is not a UUID", profileFields["id"])
	}
	if profileFields["createdAt"] != "2026-01-15T09:00:00.123Z" {
		t.Errorf("profile.createdAt = %q", profileFields["createdAt"])
	}
	var token string
	if err := json.Unmarshal(top["token"], &token); err != nil || len(token) != 43 {
		t.Errorf("token = %s, want a 43-character string", top["token"])
	}
}

func TestCreateProfileIsRateLimitedPerAddress(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 3)
	for i := range 3 {
		if rec := a.do(http.MethodPost, "/api/v1/profiles", "", ""); rec.Code != http.StatusCreated {
			t.Fatalf("request %d: status = %d, want 201", i+1, rec.Code)
		}
	}
	rec := a.do(http.MethodPost, "/api/v1/profiles", "", "")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
	if code := errorCode(t, rec); code != "rate_limited" {
		t.Errorf("code = %q", code)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Error("Retry-After is missing")
	}
	if len(a.store.profiles) != 3 {
		t.Errorf("%d profiles were stored, want 3", len(a.store.profiles))
	}

	a.clock.Advance(time.Minute)
	if rec := a.do(http.MethodPost, "/api/v1/profiles", "", ""); rec.Code != http.StatusCreated {
		t.Errorf("after the window: status = %d, want 201", rec.Code)
	}
}

func TestMeRequiresAuth(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	_, token := a.createProfile(t)

	routes := []struct{ method, path string }{
		{http.MethodGet, "/api/v1/me"},
		{http.MethodPut, "/api/v1/me/preferences"},
	}
	for _, route := range routes {
		for name, credential := range map[string]string{
			"no token":      "",
			"unknown token": strings.Repeat("A", 43),
			"mangled token": token[:42],
		} {
			rec := a.do(route.method, route.path, credential, `{"locale":"vi","reducedMotion":"on"}`)
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("%s %s with %s: status = %d, want 401", route.method, route.path, name, rec.Code)
				continue
			}
			if code := errorCode(t, rec); code != "unauthorized" {
				t.Errorf("%s %s with %s: code = %q", route.method, route.path, name, code)
			}
		}
	}
	if len(a.store.preferences) != 0 {
		t.Error("an unauthenticated request changed preferences")
	}
}

func TestMeAndPreferences(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	id, token := a.createProfile(t)

	rec := a.do(http.MethodGet, "/api/v1/me", token, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /me: status = %d (%s)", rec.Code, rec.Body.String())
	}
	want := `{"profile":{"id":"` + id + `","createdAt":"2026-01-15T09:00:00.123Z"},"preferences":{"locale":"en","reducedMotion":"system"}}`
	if rec.Body.String() != want {
		t.Errorf("GET /me =\n %s\nwant the defaults\n %s", rec.Body.String(), want)
	}
	if strings.Contains(rec.Body.String(), token) {
		t.Error("GET /me must never return the token")
	}

	rec = a.do(http.MethodPut, "/api/v1/me/preferences", token, `{"locale":"vi","reducedMotion":"on"}`)
	if rec.Code != http.StatusOK || rec.Body.String() != `{"locale":"vi","reducedMotion":"on"}` {
		t.Fatalf("PUT preferences = %d %s", rec.Code, rec.Body.String())
	}

	rec = a.do(http.MethodGet, "/api/v1/me", token, "")
	if !strings.Contains(rec.Body.String(), `"preferences":{"locale":"vi","reducedMotion":"on"}`) {
		t.Errorf("GET /me after PUT = %s", rec.Body.String())
	}
}

func TestPutPreferencesValidation(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	_, token := a.createProfile(t)

	tests := []struct {
		name     string
		body     string
		wantCode string
	}{
		{"unknown locale", `{"locale":"fr","reducedMotion":"on"}`, "invalid_preferences"},
		{"unknown reducedMotion", `{"locale":"en","reducedMotion":"sometimes"}`, "invalid_preferences"},
		{"missing locale", `{"reducedMotion":"on"}`, "invalid_preferences"},
		{"missing reducedMotion", `{"locale":"en"}`, "invalid_preferences"},
		{"null locale", `{"locale":null,"reducedMotion":"on"}`, "invalid_preferences"},
		{"empty object", `{}`, "invalid_preferences"},
		{"boolean reducedMotion", `{"locale":"en","reducedMotion":true}`, "invalid_json"},
		{"empty body", ``, "invalid_json"},
		{"malformed", `{"locale":`, "invalid_json"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := a.do(http.MethodPut, "/api/v1/me/preferences", token, tt.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400 (%s)", rec.Code, rec.Body.String())
			}
			if code := errorCode(t, rec); code != tt.wantCode {
				t.Errorf("code = %q, want %q", code, tt.wantCode)
			}
		})
	}
	if len(a.store.preferences) != 0 {
		t.Error("a rejected request stored preferences")
	}
}

func TestPreferencesChangedHookRunsOnlyAfterASave(t *testing.T) {
	t.Parallel()

	service := NewService(newFakeStore(), newClock().Now)
	created, _, err := service.Create(context.Background())
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	type call struct {
		id          string
		preferences Preferences
	}
	var calls []call
	service.OnPreferencesChanged(func(id uuid.UUID, preferences Preferences) {
		calls = append(calls, call{id.String(), preferences})
	})

	if _, err := service.UpdatePreferences(context.Background(), created.ID, Preferences{Locale: "fr", ReducedMotion: "on"}); err == nil {
		t.Fatal("an invalid locale was accepted")
	}
	if _, err := service.UpdatePreferences(context.Background(), uuid.New(), Preferences{Locale: "vi", ReducedMotion: "on"}); err == nil {
		t.Fatal("preferences were saved for an unknown profile")
	}
	if len(calls) != 0 {
		t.Fatalf("hook ran %d times for failed updates", len(calls))
	}

	saved := Preferences{Locale: "vi", ReducedMotion: "off"}
	if _, err := service.UpdatePreferences(context.Background(), created.ID, saved); err != nil {
		t.Fatalf("UpdatePreferences: %v", err)
	}
	if len(calls) != 1 || calls[0] != (call{created.ID.String(), saved}) {
		t.Errorf("hook calls = %+v, want one call with %+v", calls, saved)
	}
}

func TestProfileRemovedAfterAuthentication(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	id, token := a.createProfile(t)
	// The token row is still found, but the profile row is gone.
	a.store.remove(uuid.MustParse(id))

	rec := a.do(http.MethodGet, "/api/v1/me", token, "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404 (%s)", rec.Code, rec.Body.String())
	}
	if code := errorCode(t, rec); code != "profile_not_found" {
		t.Errorf("code = %q", code)
	}
}

func TestCreateProfileStoreFailureIs500(t *testing.T) {
	t.Parallel()

	a := newAPI(t, 10)
	a.store.failWith = errors.New("dial tcp 10.0.0.7:5432: connection refused")

	rec := a.do(http.MethodPost, "/api/v1/profiles", "", "")
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if code := errorCode(t, rec); code != "internal_error" {
		t.Errorf("code = %q", code)
	}
	if strings.Contains(rec.Body.String(), "10.0.0.7") {
		t.Errorf("internal detail leaked: %s", rec.Body.String())
	}
}
