package progress

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/events"
	"techverse/apps/api/internal/platform/apitime"
	"techverse/apps/api/internal/platform/httpx"
)

// Handler exposes the progress endpoints.
type Handler struct {
	service *Service
}

// NewHandler returns the HTTP handler.
func NewHandler(service *Service) *Handler {
	return &Handler{service: service}
}

// Register adds the routes to mux. Every route is behind auth.
func (h *Handler) Register(mux *http.ServeMux, auth httpx.Middleware) {
	mux.Handle("GET /api/v1/me/progress", auth(httpx.Authenticated(h.snapshot)))
	mux.Handle("DELETE /api/v1/me/progress", auth(httpx.Authenticated(h.reset)))
	mux.Handle("POST /api/v1/me/events", auth(httpx.Authenticated(h.ingest)))
	mux.Handle("GET /api/v1/me/history", auth(httpx.Authenticated(h.history)))
}

type ingestRequest struct {
	Events *[]json.RawMessage `json:"events"`
}

func (h *Handler) snapshot(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	snapshot, err := h.service.Snapshot(r.Context(), profileID)
	if err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, snapshot)
}

func (h *Handler) reset(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	if err := h.service.Reset(r.Context(), profileID); err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) ingest(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	var body ingestRequest
	if err := httpx.DecodeJSON(r, &body); err != nil {
		httpx.Fail(w, r, err)
		return
	}
	if body.Events == nil {
		httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, "invalid_batch", "events is required and must be an array"))
		return
	}
	result, err := h.service.Ingest(r.Context(), profileID, *body.Events)
	if err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, result)
}

func (h *Handler) history(w http.ResponseWriter, r *http.Request, profileID uuid.UUID) {
	query := r.URL.Query()

	limit := DefaultHistoryLimit
	if raw := query.Get("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > MaxHistoryLimit {
			httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, "invalid_query",
				fmt.Sprintf("limit must be an integer between 1 and %d", MaxHistoryLimit)))
			return
		}
		limit = parsed
	}

	var before *time.Time
	if raw := query.Get("before"); raw != "" {
		parsed, err := apitime.Parse(raw)
		if err != nil {
			httpx.Fail(w, r, httpx.NewError(http.StatusBadRequest, "invalid_query",
				"before must be an RFC 3339 timestamp"))
			return
		}
		before = &parsed
	}

	page, err := h.service.History(r.Context(), profileID, before, limit)
	if err != nil {
		httpx.Fail(w, r, mapError(err))
		return
	}
	httpx.WriteJSON(w, http.StatusOK, page)
}

// mapError turns the service's expected errors into client-facing ones.
func mapError(err error) error {
	var (
		batchErr *events.BatchError
		sizeErr  *events.BatchSizeError
	)
	switch {
	case errors.As(err, &batchErr):
		return httpx.NewError(http.StatusBadRequest, "invalid_event", batchErr.Error())
	case errors.As(err, &sizeErr):
		return httpx.NewError(http.StatusBadRequest, "invalid_batch", sizeErr.Error())
	case errors.Is(err, ErrProfileNotFound):
		// The token was valid a moment ago, so the profile has just been removed.
		return httpx.NewError(http.StatusNotFound, "profile_not_found", "this profile no longer exists")
	default:
		return err
	}
}
