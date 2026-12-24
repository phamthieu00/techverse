package httpx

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
	"testing"

	"github.com/google/uuid"
)

// errorBody decodes the error envelope and fails the test if the response is
// anything else.
func errorBody(t *testing.T, rec *httptest.ResponseRecorder) errorDetail {
	t.Helper()
	if got := rec.Header().Get("Content-Type"); got != "application/json" {
		t.Errorf("Content-Type = %q, want application/json", got)
	}
	var top map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &top); err != nil {
		t.Fatalf("body is not JSON: %v (%s)", err, rec.Body.String())
	}
	if len(top) != 1 || top["error"] == nil {
		t.Fatalf("body = %s, want exactly {\"error\":{...}}", rec.Body.String())
	}
	var fields map[string]string
	if err := json.Unmarshal(top["error"], &fields); err != nil {
		t.Fatalf("error is not an object of strings: %s", top["error"])
	}
	if len(fields) != 2 || fields["code"] == "" || fields["message"] == "" {
		t.Fatalf("error = %s, want exactly a code and a message", top["error"])
	}
	return errorDetail{Code: fields["code"], Message: fields["message"]}
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestRequestID(t *testing.T) {
	t.Parallel()

	var seen string
	handler := RequestID(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		seen = RequestIDFrom(r.Context())
	}))

	tests := []struct {
		name     string
		incoming string
		wantKept bool
	}{
		{"generated when absent", "", false},
		{"sane id is kept", "req-123_abc.DEF", true},
		{"id with spaces is replaced", "bad id", false},
		{"id with a newline is replaced", "bad\nid", false},
		{"overlong id is replaced", strings.Repeat("a", 65), false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			if tt.incoming != "" {
				req.Header.Set(RequestIDHeader, tt.incoming)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			got := rec.Header().Get(RequestIDHeader)
			if got == "" || got != seen {
				t.Fatalf("response id %q and context id %q should match and be set", got, seen)
			}
			if tt.wantKept && got != tt.incoming {
				t.Errorf("id = %q, want the incoming %q", got, tt.incoming)
			}
			if !tt.wantKept {
				if _, err := uuid.Parse(got); err != nil {
					t.Errorf("generated id %q is not a UUID", got)
				}
			}
		})
	}
}

func TestRecoverTurnsPanicInto500(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	handler := Chain(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("secret internal detail")
	}), RequestID, AccessLog(logger), Recover)

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/boom", nil))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	body := errorBody(t, rec)
	if body.Code != "internal_error" {
		t.Errorf("code = %q", body.Code)
	}
	if strings.Contains(rec.Body.String(), "secret") {
		t.Errorf("the panic value leaked to the client: %s", rec.Body.String())
	}
	if !strings.Contains(logs.String(), "secret internal detail") || !strings.Contains(logs.String(), "panic in handler") {
		t.Errorf("the panic should be logged, got: %s", logs.String())
	}
}

func TestRecoverDoesNotWriteAfterHeaders(t *testing.T) {
	t.Parallel()

	handler := Chain(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte("partial"))
		panic("late")
	}), AccessLog(discardLogger()), Recover)

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusAccepted || rec.Body.String() != "partial" {
		t.Errorf("response = %d %q, want the partial response left alone", rec.Code, rec.Body.String())
	}
}

func TestRecoverPropagatesAbortHandler(t *testing.T) {
	t.Parallel()

	handler := Recover(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic(http.ErrAbortHandler)
	}))
	defer func() {
		if recovered := recover(); recovered != http.ErrAbortHandler {
			t.Errorf("recovered %v, want http.ErrAbortHandler to propagate", recovered)
		}
	}()
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
}

func TestAccessLogOmitsQueryString(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	handler := Chain(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	}), RequestID, AccessLog(logger))

	req := httptest.NewRequest(http.MethodGet, "/api/v1/realtime?ticket=super-secret-ticket", nil)
	req.Header.Set("Authorization", "Bearer super-secret-token")
	handler.ServeHTTP(httptest.NewRecorder(), req)

	line := logs.String()
	if strings.Contains(line, "super-secret") {
		t.Errorf("the access log leaks a credential: %s", line)
	}
	var entry map[string]any
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		t.Fatalf("log line is not JSON: %v (%s)", err, line)
	}
	if entry["path"] != "/api/v1/realtime" || entry["status"] != float64(http.StatusTeapot) || entry["request_id"] == "" {
		t.Errorf("unexpected log entry: %v", entry)
	}
}

func TestStatusRecorderUnwraps(t *testing.T) {
	t.Parallel()

	inner := httptest.NewRecorder()
	rec := &statusRecorder{ResponseWriter: inner}
	if rec.Unwrap() != http.ResponseWriter(inner) {
		t.Error("Unwrap must return the wrapped writer so connections can be hijacked")
	}
	// http.ResponseController finds Flush through Unwrap.
	if err := http.NewResponseController(rec).Flush(); err != nil {
		t.Errorf("Flush through the recorder: %v", err)
	}
}

func TestBodyLimitAndDecodeJSON(t *testing.T) {
	t.Parallel()

	const limit = 64
	type payload struct {
		Name string `json:"name"`
	}
	handler := BodyLimit(limit)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body payload
		if err := DecodeJSON(r, &body); err != nil {
			Fail(w, r, err)
			return
		}
		WriteJSON(w, http.StatusOK, body)
	}))

	padded := func(size int) string {
		prefix, suffix := `{"name":"`, `"}`
		return prefix + strings.Repeat("a", size-len(prefix)-len(suffix)) + suffix
	}

	tests := []struct {
		name       string
		body       io.Reader
		wantStatus int
		wantCode   string
	}{
		{"valid", strings.NewReader(`{"name":"ok"}`), http.StatusOK, ""},
		{"exactly at the limit", strings.NewReader(padded(limit)), http.StatusOK, ""},
		{"one byte over, declared length", strings.NewReader(padded(limit + 1)), http.StatusRequestEntityTooLarge, "payload_too_large"},
		// io.MultiReader hides the length, as a chunked upload would.
		{"over the limit, undeclared length", io.MultiReader(strings.NewReader(padded(limit * 4))), http.StatusRequestEntityTooLarge, "payload_too_large"},
		{"small JSON followed by a flood of whitespace", io.MultiReader(strings.NewReader(`{"name":"ok"}` + strings.Repeat(" ", limit*4))), http.StatusRequestEntityTooLarge, "payload_too_large"},
		{"empty body", strings.NewReader(""), http.StatusBadRequest, "invalid_json"},
		{"malformed", strings.NewReader(`{"name":`), http.StatusBadRequest, "invalid_json"},
		{"not json", strings.NewReader(`name=ok`), http.StatusBadRequest, "invalid_json"},
		{"wrong type", strings.NewReader(`{"name":5}`), http.StatusBadRequest, "invalid_json"},
		{"two documents", strings.NewReader(`{"name":"a"}{"name":"b"}`), http.StatusBadRequest, "invalid_json"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/", tt.body))
			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d (%s)", rec.Code, tt.wantStatus, rec.Body.String())
			}
			if tt.wantCode != "" {
				if got := errorBody(t, rec).Code; got != tt.wantCode {
					t.Errorf("code = %q, want %q", got, tt.wantCode)
				}
			}
		})
	}
}

func TestFailHidesInternalErrors(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logs, nil))
	handler := Chain(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		Fail(w, r, errors.New(`pq: relation "profiles" does not exist at 10.0.0.7`))
	}), RequestID, AccessLog(logger))

	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	body := errorBody(t, rec)
	if body.Code != "internal_error" || body.Message != "internal server error" {
		t.Errorf("body = %+v", body)
	}
	if strings.Contains(rec.Body.String(), "profiles") {
		t.Errorf("internal detail leaked: %s", rec.Body.String())
	}
	if !strings.Contains(logs.String(), "does not exist") {
		t.Errorf("the cause should be logged: %s", logs.String())
	}
}

func TestFailKeepsClientErrors(t *testing.T) {
	t.Parallel()

	rec := httptest.NewRecorder()
	wrapped := errors.Join(errors.New("context"), NewError(http.StatusConflict, "already_done", "nothing to do"))
	Fail(rec, httptest.NewRequest(http.MethodGet, "/", nil), wrapped)
	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409", rec.Code)
	}
	if body := errorBody(t, rec); body.Code != "already_done" || body.Message != "nothing to do" {
		t.Errorf("body = %+v", body)
	}
}

func TestRequireBearer(t *testing.T) {
	t.Parallel()

	profileID := uuid.MustParse("7f1c2a3b-4d5e-4f60-8a9b-0c1d2e3f4a5b")
	auth := AuthenticatorFunc(func(_ context.Context, token string) (uuid.UUID, error) {
		switch token {
		case "good-token":
			return profileID, nil
		case "db-down":
			return uuid.Nil, errors.New("connection refused to 10.0.0.7:5432")
		default:
			return uuid.Nil, ErrUnauthenticated
		}
	})
	handler := RequireBearer(auth)(Authenticated(func(w http.ResponseWriter, _ *http.Request, id uuid.UUID) {
		WriteJSON(w, http.StatusOK, map[string]string{"profileId": id.String()})
	}))

	tests := []struct {
		name       string
		header     string
		wantStatus int
	}{
		{"no header", "", http.StatusUnauthorized},
		{"basic scheme", "Basic Z29vZC10b2tlbg==", http.StatusUnauthorized},
		{"scheme only", "Bearer", http.StatusUnauthorized},
		{"empty token", "Bearer ", http.StatusUnauthorized},
		{"two tokens", "Bearer good-token extra", http.StatusUnauthorized},
		{"unknown token", "Bearer nope", http.StatusUnauthorized},
		{"valid token", "Bearer good-token", http.StatusOK},
		{"scheme is case-insensitive", "bearer good-token", http.StatusOK},
		{"store failure", "Bearer db-down", http.StatusInternalServerError},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
			if tt.header != "" {
				req.Header.Set("Authorization", tt.header)
			}
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)

			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d (%s)", rec.Code, tt.wantStatus, rec.Body.String())
			}
			switch tt.wantStatus {
			case http.StatusOK:
				if !strings.Contains(rec.Body.String(), profileID.String()) {
					t.Errorf("handler did not receive the profile id: %s", rec.Body.String())
				}
			case http.StatusUnauthorized:
				if got := errorBody(t, rec).Code; got != "unauthorized" {
					t.Errorf("code = %q", got)
				}
				if !strings.HasPrefix(rec.Header().Get("WWW-Authenticate"), "Bearer") {
					t.Errorf("WWW-Authenticate = %q", rec.Header().Get("WWW-Authenticate"))
				}
			case http.StatusInternalServerError:
				if strings.Contains(rec.Body.String(), "10.0.0.7") {
					t.Errorf("store error leaked: %s", rec.Body.String())
				}
			}
		})
	}
}

func TestAuthenticatedWithoutMiddlewareIsAServerError(t *testing.T) {
	t.Parallel()

	called := false
	handler := Authenticated(func(http.ResponseWriter, *http.Request, uuid.UUID) { called = true })
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if called || rec.Code != http.StatusInternalServerError {
		t.Errorf("called = %v, status = %d; want the handler skipped and a 500", called, rec.Code)
	}
}

func TestCORS(t *testing.T) {
	t.Parallel()

	handler := CORS([]string{"http://localhost:5173"})(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))

	t.Run("listed origin gets headers", func(t *testing.T) {
		t.Parallel()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
		req.Header.Set("Origin", "http://localhost:5173")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:5173" {
			t.Errorf("Access-Control-Allow-Origin = %q", got)
		}
		if rec.Header().Get("Access-Control-Allow-Credentials") != "" {
			t.Error("credentials must not be allowed: the API uses bearer tokens, not cookies")
		}
		if rec.Header().Get("Vary") != "Origin" {
			t.Errorf("Vary = %q", rec.Header().Get("Vary"))
		}
	})

	t.Run("listed origin preflight", func(t *testing.T) {
		t.Parallel()
		req := httptest.NewRequest(http.MethodOptions, "/api/v1/me/events", nil)
		req.Header.Set("Origin", "http://localhost:5173")
		req.Header.Set("Access-Control-Request-Method", "POST")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want 204", rec.Code)
		}
		if !strings.Contains(rec.Header().Get("Access-Control-Allow-Headers"), "Authorization") {
			t.Errorf("Allow-Headers = %q", rec.Header().Get("Access-Control-Allow-Headers"))
		}
		if !strings.Contains(rec.Header().Get("Access-Control-Allow-Methods"), "DELETE") {
			t.Errorf("Allow-Methods = %q", rec.Header().Get("Access-Control-Allow-Methods"))
		}
	})

	for _, origin := range []string{"https://evil.example", "http://localhost:5174", "null"} {
		t.Run("unlisted origin "+origin, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/me", nil)
			req.Header.Set("Origin", origin)
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Errorf("status = %d; the request itself should pass through", rec.Code)
			}
			if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
				t.Errorf("Access-Control-Allow-Origin = %q, want none", got)
			}

			preflight := httptest.NewRequest(http.MethodOptions, "/api/v1/me", nil)
			preflight.Header.Set("Origin", origin)
			preflight.Header.Set("Access-Control-Request-Method", "GET")
			rec = httptest.NewRecorder()
			handler.ServeHTTP(rec, preflight)
			if rec.Code == http.StatusNoContent || rec.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Errorf("preflight from an unlisted origin was approved (status %d)", rec.Code)
			}
		})
	}
}

func TestJSONFallback(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /api/v1/things", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
	})
	handler := JSONFallback(mux)

	tests := []struct {
		name, method, path string
		wantStatus         int
		wantCode           string
		wantAllow          string
	}{
		{"match", http.MethodGet, "/healthz", http.StatusOK, "", ""},
		{"unknown path", http.MethodGet, "/nope", http.StatusNotFound, "not_found", ""},
		{"root", http.MethodGet, "/", http.StatusNotFound, "not_found", ""},
		{"wrong method", http.MethodDelete, "/api/v1/things", http.StatusMethodNotAllowed, "method_not_allowed", "POST"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, httptest.NewRequest(tt.method, tt.path, nil))
			if rec.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tt.wantStatus)
			}
			if tt.wantCode != "" {
				if got := errorBody(t, rec).Code; got != tt.wantCode {
					t.Errorf("code = %q, want %q", got, tt.wantCode)
				}
			}
			if got := rec.Header().Get("Allow"); got != tt.wantAllow {
				t.Errorf("Allow = %q, want %q", got, tt.wantAllow)
			}
		})
	}
}

func TestNoStore(t *testing.T) {
	t.Parallel()

	rec := httptest.NewRecorder()
	NoStore(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})).
		ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q", got)
	}
}

func TestWriteJSONWithUnencodableValue(t *testing.T) {
	t.Parallel()

	rec := httptest.NewRecorder()
	WriteJSON(rec, http.StatusOK, map[string]any{"bad": make(chan int)})
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	if got := errorBody(t, rec).Code; got != "internal_error" {
		t.Errorf("code = %q", got)
	}
}
