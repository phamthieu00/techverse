package httpx

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
	"time"
)

// fakeClock is a manually advanced clock, safe for concurrent use.
type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{now: time.Date(2026, 1, 15, 9, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

func TestRateLimiterAllowsBurstThenRefills(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	limiter := NewRateLimiter(10, time.Minute, clock.Now)

	for i := range 10 {
		if ok, _ := limiter.Allow("1.2.3.4"); !ok {
			t.Fatalf("request %d was rejected, want the first 10 allowed", i+1)
		}
	}
	ok, wait := limiter.Allow("1.2.3.4")
	if ok {
		t.Fatal("request 11 was allowed")
	}
	if wait <= 0 || wait > 6*time.Second {
		t.Errorf("wait = %v, want within one refill interval (6s)", wait)
	}

	// Another client is unaffected.
	if ok, _ := limiter.Allow("5.6.7.8"); !ok {
		t.Error("a different key should have its own bucket")
	}

	// One token comes back every 6 seconds.
	clock.Advance(5 * time.Second)
	if ok, _ := limiter.Allow("1.2.3.4"); ok {
		t.Error("allowed before a token was refilled")
	}
	clock.Advance(time.Second)
	if ok, _ := limiter.Allow("1.2.3.4"); !ok {
		t.Error("rejected after a token was refilled")
	}
	if ok, _ := limiter.Allow("1.2.3.4"); ok {
		t.Error("only one token should have been refilled")
	}

	// A long pause refills to the capacity, not beyond.
	clock.Advance(time.Hour)
	allowed := 0
	for range 30 {
		if ok, _ := limiter.Allow("1.2.3.4"); ok {
			allowed++
		}
	}
	if allowed != 10 {
		t.Errorf("after a long pause %d requests were allowed, want 10", allowed)
	}
}

func TestRateLimiterForgetsIdleKeys(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	limiter := NewRateLimiter(10, time.Minute, clock.Now)
	for i := range 500 {
		limiter.Allow("client-" + strconv.Itoa(i))
	}
	if got := len(limiter.buckets); got != 500 {
		t.Fatalf("buckets = %d, want 500", got)
	}
	clock.Advance(2 * time.Minute)
	limiter.Allow("fresh")
	if got := len(limiter.buckets); got != 1 {
		t.Errorf("buckets = %d after the idle keys refilled, want only the fresh one", got)
	}
}

func TestRateLimiterConcurrentUse(t *testing.T) {
	t.Parallel()

	limiter := NewRateLimiter(10, time.Minute, newFakeClock().Now)
	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		allowed int
	)
	for range 50 {
		wg.Go(func() {
			if ok, _ := limiter.Allow("same"); ok {
				mu.Lock()
				allowed++
				mu.Unlock()
			}
		})
	}
	wg.Wait()
	if allowed != 10 {
		t.Errorf("%d concurrent requests were allowed, want exactly 10", allowed)
	}
}

func TestRateLimitMiddleware(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	limiter := NewRateLimiter(2, time.Minute, clock.Now)
	handler := RateLimit(limiter, ClientIP)(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
	}))

	call := func(remoteAddr string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/profiles", nil)
		req.RemoteAddr = remoteAddr
		// A forged forwarding header must not buy a fresh bucket.
		req.Header.Set("X-Forwarded-For", "9.9.9."+strconv.Itoa(len(limiter.buckets)))
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	for i := range 2 {
		if rec := call("203.0.113.7:5000" + strconv.Itoa(i)); rec.Code != http.StatusCreated {
			t.Fatalf("request %d: status = %d, want 201", i+1, rec.Code)
		}
	}
	rec := call("203.0.113.7:50009")
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", rec.Code)
	}
	if got := errorBody(t, rec).Code; got != "rate_limited" {
		t.Errorf("code = %q", got)
	}
	retryAfter, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || retryAfter < 1 || retryAfter > 30 {
		t.Errorf("Retry-After = %q, want 1..30 seconds", rec.Header().Get("Retry-After"))
	}
	if rec := call("198.51.100.1:1234"); rec.Code != http.StatusCreated {
		t.Errorf("another address: status = %d, want 201", rec.Code)
	}
}

func TestClientIP(t *testing.T) {
	t.Parallel()

	tests := []struct {
		remoteAddr string
		want       string
	}{
		{"203.0.113.7:51000", "203.0.113.7"},
		{"[::ffff:203.0.113.7]:51000", "203.0.113.7"},
		{"[2001:db8:1:2:aaaa:bbbb:cccc:dddd]:443", "2001:db8:1:2::/64"},
		{"[2001:db8:1:2::1]:443", "2001:db8:1:2::/64"},
		{"[fe80::1%en0]:443", "fe80::/64"},
		{"[::1]:8088", "::/64"},
		{"not-an-address", "not-an-address"},
	}
	for _, tt := range tests {
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.RemoteAddr = tt.remoteAddr
		req.Header.Set("X-Forwarded-For", "1.1.1.1")
		req.Header.Set("X-Real-Ip", "1.1.1.1")
		if got := ClientIP(req); got != tt.want {
			t.Errorf("ClientIP(%q) = %q, want %q", tt.remoteAddr, got, tt.want)
		}
	}
}
