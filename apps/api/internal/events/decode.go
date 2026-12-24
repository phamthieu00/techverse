package events

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"techverse/apps/api/internal/platform/apitime"
)

// Limits enforced on incoming learning events.
const (
	// MaxBatchSize is the largest number of events in one request.
	MaxBatchSize = 100
	// MaxFutureSkew is how far ahead of the server clock occurredAt may be.
	MaxFutureSkew = 24 * time.Hour
	// MaxUnitIDLength and MaxSlugLength bound identifiers so they always fit
	// a database index entry.
	MaxUnitIDLength = 200
	MaxSlugLength   = 64
	MaxScore        = 100
	MaxAttempts     = 10000
	MaxHintsUsed    = 100
	// MaxReasonLength is counted in Unicode code points.
	MaxReasonLength = 200
	// MaxConfigurationBytes bounds a lab configuration, measured on its
	// compact UTF-8 JSON encoding.
	MaxConfigurationBytes = 16 << 10
	// MaxConfigurationDepth bounds how deeply a lab configuration may nest.
	MaxConfigurationDepth = 32
)

// The identifier patterns are copied from packages/event-system/src/index.ts.
var (
	unitIDPattern = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){2}$`)
	slugPattern   = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)
	uuidPattern   = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

// IsUnitID reports whether s is a "domain.building.unit" identifier.
func IsUnitID(s string) bool {
	return len(s) <= MaxUnitIDLength && unitIDPattern.MatchString(s)
}

// IsSlug reports whether s is a lowercase slug such as "production-ready-api".
func IsSlug(s string) bool {
	return len(s) <= MaxSlugLength && slugPattern.MatchString(s)
}

// ValidationError describes why an event was rejected. Field is a path such as
// "payload.score"; it is empty when the event as a whole is malformed.
type ValidationError struct {
	Field   string
	Problem string
}

// Error implements error.
func (e *ValidationError) Error() string {
	if e.Field == "" {
		return e.Problem
	}
	return e.Field + " " + e.Problem
}

// BatchError is a ValidationError located at an index of the batch.
type BatchError struct {
	Index int
	Err   *ValidationError
}

// Error implements error.
func (e *BatchError) Error() string {
	return fmt.Sprintf("events[%d]: %s", e.Index, e.Err.Error())
}

// Unwrap exposes the underlying ValidationError.
func (e *BatchError) Unwrap() error {
	return e.Err
}

// BatchSizeError is returned when a batch is empty or too large.
type BatchSizeError struct {
	Size int
}

// Error implements error.
func (e *BatchSizeError) Error() string {
	return fmt.Sprintf("events must contain between 1 and %d events, got %d", MaxBatchSize, e.Size)
}

// DecodeBatch validates every event of a batch. The first invalid event
// rejects the whole batch with a *BatchError naming its index; a batch of the
// wrong size is rejected with a *BatchSizeError.
func DecodeBatch(raws []json.RawMessage, now time.Time) ([]Learning, error) {
	if len(raws) < 1 || len(raws) > MaxBatchSize {
		return nil, &BatchSizeError{Size: len(raws)}
	}
	decoded := make([]Learning, 0, len(raws))
	for i, raw := range raws {
		event, err := decode(raw, now)
		if err != nil {
			return nil, &BatchError{Index: i, Err: err}
		}
		decoded = append(decoded, event)
	}
	return decoded, nil
}

// Decode validates one learning event. now is the server clock used for the
// future-skew check. A rejected event is reported as a *ValidationError.
func Decode(raw json.RawMessage, now time.Time) (Learning, error) {
	event, err := decode(raw, now)
	if err != nil {
		return Learning{}, err
	}
	return event, nil
}

func decode(raw json.RawMessage, now time.Time) (Learning, *ValidationError) {
	envelope, err := parseObject(raw, "")
	if err != nil {
		return Learning{}, err
	}

	rawID, err := envelope.str("", "id")
	if err != nil {
		return Learning{}, err
	}
	if !uuidPattern.MatchString(rawID) {
		return Learning{}, invalid("id", "must be a UUID")
	}
	id, parseErr := uuid.Parse(rawID)
	if parseErr != nil {
		return Learning{}, invalid("id", "must be a UUID")
	}

	rawType, err := envelope.str("", "type")
	if err != nil {
		return Learning{}, err
	}
	eventType := Type(rawType)
	if !IsLearningType(eventType) {
		return Learning{}, invalid("type", fmt.Sprintf("%.40q is not a learning event type", rawType))
	}

	rawOccurredAt, err := envelope.str("", "occurredAt")
	if err != nil {
		return Learning{}, err
	}
	occurredAt, parseErr := apitime.Parse(rawOccurredAt)
	if parseErr != nil {
		return Learning{}, invalid("occurredAt", "must be an RFC 3339 timestamp")
	}
	if occurredAt.After(now.Add(MaxFutureSkew)) {
		return Learning{}, invalid("occurredAt", "must not be more than 24 hours in the future")
	}

	rawPayload, ok := envelope["payload"]
	if !ok || isNull(rawPayload) {
		return Learning{}, invalid("payload", "is required")
	}
	payload, err := parseObject(rawPayload, "payload")
	if err != nil {
		return Learning{}, err
	}
	data, err := decodePayload(eventType, payload)
	if err != nil {
		return Learning{}, err
	}

	encoded, marshalErr := json.Marshal(data)
	if marshalErr != nil {
		return Learning{}, invalid("payload", "could not be encoded")
	}
	return Learning{
		Envelope: Envelope{
			ID:         id,
			Type:       eventType,
			OccurredAt: apitime.New(occurredAt),
			Payload:    encoded,
		},
		Data: data,
	}, nil
}

func decodePayload(eventType Type, payload object) (Payload, *ValidationError) {
	switch eventType {
	case TypeMissionStarted, TypeMissionCompleted:
		missionID, err := payload.str("payload.", "missionId")
		if err != nil {
			return nil, err
		}
		if !IsSlug(missionID) {
			return nil, invalid("payload.missionId", "must be a lowercase slug")
		}
		if eventType == TypeMissionStarted {
			return MissionStarted{MissionID: missionID}, nil
		}
		return MissionCompleted{MissionID: missionID}, nil
	}

	unitID, domainID, err := payload.unitRef()
	if err != nil {
		return nil, err
	}

	switch eventType {
	case TypeLessonCompleted:
		kind, err := payload.kind(KindTheory, KindVisualization)
		if err != nil {
			return nil, err
		}
		score, err := payload.integer("score", 0, MaxScore, false)
		if err != nil {
			return nil, err
		}
		return LessonCompleted{UnitID: unitID, DomainID: domainID, Kind: kind, Score: score}, nil

	case TypeLabConfigured:
		configuration, err := normalizeConfiguration(payload["configuration"])
		if err != nil {
			return nil, err
		}
		return LabConfigured{UnitID: unitID, DomainID: domainID, Configuration: configuration}, nil

	case TypeLabCompleted:
		attempts, err := payload.integer("attempts", 0, MaxAttempts, true)
		if err != nil {
			return nil, err
		}
		return LabCompleted{UnitID: unitID, DomainID: domainID, Attempts: *attempts}, nil

	case TypeChallengeCompleted:
		score, err := payload.integer("score", 0, MaxScore, true)
		if err != nil {
			return nil, err
		}
		hintsUsed, err := payload.integer("hintsUsed", 0, MaxHintsUsed, true)
		if err != nil {
			return nil, err
		}
		attempts, err := payload.integer("attempts", 0, MaxAttempts, true)
		if err != nil {
			return nil, err
		}
		return ChallengeCompleted{
			UnitID: unitID, DomainID: domainID,
			Score: *score, HintsUsed: *hintsUsed, Attempts: *attempts,
		}, nil

	case TypeScenarioFailed:
		kind, err := payload.kind(KindLab, KindChallenge)
		if err != nil {
			return nil, err
		}
		reason, err := payload.str("payload.", "reason")
		if err != nil {
			return nil, err
		}
		if utf8.RuneCountInString(reason) > MaxReasonLength {
			return nil, invalid("payload.reason", fmt.Sprintf("must not be longer than %d characters", MaxReasonLength))
		}
		if strings.ContainsRune(reason, 0) {
			return nil, invalid("payload.reason", "must not contain NUL characters")
		}
		return ScenarioFailed{UnitID: unitID, DomainID: domainID, Kind: kind, Reason: reason}, nil
	}

	// Unreachable: decode only passes learning types.
	return nil, invalid("type", "is not a learning event type")
}

// object is a JSON object whose members are still encoded. Keys are matched
// exactly, as the TypeScript side does.
type object map[string]json.RawMessage

func parseObject(raw json.RawMessage, field string) (object, *ValidationError) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, invalid(field, "must be a JSON object")
	}
	var obj object
	if err := json.Unmarshal(trimmed, &obj); err != nil {
		return nil, invalid(field, "must be a JSON object")
	}
	return obj, nil
}

func (o object) str(prefix, name string) (string, *ValidationError) {
	raw, ok := o[name]
	if !ok || isNull(raw) {
		return "", invalid(prefix+name, "is required")
	}
	var value string
	if err := json.Unmarshal(raw, &value); err != nil {
		return "", invalid(prefix+name, "must be a string")
	}
	return value, nil
}

// integer reads a whole number in [lo, hi]. "85.0" is accepted, "85.5" is not.
func (o object) integer(name string, lo, hi int, required bool) (*int, *ValidationError) {
	field := "payload." + name
	raw, ok := o[name]
	if !ok || isNull(raw) {
		if required {
			return nil, invalid(field, "is required")
		}
		return nil, nil
	}
	problem := fmt.Sprintf("must be an integer between %d and %d", lo, hi)
	var number float64
	if err := json.Unmarshal(raw, &number); err != nil {
		return nil, invalid(field, problem)
	}
	if number != math.Trunc(number) || number < float64(lo) || number > float64(hi) {
		return nil, invalid(field, problem)
	}
	value := int(number)
	return &value, nil
}

func (o object) kind(allowed ...UnitKind) (UnitKind, *ValidationError) {
	value, err := o.str("payload.", "kind")
	if err != nil {
		return "", err
	}
	names := make([]string, len(allowed))
	for i, kind := range allowed {
		if value == string(kind) {
			return kind, nil
		}
		names[i] = strconv.Quote(string(kind))
	}
	return "", invalid("payload.kind", "must be "+strings.Join(names, " or "))
}

func (o object) unitRef() (unitID, domainID string, err *ValidationError) {
	unitID, err = o.str("payload.", "unitId")
	if err != nil {
		return "", "", err
	}
	if !IsUnitID(unitID) {
		return "", "", invalid("payload.unitId",
			"must look like domain.building.unit, in lowercase letters, digits and hyphens")
	}
	domainID, err = o.str("payload.", "domainId")
	if err != nil {
		return "", "", err
	}
	if !IsSlug(domainID) {
		return "", "", invalid("payload.domainId", "must be a lowercase slug")
	}
	if !strings.HasPrefix(unitID, domainID+".") {
		return "", "", invalid("payload.unitId", "must start with the domainId followed by a dot")
	}
	return unitID, domainID, nil
}

// normalizeConfiguration checks a lab configuration and re-encodes it in a
// canonical form (compact, object keys sorted). Re-encoding also guarantees
// that the database receives JSON it can store: no invalid escapes, no NUL
// characters, no numbers it cannot represent.
func normalizeConfiguration(raw json.RawMessage) (json.RawMessage, *ValidationError) {
	const field = "payload.configuration"
	if len(raw) == 0 || isNull(raw) {
		return nil, invalid(field, "is required")
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return nil, invalid(field, "must be a JSON object")
	}

	dec := json.NewDecoder(bytes.NewReader(trimmed))
	dec.UseNumber()
	var value map[string]any
	if err := dec.Decode(&value); err != nil {
		return nil, invalid(field, "must be a JSON object")
	}
	if problem := checkValue(value, 1); problem != "" {
		return nil, invalid(field, problem)
	}

	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(value); err != nil {
		return nil, invalid(field, "could not be encoded")
	}
	canonical := bytes.TrimRight(buf.Bytes(), "\n")
	if len(canonical) > MaxConfigurationBytes {
		return nil, invalid(field, fmt.Sprintf("must not exceed %d bytes of JSON", MaxConfigurationBytes))
	}
	return json.RawMessage(canonical), nil
}

// checkValue walks a decoded JSON value and returns the first problem found,
// or "" when the value is acceptable.
func checkValue(value any, depth int) string {
	if depth > MaxConfigurationDepth {
		return fmt.Sprintf("must not nest deeper than %d levels", MaxConfigurationDepth)
	}
	switch v := value.(type) {
	case map[string]any:
		for key, child := range v {
			if strings.ContainsRune(key, 0) {
				return "must not contain NUL characters"
			}
			if problem := checkValue(child, depth+1); problem != "" {
				return problem
			}
		}
	case []any:
		for _, child := range v {
			if problem := checkValue(child, depth+1); problem != "" {
				return problem
			}
		}
	case string:
		if strings.ContainsRune(v, 0) {
			return "must not contain NUL characters"
		}
	case json.Number:
		if _, err := strconv.ParseFloat(v.String(), 64); err != nil {
			return "must only contain numbers in the double-precision range"
		}
	}
	return ""
}

func isNull(raw json.RawMessage) bool {
	return string(bytes.TrimSpace(raw)) == "null"
}

func invalid(field, problem string) *ValidationError {
	return &ValidationError{Field: field, Problem: problem}
}
