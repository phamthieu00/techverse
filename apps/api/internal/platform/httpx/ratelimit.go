package httpx

import (
	"math"
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"sync"
	"time"
)

// RateLimiter is an in-memory token bucket per key. It is meant for the few
// unauthenticated endpoints that create state.
type RateLimiter struct {
	capacity float64
	perToken time.Duration
	window   time.Duration
	now      func() time.Time

	mu        sync.Mutex
	buckets   map[string]bucket
	lastSweep time.Time
}

type bucket struct {
	tokens  float64
	updated time.Time
}

// NewRateLimiter allows limit requests per window for each key, refilling
// continuously. now is the clock; pass time.Now outside tests.
func NewRateLimiter(limit int, window time.Duration, now func() time.Time) *RateLimiter {
	if limit < 1 {
		limit = 1
	}
	return &RateLimiter{
		capacity:  float64(limit),
		perToken:  window / time.Duration(limit),
		window:    window,
		now:       now,
		buckets:   make(map[string]bucket),
		lastSweep: now(),
	}
}

// Allow spends one token for key. When the bucket is empty it reports how long
// to wait for the next token.
func (l *RateLimiter) Allow(key string) (bool, time.Duration) {
	now := l.now()

	l.mu.Lock()
	defer l.mu.Unlock()

	l.sweep(now)

	b, ok := l.buckets[key]
	if !ok {
		b = bucket{tokens: l.capacity, updated: now}
	} else {
		b.tokens = l.refilled(b, now)
		b.updated = now
	}
	if b.tokens < 1 {
		l.buckets[key] = b
		wait := time.Duration((1 - b.tokens) * float64(l.perToken))
		return false, wait
	}
	b.tokens--
	l.buckets[key] = b
	return true, 0
}

func (l *RateLimiter) refilled(b bucket, now time.Time) float64 {
	elapsed := now.Sub(b.updated)
	if elapsed <= 0 {
		return b.tokens
	}
	return math.Min(l.capacity, b.tokens+float64(elapsed)/float64(l.perToken))
}

// sweep forgets keys whose bucket has refilled completely, at most once per
// window, so the map cannot grow without bound.
func (l *RateLimiter) sweep(now time.Time) {
	if now.Sub(l.lastSweep) < l.window {
		return
	}
	l.lastSweep = now
	for key, b := range l.buckets {
		if l.refilled(b, now) >= l.capacity {
			delete(l.buckets, key)
		}
	}
}

// RateLimit rejects requests over the limit with 429 and a Retry-After header.
func RateLimit(limiter *RateLimiter, key func(*http.Request) string) Middleware {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ok, wait := limiter.Allow(key(r))
			if !ok {
				seconds := int(math.Ceil(wait.Seconds()))
				if seconds < 1 {
					seconds = 1
				}
				w.Header().Set("Retry-After", strconv.Itoa(seconds))
				WriteError(w, http.StatusTooManyRequests, "rate_limited", "too many requests, try again later")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// ClientIP returns the address of the directly connected peer, which is the
// only address a client cannot forge. IPv6 addresses are reduced to their /64
// so that one host cannot rotate through its own prefix. Forwarding headers
// are deliberately ignored.
func ClientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return host
	}
	addr = addr.Unmap().WithZone("")
	if addr.Is6() {
		if prefix, err := addr.Prefix(64); err == nil {
			return prefix.String()
		}
	}
	return addr.String()
}
