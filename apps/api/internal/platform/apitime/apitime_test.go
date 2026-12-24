package apitime

import (
	"encoding/json"
	"testing"
	"time"
)

func TestFormatIsFixedWidthUTCMilliseconds(t *testing.T) {
	t.Parallel()

	saigon := time.FixedZone("ICT", 7*60*60)
	tests := []struct {
		name string
		in   time.Time
		want string
	}{
		{"whole second", time.Date(2026, 1, 15, 9, 30, 0, 0, time.UTC), "2026-01-15T09:30:00.000Z"},
		{"milliseconds kept", time.Date(2026, 1, 15, 9, 30, 0, 120_000_000, time.UTC), "2026-01-15T09:30:00.120Z"},
		{"sub-millisecond truncated", time.Date(2026, 1, 15, 9, 30, 0, 999_999_999, time.UTC), "2026-01-15T09:30:00.999Z"},
		{"offset converted to UTC", time.Date(2026, 1, 15, 16, 30, 0, 0, saigon), "2026-01-15T09:30:00.000Z"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := Format(tt.in); got != tt.want {
				t.Errorf("Format() = %q, want %q", got, tt.want)
			}
			raw, err := json.Marshal(New(tt.in))
			if err != nil {
				t.Fatalf("Marshal: %v", err)
			}
			if string(raw) != `"`+tt.want+`"` {
				t.Errorf("MarshalJSON = %s, want %q", raw, tt.want)
			}
		})
	}
}

func TestParse(t *testing.T) {
	t.Parallel()

	want := time.Date(2026, 1, 15, 9, 30, 0, 123_000_000, time.UTC)
	for _, in := range []string{
		"2026-01-15T09:30:00.123Z",
		"2026-01-15T16:30:00.123+07:00",
		"2026-01-15T09:30:00.123456789Z",
	} {
		got, err := Parse(in)
		if err != nil {
			t.Fatalf("Parse(%q): %v", in, err)
		}
		if got != want {
			t.Errorf("Parse(%q) = %v, want %v", in, got, want)
		}
	}

	for _, in := range []string{"", "2026-01-15", "yesterday", "2026-01-15 09:30:00"} {
		if _, err := Parse(in); err == nil {
			t.Errorf("Parse(%q) succeeded, want an error", in)
		}
	}
}

func TestJSONRoundTrip(t *testing.T) {
	t.Parallel()

	in := New(time.Date(2026, 3, 1, 12, 0, 0, 5_000_000, time.UTC))
	raw, err := json.Marshal(in)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	var out Time
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("Unmarshal: %v", err)
	}
	if out != in {
		t.Errorf("round trip = %v, want %v", out, in)
	}
	if err := json.Unmarshal([]byte(`42`), &out); err == nil {
		t.Error("Unmarshal of a number succeeded, want an error")
	}
}

func TestNewPtr(t *testing.T) {
	t.Parallel()

	if NewPtr(nil) != nil {
		t.Error("NewPtr(nil) should stay nil")
	}
	at := time.Date(2026, 1, 1, 0, 0, 0, 1, time.UTC)
	got := NewPtr(&at)
	if got == nil || got.Nanosecond() != 0 {
		t.Errorf("NewPtr did not normalise: %v", got)
	}
}
