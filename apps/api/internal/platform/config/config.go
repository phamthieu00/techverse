// Package config reads the process configuration from environment variables.
package config

import (
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"strings"
)

// Defaults used when a variable is not set.
const (
	DefaultAddr           = ":8088"
	DefaultDatabaseURL    = "postgres://techverse:techverse@localhost:54329/techverse?sslmode=disable"
	DefaultAllowedOrigins = "http://localhost:5173"
	DefaultLogLevel       = "info"
)

// Config is the validated process configuration.
type Config struct {
	// Addr is the listen address, e.g. ":8088".
	Addr string
	// DatabaseURL is a Postgres connection string.
	DatabaseURL string
	// AllowedOrigins are the browser origins that get CORS headers and may open
	// a cross-origin WebSocket, normalised to lowercase "scheme://host[:port]".
	AllowedOrigins []string
	// LogLevel is the minimum level written to the log.
	LogLevel slog.Level
}

// LookupFunc matches os.LookupEnv.
type LookupFunc func(key string) (string, bool)

// Load reads and validates the configuration. A variable that is set but empty
// counts as set: an empty ALLOWED_ORIGINS means "no cross-origin access".
func Load(lookup LookupFunc) (Config, error) {
	cfg := Config{
		Addr:        strings.TrimSpace(value(lookup, "API_ADDR", DefaultAddr)),
		DatabaseURL: strings.TrimSpace(value(lookup, "DATABASE_URL", DefaultDatabaseURL)),
	}

	if _, _, err := net.SplitHostPort(cfg.Addr); err != nil {
		return Config{}, fmt.Errorf("API_ADDR %q: %w", cfg.Addr, err)
	}
	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("DATABASE_URL must not be empty")
	}

	origins, err := ParseOrigins(value(lookup, "ALLOWED_ORIGINS", DefaultAllowedOrigins))
	if err != nil {
		return Config{}, fmt.Errorf("ALLOWED_ORIGINS: %w", err)
	}
	cfg.AllowedOrigins = origins

	level, err := parseLevel(value(lookup, "LOG_LEVEL", DefaultLogLevel))
	if err != nil {
		return Config{}, fmt.Errorf("LOG_LEVEL: %w", err)
	}
	cfg.LogLevel = level

	return cfg, nil
}

// ParseOrigins splits a comma-separated list of origins and normalises each
// entry. Duplicates are dropped and the order is kept.
func ParseOrigins(list string) ([]string, error) {
	origins := []string{}
	seen := map[string]bool{}
	for part := range strings.SplitSeq(list, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		origin, err := NormalizeOrigin(part)
		if err != nil {
			return nil, err
		}
		if !seen[origin] {
			seen[origin] = true
			origins = append(origins, origin)
		}
	}
	return origins, nil
}

// NormalizeOrigin validates a browser origin ("scheme://host[:port]") and
// returns it in lowercase. Paths, queries and credentials are rejected.
func NormalizeOrigin(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", fmt.Errorf("origin %q is not a URL: %w", raw, err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", fmt.Errorf("origin %q must start with http:// or https://", raw)
	}
	if u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") {
		return "", fmt.Errorf("origin %q must look like scheme://host[:port]", raw)
	}
	return strings.ToLower(u.Scheme + "://" + u.Host), nil
}

func parseLevel(raw string) (slog.Level, error) {
	var level slog.Level
	if err := level.UnmarshalText([]byte(strings.TrimSpace(raw))); err != nil {
		return 0, fmt.Errorf("%q is not one of debug, info, warn, error", raw)
	}
	return level, nil
}

func value(lookup LookupFunc, key, fallback string) string {
	if v, ok := lookup(key); ok {
		return v
	}
	return fallback
}
