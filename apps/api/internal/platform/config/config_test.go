package config

import (
	"log/slog"
	"slices"
	"strings"
	"testing"
)

func env(values map[string]string) LookupFunc {
	return func(key string) (string, bool) {
		v, ok := values[key]
		return v, ok
	}
}

func TestLoadDefaults(t *testing.T) {
	t.Parallel()

	cfg, err := Load(env(nil))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Addr != ":8088" {
		t.Errorf("Addr = %q", cfg.Addr)
	}
	if cfg.DatabaseURL != "postgres://techverse:techverse@localhost:54329/techverse?sslmode=disable" {
		t.Errorf("DatabaseURL = %q", cfg.DatabaseURL)
	}
	if !slices.Equal(cfg.AllowedOrigins, []string{"http://localhost:5173"}) {
		t.Errorf("AllowedOrigins = %v", cfg.AllowedOrigins)
	}
	if cfg.LogLevel != slog.LevelInfo {
		t.Errorf("LogLevel = %v", cfg.LogLevel)
	}
}

func TestLoadOverrides(t *testing.T) {
	t.Parallel()

	cfg, err := Load(env(map[string]string{
		"API_ADDR":        "127.0.0.1:9000",
		"DATABASE_URL":    "postgres://u:p@db:5432/app",
		"ALLOWED_ORIGINS": " https://App.Example.com , http://localhost:5173/, https://app.example.com",
		"LOG_LEVEL":       "DEBUG",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.Addr != "127.0.0.1:9000" || cfg.DatabaseURL != "postgres://u:p@db:5432/app" {
		t.Errorf("unexpected addr/database: %+v", cfg)
	}
	want := []string{"https://app.example.com", "http://localhost:5173"}
	if !slices.Equal(cfg.AllowedOrigins, want) {
		t.Errorf("AllowedOrigins = %v, want %v", cfg.AllowedOrigins, want)
	}
	if cfg.LogLevel != slog.LevelDebug {
		t.Errorf("LogLevel = %v", cfg.LogLevel)
	}
}

func TestLoadEmptyAllowedOriginsMeansNone(t *testing.T) {
	t.Parallel()

	cfg, err := Load(env(map[string]string{"ALLOWED_ORIGINS": ""}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.AllowedOrigins == nil || len(cfg.AllowedOrigins) != 0 {
		t.Errorf("AllowedOrigins = %#v, want an empty list", cfg.AllowedOrigins)
	}
}

func TestLoadRejectsInvalidValues(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		values  map[string]string
		wantErr string
	}{
		{"address without port", map[string]string{"API_ADDR": "localhost"}, "API_ADDR"},
		{"empty database url", map[string]string{"DATABASE_URL": "  "}, "DATABASE_URL"},
		{"origin without scheme", map[string]string{"ALLOWED_ORIGINS": "localhost:5173"}, "ALLOWED_ORIGINS"},
		{"origin with path", map[string]string{"ALLOWED_ORIGINS": "http://localhost:5173/app"}, "ALLOWED_ORIGINS"},
		{"origin with credentials", map[string]string{"ALLOWED_ORIGINS": "http://a:b@localhost"}, "ALLOWED_ORIGINS"},
		{"wildcard origin", map[string]string{"ALLOWED_ORIGINS": "*"}, "ALLOWED_ORIGINS"},
		{"unknown log level", map[string]string{"LOG_LEVEL": "loud"}, "LOG_LEVEL"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, err := Load(env(tt.values))
			if err == nil {
				t.Fatal("Load succeeded, want an error")
			}
			if !strings.Contains(err.Error(), tt.wantErr) {
				t.Errorf("error %q does not mention %s", err, tt.wantErr)
			}
		})
	}
}
