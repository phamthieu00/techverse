package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/google/uuid"

	"techverse/apps/api/internal/platform/config"
	"techverse/apps/api/internal/platform/httpx"
	"techverse/apps/api/internal/profile"
	"techverse/apps/api/internal/progress"
	"techverse/apps/api/internal/realtime"
)

const (
	// shutdownTimeout bounds the graceful shutdown as a whole.
	shutdownTimeout = 20 * time.Second
	// readyTimeout bounds the database ping behind /readyz.
	readyTimeout = 2 * time.Second
	// ticketSweepInterval is how often expired realtime tickets are removed.
	ticketSweepInterval = time.Minute
	// Profile creation is the only unauthenticated write, so it is throttled
	// per client address.
	profileCreateLimit  = 10
	profileCreateWindow = time.Minute
)

// pinger reports whether the database is reachable.
type pinger interface {
	Ping(ctx context.Context) error
}

// dependencies are the stateful collaborators of the application.
type dependencies struct {
	profiles profile.Store
	progress progress.Store
	database pinger
}

// app is the wired application: one HTTP handler plus the background work
// that has to be started and stopped with it.
type app struct {
	cfg      config.Config
	logger   *slog.Logger
	handler  http.Handler
	realtime *realtime.Handler
	tickets  *realtime.TicketStore
}

// newApp wires the services, the routes and the middleware chain. It starts
// nothing.
func newApp(cfg config.Config, logger *slog.Logger, deps dependencies, now func() time.Time) *app {
	hub := realtime.NewHub(realtime.DefaultMaxConnectionsPerProfile, realtime.DefaultSendBuffer, logger)
	tickets := realtime.NewTicketStore(realtime.DefaultTicketTTL, now)

	profiles := profile.NewService(deps.profiles, now)
	profiles.OnPreferencesChanged(func(id uuid.UUID, preferences profile.Preferences) {
		hub.PublishPreferences(id, preferences.Locale, preferences.ReducedMotion)
	})
	learning := progress.NewService(deps.progress, hub, now)

	auth := httpx.RequireBearer(profiles.Authenticator())
	createLimiter := httpx.NewRateLimiter(profileCreateLimit, profileCreateWindow, now)
	realtimeHandler := realtime.NewHandler(tickets, hub, logger, realtime.Options{AllowedOrigins: cfg.AllowedOrigins})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", healthz)
	mux.Handle("GET /readyz", readyz(deps.database))
	profile.NewHandler(profiles, createLimiter).Register(mux, auth)
	progress.NewHandler(learning).Register(mux, auth)
	realtimeHandler.Register(mux, auth)

	handler := httpx.Chain(httpx.JSONFallback(mux),
		httpx.RequestID,
		httpx.AccessLog(logger),
		httpx.Recover,
		httpx.NoStore,
		httpx.CORS(cfg.AllowedOrigins),
		httpx.BodyLimit(httpx.MaxBodyBytes),
	)

	return &app{
		cfg:      cfg,
		logger:   logger,
		handler:  handler,
		realtime: realtimeHandler,
		tickets:  tickets,
	}
}

// run listens on the configured address and serves until ctx is cancelled.
func (a *app) run(ctx context.Context) error {
	listener, err := net.Listen("tcp", a.cfg.Addr)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", a.cfg.Addr, err)
	}
	return a.serve(ctx, listener)
}

// serve serves on listener until ctx is cancelled, then shuts down gracefully:
// stop accepting, let in-flight requests finish, close the WebSocket
// connections and stop the background work. It closes listener.
func (a *app) serve(ctx context.Context, listener net.Listener) error {
	server := httpx.NewServer(listener.Addr().String(), a.handler, a.logger)

	background, stopBackground := context.WithCancel(context.Background())
	var workers sync.WaitGroup
	workers.Go(func() { a.tickets.Run(background, ticketSweepInterval) })
	defer func() {
		stopBackground()
		workers.Wait()
	}()

	serveErr := make(chan error, 1)
	go func() { serveErr <- server.Serve(listener) }()
	a.logger.Info("api listening", "addr", listener.Addr().String(), "allowed_origins", a.cfg.AllowedOrigins)

	select {
	case err := <-serveErr:
		return fmt.Errorf("serve: %w", err)
	case <-ctx.Done():
	}

	a.logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), shutdownTimeout)
	defer cancel()

	// HTTP first: requests still in flight may publish to live sessions.
	httpErr := server.Shutdown(shutdownCtx)
	if httpErr != nil {
		httpErr = fmt.Errorf("shut down http server: %w", httpErr)
	}
	realtimeErr := a.realtime.Shutdown(shutdownCtx)
	if err := <-serveErr; err != nil && !errors.Is(err, http.ErrServerClosed) {
		httpErr = errors.Join(httpErr, fmt.Errorf("serve: %w", err))
	}

	if err := errors.Join(httpErr, realtimeErr); err != nil {
		return err
	}
	a.logger.Info("shutdown complete")
	return nil
}

func healthz(w http.ResponseWriter, _ *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func readyz(database pinger) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), readyTimeout)
		defer cancel()
		if err := database.Ping(ctx); err != nil {
			httpx.LoggerFrom(r.Context()).Warn("readiness check failed", "error", err.Error())
			httpx.WriteError(w, http.StatusServiceUnavailable, "not_ready", "the database is not reachable")
			return
		}
		httpx.WriteJSON(w, http.StatusOK, map[string]string{"status": "ready"})
	})
}
