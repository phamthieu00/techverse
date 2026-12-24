package realtime

import (
	"context"
	"encoding/base64"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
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

func TestTicketIsBoundToItsProfileAndSingleUse(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	store := NewTicketStore(DefaultTicketTTL, clock.Now)
	alice, bob := uuid.New(), uuid.New()

	aliceTicket, expiresAt, err := store.Issue(alice)
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}
	bobTicket, _, err := store.Issue(bob)
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	secret, err := base64.RawURLEncoding.DecodeString(aliceTicket)
	if err != nil || len(secret) != 32 {
		t.Errorf("ticket %q should be 32 random bytes in unpadded base64url (err %v, %d bytes)", aliceTicket, err, len(secret))
	}
	if aliceTicket == bobTicket {
		t.Error("two tickets are identical")
	}
	if want := clock.Now().Add(30 * time.Second); !expiresAt.Equal(want) {
		t.Errorf("expiresAt = %v, want %v (30 s after issue)", expiresAt, want)
	}

	if got, ok := store.Consume(aliceTicket); !ok || got != alice {
		t.Fatalf("Consume = %v, %v; want alice's profile", got, ok)
	}
	if _, ok := store.Consume(aliceTicket); ok {
		t.Error("a ticket was accepted twice")
	}
	if got, ok := store.Consume(bobTicket); !ok || got != bob {
		t.Errorf("Consume = %v, %v; want bob's profile", got, ok)
	}
	if store.Len() != 0 {
		t.Errorf("store holds %d tickets after both were used", store.Len())
	}
}

func TestTicketExpires(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		elapsed time.Duration
		wantOK  bool
	}{
		{"immediately", 0, true},
		{"just before the deadline", DefaultTicketTTL - time.Nanosecond, true},
		{"at the deadline", DefaultTicketTTL, false},
		{"long after", time.Hour, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			clock := newFakeClock()
			store := NewTicketStore(DefaultTicketTTL, clock.Now)
			ticket, _, err := store.Issue(uuid.New())
			if err != nil {
				t.Fatalf("Issue: %v", err)
			}
			clock.Advance(tt.elapsed)
			if _, ok := store.Consume(ticket); ok != tt.wantOK {
				t.Errorf("Consume after %v = %v, want %v", tt.elapsed, ok, tt.wantOK)
			}
			// Used or expired, the ticket is gone either way.
			if _, ok := store.Consume(ticket); ok {
				t.Error("the ticket was accepted on a second attempt")
			}
		})
	}
}

func TestConsumeRejectsUnknownTickets(t *testing.T) {
	t.Parallel()

	store := NewTicketStore(DefaultTicketTTL, newFakeClock().Now)
	if _, _, err := store.Issue(uuid.New()); err != nil {
		t.Fatalf("Issue: %v", err)
	}
	for _, candidate := range []string{"", "nope", "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"} {
		if _, ok := store.Consume(candidate); ok {
			t.Errorf("Consume(%q) succeeded", candidate)
		}
	}
	if store.Len() != 1 {
		t.Errorf("a failed attempt removed a ticket: %d left", store.Len())
	}
}

func TestSweepRemovesOnlyExpiredTickets(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	store := NewTicketStore(DefaultTicketTTL, clock.Now)
	profileID := uuid.New()

	for range 3 {
		if _, _, err := store.Issue(profileID); err != nil {
			t.Fatalf("Issue: %v", err)
		}
	}
	clock.Advance(20 * time.Second)
	fresh, _, err := store.Issue(profileID)
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	if removed := store.Sweep(); removed != 0 {
		t.Errorf("Sweep removed %d tickets before any expired", removed)
	}
	clock.Advance(15 * time.Second)
	if removed := store.Sweep(); removed != 3 {
		t.Errorf("Sweep removed %d tickets, want the 3 that expired", removed)
	}
	if store.Len() != 1 {
		t.Errorf("store holds %d tickets, want 1", store.Len())
	}
	if _, ok := store.Consume(fresh); !ok {
		t.Error("Sweep removed a ticket that had not expired")
	}
}

func TestTicketsPerProfileAreCapped(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	store := NewTicketStore(DefaultTicketTTL, clock.Now)
	greedy, other := uuid.New(), uuid.New()

	var held []string
	for i := range maxTicketsPerProfile {
		ticket, _, err := store.Issue(greedy)
		if err != nil {
			t.Fatalf("ticket %d: %v", i+1, err)
		}
		held = append(held, ticket)
	}
	if _, _, err := store.Issue(greedy); !errors.Is(err, ErrTooManyTickets) {
		t.Fatalf("error = %v, want ErrTooManyTickets", err)
	}
	if _, _, err := store.Issue(other); err != nil {
		t.Errorf("another profile was refused: %v", err)
	}

	// Using a ticket frees a slot.
	if _, ok := store.Consume(held[0]); !ok {
		t.Fatal("Consume failed")
	}
	if _, _, err := store.Issue(greedy); err != nil {
		t.Errorf("after using a ticket: %v", err)
	}
	if _, _, err := store.Issue(greedy); !errors.Is(err, ErrTooManyTickets) {
		t.Errorf("error = %v, want ErrTooManyTickets again", err)
	}

	// So does expiry, without waiting for the periodic sweep.
	clock.Advance(DefaultTicketTTL)
	if _, _, err := store.Issue(greedy); err != nil {
		t.Errorf("after the tickets expired: %v", err)
	}
	if store.Len() != 1 {
		t.Errorf("store holds %d tickets, want only the new one", store.Len())
	}
}

func TestConcurrentConsumeHasOneWinner(t *testing.T) {
	t.Parallel()

	store := NewTicketStore(DefaultTicketTTL, newFakeClock().Now)
	ticket, _, err := store.Issue(uuid.New())
	if err != nil {
		t.Fatalf("Issue: %v", err)
	}

	var (
		wg      sync.WaitGroup
		winners atomic.Int32
	)
	for range 32 {
		wg.Go(func() {
			if _, ok := store.Consume(ticket); ok {
				winners.Add(1)
			}
		})
	}
	wg.Wait()
	if got := winners.Load(); got != 1 {
		t.Errorf("%d goroutines redeemed the same ticket, want exactly 1", got)
	}
}

func TestRunSweepsUntilCancelled(t *testing.T) {
	t.Parallel()

	clock := newFakeClock()
	store := NewTicketStore(DefaultTicketTTL, clock.Now)
	if _, _, err := store.Issue(uuid.New()); err != nil {
		t.Fatalf("Issue: %v", err)
	}
	clock.Advance(time.Minute)

	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		store.Run(ctx, 2*time.Millisecond)
	}()

	deadline := time.Now().Add(5 * time.Second)
	for store.Len() != 0 {
		if time.Now().After(deadline) {
			t.Fatal("the expired ticket was never swept")
		}
		time.Sleep(time.Millisecond)
	}

	cancel()
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not return after its context was cancelled")
	}
}
