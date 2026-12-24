package profile

import (
	"context"
	"errors"
	"net/http"

	"github.com/google/uuid"

	"techverse/apps/api/internal/platform/httpx"
)

// Handler exposes the profile endpoints.
type Handler struct {
	service       *Service
	createLimiter *httpx.RateLimiter
}

// NewHandler returns the HTTP handler. createLimiter throttles profile
// creation per client address.
func NewHandler(service *Service, createLimiter *httpx.RateLimiter) *Handler {
	return &Handler{service: service, createLimiter: createLimiter}
}

// Register adds the routes to mux. auth protects the /me routes.
func (h *Handler) Register(mux *http.ServeMux, auth httpx.Middleware) {
	limit := httpx.RateLimit(h.createLimiter, httpx.ClientIP)
	mux.Handle("POST /api/v1/profiles", limit(http.HandlerFunc(h.create)))
	mux.Handle("GET /api/v1/me", auth(httpx.Authenticated(h.me)))
	mux.Handle("PUT /api/v1/me/preferences", auth(httpx.Authenticated(h.putPreferences)))
}

// Authenticator adapts the service to the bearer-token middleware.
func (s *Service) Authenticator() httpx.Authenticator {
	return httpx.AuthenticatorFunc(func(ctx context.Context, token string) (uuid.UUID, error) {
		id, err := s.Authenticate(ctx, token)
		if errors.Is(err, ErrInvalidToken) {
			return uuid.Nil, httpx.ErrUnauthenticated
		}
		return id, err
	})
}

type createResponse struct {
	Profile Profile `json:"profile"`
	Token   string  `json:"token"`
}

type meResponse struct {
	Profile     Profile     `json:"profile"`
	Preferences Preferences `json:"preferences"`
}

type preferencesRequest struct {
	Locale        *string `json:"locale"`
	ReducedMotion *string `json:"reducedMotion"`
}

func (h *Handler) create(w http.ResponseWriter, r *http.Request) {
	created, token, err := h.service.Create(r.Context())
	if err != nil {
		httpx.Fail(w, r, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, createResponse{Profile: created, Token: token})
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	found, preferences, err := h.service.Get(r.Context(), profileID)
	if err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, meResponse{Profile: found, Preferences: preferences})
}

func (h *Handler) putPreferences(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	var body preferencesRequest
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	if body.Locale == nil || body.ReducedMotion == nil {
		httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, "invalid_preferences",
			"locale and reducedMotion are both required"))
		return
	}
	saved, err := h.service.UpdatePreferences(r.Context(), profileID, Preferences{
		Locale:        *body.Locale,
		ReducedMotion: *body.ReducedMotion,
	})
	if err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, saved)
}

// mapError turns the service's expected errors into client-facing ones.
func mapError(err error) error {
	var invalid *InvalidPreferencesError
	switch {
	case errors.As(err, &invalid):
		return httpx.NewError(http.StatusBadRequest, "invalid_preferences", invalid.Error())
	case errors.Is(err, ErrNotFound):
		// The token was valid a moment ago, so the profile has just been removed.
		return httpx.NewError(http.StatusNotFound, "profile_not_found", "this profile no longer exists")
	default:
		return err
	}
}
