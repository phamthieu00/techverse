// Package profile owns anonymous device profiles: creating one, authenticating
// its bearer token and storing its preferences. There are no accounts.
package profile

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/platform/apitime"
)

// Errors returned by the service.
var (
	// ErrNotFound means the profile does not exist.
	ErrNotFound = errors.New("profile not found")
	// ErrInvalidToken means the bearer token is malformed or unknown.
	ErrInvalidToken = errors.New("invalid profile token")
)

const (
	// tokenBytes is the amount of randomness in a bearer token.
	tokenBytes = 32
	// tokenLength is the length of an encoded token: unpadded base64url.
	tokenLength = (tokenBytes*8 + 5) / 6
	// touchInterval limits how often last_seen_at is written.
	touchInterval = 10 * time.Minute
)

// Profile is an anonymous device profile.
type Profile struct {
	ID        uuid.UUID    `json:"id"`
	CreatedAt apitime.Time `json:"createdAt"`
}

// Preferences are the settings a profile carries between devices.
type Preferences struct {
	Locale        string `json:"locale"`
	ReducedMotion string `json:"reducedMotion"`
}

// DefaultPreferences are used until a profile saves its own.
func DefaultPreferences() Preferences {
	return Preferences{Locale: "en", ReducedMotion: "system"}
}

// InvalidPreferencesError names the preference that was rejected.
type InvalidPreferencesError struct {
	Field   string
	Problem string
}

// Error implements error.
func (e *InvalidPreferencesError) Error() string {
	return e.Field + " " + e.Problem
}

// Validate checks that both preferences hold a known value.
func (p Preferences) Validate() error {
	switch p.Locale {
	case "en", "vi":
	default:
		return &InvalidPreferencesError{Field: "locale", Problem: `must be "en" or "vi"`}
	}
	switch p.ReducedMotion {
	case "system", "on", "off":
	default:
		return &InvalidPreferencesError{Field: "reducedMotion", Problem: `must be "system", "on" or "off"`}
	}
	return nil
}

// Credential is what the store knows about a token.
type Credential struct {
	ProfileID  uuid.UUID
	TokenHash  []byte
	LastSeenAt time.Time
}

// Store is the persistence the service needs.
type Store interface {
	// Create inserts a new profile with the hash of its token.
	Create(ctx context.Context, profile Profile, tokenHash []byte) error
	// FindByTokenHash returns ErrNotFound when no profile has that hash.
	FindByTokenHash(ctx context.Context, tokenHash []byte) (Credential, error)
	// Touch records that the profile was seen.
	Touch(ctx context.Context, id uuid.UUID, seenAt time.Time) error
	// Get returns the profile and its preferences, or ErrNotFound. Preferences
	// that were never saved are reported as nil.
	Get(ctx context.Context, id uuid.UUID) (Profile, *Preferences, error)
	// SavePreferences replaces the profile's preferences, or returns ErrNotFound.
	SavePreferences(ctx context.Context, id uuid.UUID, preferences Preferences, updatedAt time.Time) error
}

// Service implements the profile use cases.
type Service struct {
	store Store
	now   func() time.Time
	// changed, when set, is told about every successful preferences update.
	changed func(id uuid.UUID, preferences Preferences)
}

// OnPreferencesChanged registers fn to be called after preferences are saved,
// so the realtime hub can tell the profile's other sessions. Call it before
// the service handles requests.
func (s *Service) OnPreferencesChanged(fn func(id uuid.UUID, preferences Preferences)) {
	s.changed = fn
}

// NewService returns a Service. now is the clock; pass time.Now outside tests.
func NewService(store Store, now func() time.Time) *Service {
	return &Service{store: store, now: now}
}

// Create makes a new profile and returns its bearer token. The token cannot be
// recovered later: only its hash is stored.
func (s *Service) Create(ctx context.Context) (Profile, string, error) {
	id, err := uuid.NewRandom()
	if err != nil {
		return Profile{}, "", fmt.Errorf("generate profile id: %w", err)
	}
	secret := make([]byte, tokenBytes)
	if _, err := rand.Read(secret); err != nil {
		return Profile{}, "", fmt.Errorf("generate profile token: %w", err)
	}
	token := base64.RawURLEncoding.EncodeToString(secret)

	created := Profile{ID: id, CreatedAt: apitime.New(s.now())}
	if err := s.store.Create(ctx, created, hashToken(token)); err != nil {
		return Profile{}, "", fmt.Errorf("store profile: %w", err)
	}
	return created, token, nil
}

// Authenticate resolves a bearer token to its profile id. It returns
// ErrInvalidToken for a malformed or unknown token.
func (s *Service) Authenticate(ctx context.Context, token string) (uuid.UUID, error) {
	if !wellFormedToken(token) {
		return uuid.Nil, ErrInvalidToken
	}
	hash := hashToken(token)
	credential, err := s.store.FindByTokenHash(ctx, hash)
	if errors.Is(err, ErrNotFound) {
		return uuid.Nil, ErrInvalidToken
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("look up profile token: %w", err)
	}
	if subtle.ConstantTimeCompare(credential.TokenHash, hash) != 1 {
		return uuid.Nil, ErrInvalidToken
	}

	now := s.now()
	if now.Sub(credential.LastSeenAt) >= touchInterval {
		if err := s.store.Touch(ctx, credential.ProfileID, now); err != nil {
			return uuid.Nil, fmt.Errorf("record profile activity: %w", err)
		}
	}
	return credential.ProfileID, nil
}

// Get returns a profile with its preferences, falling back to the defaults.
func (s *Service) Get(ctx context.Context, id uuid.UUID) (Profile, Preferences, error) {
	found, saved, err := s.store.Get(ctx, id)
	if err != nil {
		return Profile{}, Preferences{}, fmt.Errorf("load profile: %w", err)
	}
	if saved == nil {
		return found, DefaultPreferences(), nil
	}
	return found, *saved, nil
}

// UpdatePreferences validates and stores the preferences of a profile.
func (s *Service) UpdatePreferences(ctx context.Context, id uuid.UUID, preferences Preferences) (Preferences, error) {
	if err := preferences.Validate(); err != nil {
		return Preferences{}, err
	}
	if err := s.store.SavePreferences(ctx, id, preferences, s.now()); err != nil {
		return Preferences{}, fmt.Errorf("save preferences: %w", err)
	}
	if s.changed != nil {
		s.changed(id, preferences)
	}
	return preferences, nil
}

func hashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// wellFormedToken is a cheap shape check that keeps garbage away from the
// database: 43 characters of the URL-safe base64 alphabet.
func wellFormedToken(token string) bool {
	if len(token) != tokenLength {
		return false
	}
	for i := range len(token) {
		c := token[i]
		switch {
		case c >= 'a' && c <= 'z', c >= 'A' && c <= 'Z', c >= '0' && c <= '9', c == '-', c == '_':
		default:
			return false
		}
	}
	return true
}
