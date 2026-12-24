// Package realtime pushes events to a profile's live sessions over WebSocket.
//
// A browser cannot send an Authorization header on a WebSocket handshake, so a
// session first trades its bearer token for a short-lived, single-use ticket
// and presents that ticket in the query string instead.
package realtime

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/google/uuid"
)

const (
	// DefaultTicketTTL is how long a ticket can be redeemed.
	DefaultTicketTTL = 30 * time.Second
	// ticketBytes is the amount of randomness in a ticket.
	ticketBytes = 32
	// maxTicketsPerProfile bounds the unredeemed tickets one profile can hold,
	// so a client cannot grow the store by asking in a loop.
	maxTicketsPerProfile = 16
)

// ErrTooManyTickets is returned when a profile already holds the maximum
// number of unredeemed tickets.
var ErrTooManyTickets = errors.New("too many unredeemed tickets for this profile")

type ticket struct {
	profileID uuid.UUID
	expiresAt time.Time
}

// TicketStore keeps one-time tickets in memory. Tickets are stored under the
// SHA-256 of their text, never as the text itself.
type TicketStore struct {
	ttl time.Duration
	now func() time.Time

	mu         sync.Mutex
	tickets    map[[sha256.Size]byte]ticket
	perProfile map[uuid.UUID]int
}

// NewTicketStore returns an empty store. now is the clock; pass time.Now
// outside tests.
func NewTicketStore(ttl time.Duration, now func() time.Time) *TicketStore {
	return &TicketStore{
		ttl:        ttl,
		now:        now,
		tickets:    make(map[[sha256.Size]byte]ticket),
		perProfile: make(map[uuid.UUID]int),
	}
}

// Issue creates a ticket bound to profileID and returns it with its expiry.
func (s *TicketStore) Issue(profileID uuid.UUID) (string, time.Time, error) {
	secret := make([]byte, ticketBytes)
	if _, err := rand.Read(secret); err != nil {
		return "", time.Time{}, fmt.Errorf("generate ticket: %w", err)
	}
	text := base64.RawURLEncoding.EncodeToString(secret)
	now := s.now()
	expiresAt := now.Add(s.ttl)

	s.mu.Lock()
	defer s.mu.Unlock()

	if s.perProfile[profileID] >= maxTicketsPerProfile {
		s.sweepLocked(now)
		if s.perProfile[profileID] >= maxTicketsPerProfile {
			return "", time.Time{}, ErrTooManyTickets
		}
	}
	s.tickets[sha256.Sum256([]byte(text))] = ticket{profileID: profileID, expiresAt: expiresAt}
	s.perProfile[profileID]++
	return text, expiresAt, nil
}

// Consume redeems a ticket. It succeeds at most once per ticket and only
// before the ticket expires.
func (s *TicketStore) Consume(text string) (uuid.UUID, bool) {
	if text == "" {
		return uuid.Nil, false
	}
	key := sha256.Sum256([]byte(text))
	now := s.now()

	s.mu.Lock()
	defer s.mu.Unlock()

	found, ok := s.tickets[key]
	if !ok {
		return uuid.Nil, false
	}
	s.removeLocked(key, found)
	if !now.Before(found.expiresAt) {
		return uuid.Nil, false
	}
	return found.profileID, true
}

// Sweep removes expired tickets and reports how many it removed.
func (s *TicketStore) Sweep() int {
	now := s.now()
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sweepLocked(now)
}

// Len reports how many tickets are held, expired or not.
func (s *TicketStore) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.tickets)
}

// Run sweeps expired tickets every interval until ctx is cancelled.
func (s *TicketStore) Run(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.Sweep()
		}
	}
}

func (s *TicketStore) sweepLocked(now time.Time) int {
	removed := 0
	for key, held := range s.tickets {
		if !now.Before(held.expiresAt) {
			s.removeLocked(key, held)
			removed++
		}
	}
	return removed
}

func (s *TicketStore) removeLocked(key [sha256.Size]byte, held ticket) {
	delete(s.tickets, key)
	if s.perProfile[held.profileID] <= 1 {
		delete(s.perProfile, held.profileID)
		return
	}
	s.perProfile[held.profileID]--
}
