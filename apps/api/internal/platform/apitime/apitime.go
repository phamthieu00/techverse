// Package apitime defines the wire format of every timestamp the API reads or
// writes: RFC 3339, UTC, fixed millisecond precision. That is exactly what
// JavaScript's Date.prototype.toISOString produces, so strings from the two
// sides compare and sort the same way.
package apitime

import (
	"encoding/json"
	"fmt"
	"time"
)

// Layout is the fixed-width output layout, e.g. 2026-01-15T09:30:00.000Z.
const Layout = "2006-01-02T15:04:05.000Z"

// Time is a timestamp normalised to UTC and truncated to the millisecond.
// Build values with New so that == and JSON round trips behave.
type Time struct {
	time.Time
}

// New normalises t to UTC with millisecond precision.
func New(t time.Time) Time {
	return Time{Time: Normalize(t)}
}

// NewPtr is New for optional timestamps; nil stays nil.
func NewPtr(t *time.Time) *Time {
	if t == nil {
		return nil
	}
	v := New(*t)
	return &v
}

// Normalize returns t in UTC, truncated to the millisecond and without a
// monotonic clock reading.
func Normalize(t time.Time) time.Time {
	return t.UTC().Truncate(time.Millisecond)
}

// Format renders t in the wire layout.
func Format(t time.Time) string {
	return t.UTC().Format(Layout)
}

// Parse reads an RFC 3339 timestamp (any offset, optional fractional seconds)
// and normalises it.
func Parse(s string) (time.Time, error) {
	t, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return time.Time{}, fmt.Errorf("parse RFC 3339 timestamp: %w", err)
	}
	return Normalize(t), nil
}

// String renders the wire layout.
func (t Time) String() string {
	return Format(t.Time)
}

// MarshalJSON implements json.Marshaler.
func (t Time) MarshalJSON() ([]byte, error) {
	return json.Marshal(Format(t.Time))
}

// UnmarshalJSON implements json.Unmarshaler.
func (t *Time) UnmarshalJSON(data []byte) error {
	var s string
	if err := json.Unmarshal(data, &s); err != nil {
		return fmt.Errorf("timestamp must be a string: %w", err)
	}
	parsed, err := Parse(s)
	if err != nil {
		return err
	}
	t.Time = parsed
	return nil
}
