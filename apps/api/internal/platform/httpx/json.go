// Package httpx holds the HTTP plumbing shared by every feature package: the
// server, the middleware chain, JSON helpers and the error envelope.
package httpx

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
)

// Error is an error that is safe to show to API clients. Anything that is not
// an *Error is reported as a generic 500 by Fail.
type Error struct {
	Status  int
	Code    string
	Message string
}

// NewError builds a client-facing error. code is snake_case.
func NewError(status int, code, message string) *Error {
	return &Error{Status: status, Code: code, Message: message}
}

// Error implements error.
func (e *Error) Error() string {
	return fmt.Sprintf("%s: %s", e.Code, e.Message)
}

type errorEnvelope struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

// WriteJSON writes v as a JSON response with the given status.
func WriteJSON(w http.ResponseWriter, status int, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		// Only reachable with a value that cannot be encoded: a programming error.
		status = http.StatusInternalServerError
		body = []byte(`{"error":{"code":"internal_error","message":"internal server error"}}`)
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	// A failed write means the client has gone; there is nobody left to tell.
	_, _ = w.Write(body)
}

// WriteError writes the error envelope {"error":{"code","message"}}.
func WriteError(w http.ResponseWriter, status int, code, message string) {
	WriteJSON(w, status, errorEnvelope{Error: errorDetail{Code: code, Message: message}})
}

// Fail writes err as an error response. Client-facing *Error values keep their
// status and message; everything else is logged and hidden behind a 500.
func Fail(w http.ResponseWriter, r *http.Request, err error) {
	var apiErr *Error
	if errors.As(err, &apiErr) {
		WriteError(w, apiErr.Status, apiErr.Code, apiErr.Message)
		return
	}
	logger := LoggerFrom(r.Context())
	if errors.Is(err, context.Canceled) && r.Context().Err() != nil {
		logger.Debug("request cancelled by the client", "error", err.Error())
		WriteError(w, http.StatusServiceUnavailable, "request_cancelled", "the request was cancelled")
		return
	}
	logger.Error("request failed", "error", err.Error())
	WriteError(w, http.StatusInternalServerError, "internal_error", "internal server error")
}

// DecodeJSON reads exactly one JSON value from the request body into dst.
// It returns an *Error for an oversized, empty or malformed body.
func DecodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return decodeError(err)
	}
	if _, err := dec.Token(); !errors.Is(err, io.EOF) {
		if tooLarge(err) {
			return decodeError(err)
		}
		return NewError(http.StatusBadRequest, "invalid_json", "request body must contain a single JSON value")
	}
	return nil
}

func decodeError(err error) *Error {
	var (
		syntaxErr *json.SyntaxError
		typeErr   *json.UnmarshalTypeError
		maxErr    *http.MaxBytesError
	)
	switch {
	case errors.As(err, &maxErr):
		return NewError(http.StatusRequestEntityTooLarge, "payload_too_large",
			fmt.Sprintf("request body must not exceed %d bytes", maxErr.Limit))
	case errors.Is(err, io.EOF):
		return NewError(http.StatusBadRequest, "invalid_json", "request body is empty")
	case errors.Is(err, io.ErrUnexpectedEOF):
		return NewError(http.StatusBadRequest, "invalid_json", "request body is truncated JSON")
	case errors.As(err, &syntaxErr):
		return NewError(http.StatusBadRequest, "invalid_json",
			fmt.Sprintf("request body is not valid JSON (offset %d)", syntaxErr.Offset))
	case errors.As(err, &typeErr):
		field := typeErr.Field
		if field == "" {
			field = "body"
		}
		return NewError(http.StatusBadRequest, "invalid_json",
			fmt.Sprintf("%s has the wrong JSON type (%s)", field, typeErr.Value))
	default:
		return NewError(http.StatusBadRequest, "invalid_json", "request body is not valid JSON")
	}
}

func tooLarge(err error) bool {
	var maxErr *http.MaxBytesError
	return errors.As(err, &maxErr)
}
