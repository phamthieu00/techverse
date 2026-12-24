package httpx

import (
	"log/slog"
	"net/http"
	"time"
)

// MaxBodyBytes is the largest request body the API accepts (256 KiB).
const MaxBodyBytes = 256 << 10

// NewServer returns an http.Server with timeouts that protect it from slow or
// stalled clients. Upgraded WebSocket connections are hijacked and therefore
// not subject to them.
func NewServer(addr string, handler http.Handler, logger *slog.Logger) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    32 << 10,
		ErrorLog:          slog.NewLogLogger(logger.Handler(), slog.LevelWarn),
	}
}

// JSONFallback serves mux and replaces its plain-text "not found" and "method
// not allowed" answers with the JSON error envelope.
func JSONFallback(mux *http.ServeMux) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handler, pattern := mux.Handler(r)
		if pattern != "" {
			mux.ServeHTTP(w, r)
			return
		}
		// No route matched: let the mux's own handler decide between 404 and
		// 405 (and compute Allow), then answer in the API's format.
		probe := &probeWriter{header: http.Header{}}
		handler.ServeHTTP(probe, r)
		if probe.status == http.StatusMethodNotAllowed {
			if allow := probe.header.Get("Allow"); allow != "" {
				w.Header().Set("Allow", allow)
			}
			WriteError(w, http.StatusMethodNotAllowed, "method_not_allowed", "method not allowed for this path")
			return
		}
		WriteError(w, http.StatusNotFound, "not_found", "no such endpoint")
	})
}

type probeWriter struct {
	header http.Header
	status int
}

func (p *probeWriter) Header() http.Header { return p.header }

func (p *probeWriter) WriteHeader(status int) {
	if p.status == 0 {
		p.status = status
	}
}

func (p *probeWriter) Write(b []byte) (int, error) {
	if p.status == 0 {
		p.status = http.StatusOK
	}
	return len(b), nil
}
