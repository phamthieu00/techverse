package events

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

// fixturesPath is the file shared with the TypeScript test suite.
const fixturesPath = "../../../../packages/event-system/fixtures/events.json"

var testNow = time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)

func intPtr(v int) *int { return &v }

func loadFixtures(t *testing.T) []json.RawMessage {
	t.Helper()
	data, err := os.ReadFile(fixturesPath)
	if err != nil {
		t.Fatalf("read shared fixtures: %v", err)
	}
	var raws []json.RawMessage
	if err := json.Unmarshal(data, &raws); err != nil {
		t.Fatalf("fixtures are not a JSON array: %v", err)
	}
	if len(raws) == 0 {
		t.Fatal("fixtures file is empty")
	}
	return raws
}

func TestSharedFixturesDecode(t *testing.T) {
	t.Parallel()

	raws := loadFixtures(t)
	decoded, err := DecodeBatch(raws, testNow)
	if err != nil {
		t.Fatalf("the shared fixtures must all be valid learning events: %v", err)
	}

	seen := map[Type]bool{}
	for i, event := range decoded {
		seen[event.Type] = true

		// The Go envelope must re-encode to the same JSON document the
		// TypeScript side wrote, including the timestamp text.
		reencoded, err := json.Marshal(event.Envelope)
		if err != nil {
			t.Fatalf("fixture %d: marshal envelope: %v", i, err)
		}
		var want, got any
		if err := json.Unmarshal(raws[i], &want); err != nil {
			t.Fatalf("fixture %d: %v", i, err)
		}
		if err := json.Unmarshal(reencoded, &got); err != nil {
			t.Fatalf("fixture %d: %v", i, err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Errorf("fixture %d does not round-trip:\n got  %s\n want %s", i, reencoded, raws[i])
		}
	}
	for _, eventType := range LearningTypes() {
		if !seen[eventType] {
			t.Errorf("the fixtures have no %q event; every learning type should be covered", eventType)
		}
	}
}

func TestSharedFixturesTypedPayloads(t *testing.T) {
	t.Parallel()

	decoded, err := DecodeBatch(loadFixtures(t), testNow)
	if err != nil {
		t.Fatalf("DecodeBatch: %v", err)
	}
	byID := map[string]Learning{}
	for _, event := range decoded {
		byID[event.ID.String()] = event
	}

	const prefix = "0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a"
	const lab = "networking.tcp-castle.tcp-troubleshooting-lab"
	want := map[string]Payload{
		prefix + "01": LessonCompleted{UnitID: "networking.tcp-castle.tcp-fundamentals", DomainID: "networking", Kind: KindTheory, Score: intPtr(100)},
		prefix + "02": LessonCompleted{UnitID: "networking.tcp-castle.three-way-handshake", DomainID: "networking", Kind: KindVisualization},
		prefix + "03": LabConfigured{UnitID: lab, DomainID: "networking",
			Configuration: json.RawMessage(`{"firewall":"allow","rules":[{"action":"allow","port":"443"}],"serverListening":true}`)},
		prefix + "04": ScenarioFailed{UnitID: lab, DomainID: "networking", Kind: KindLab, Reason: "connection-timeout"},
		prefix + "05": LabCompleted{UnitID: lab, DomainID: "networking", Attempts: 2},
		prefix + "06": ChallengeCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Score: 85, HintsUsed: 1, Attempts: 1},
		prefix + "07": MissionStarted{MissionID: "production-ready-api"},
		prefix + "08": MissionCompleted{MissionID: "production-ready-api"},
	}
	if len(byID) != len(want) {
		t.Fatalf("fixtures hold %d events, this test expects %d; update it alongside the fixtures", len(byID), len(want))
	}
	for id, wantPayload := range want {
		event, ok := byID[id]
		if !ok {
			t.Errorf("fixture %s is missing", id)
			continue
		}
		if !reflect.DeepEqual(event.Data, wantPayload) {
			t.Errorf("fixture %s payload = %#v, want %#v", id, event.Data, wantPayload)
		}
	}

	first := byID[prefix+"01"]
	if got := first.OccurredAt.String(); got != "2026-01-15T09:30:00.000Z" {
		t.Errorf("occurredAt = %q, want the fixture's text", got)
	}
}

// event builds a learning event document, with overrides applied on top of a
// valid lesson.completed.
func event(overrides map[string]any) json.RawMessage {
	doc := map[string]any{
		"id":         "0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a01",
		"type":       "lesson.completed",
		"occurredAt": "2026-01-15T09:30:00.000Z",
		"payload": map[string]any{
			"unitId":   "networking.tcp-castle.tcp-fundamentals",
			"domainId": "networking",
			"kind":     "theory",
		},
	}
	for key, value := range overrides {
		if value == nil {
			delete(doc, key)
			continue
		}
		doc[key] = value
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		panic(err)
	}
	return raw
}

func typed(eventType string, payload map[string]any) json.RawMessage {
	return event(map[string]any{"type": eventType, "payload": payload})
}

func unit(extra map[string]any) map[string]any {
	payload := map[string]any{
		"unitId":   "networking.tcp-castle.refused-or-silent",
		"domainId": "networking",
	}
	for key, value := range extra {
		payload[key] = value
	}
	return payload
}

func TestDecodeRejects(t *testing.T) {
	t.Parallel()

	deep := any("leaf")
	for range MaxConfigurationDepth + 1 {
		deep = map[string]any{"n": deep}
	}

	tests := []struct {
		name      string
		raw       json.RawMessage
		wantField string
	}{
		// Envelope.
		{"not an object", json.RawMessage(`["lesson.completed"]`), ""},
		{"null", json.RawMessage(`null`), ""},
		{"missing id", event(map[string]any{"id": nil}), "id"},
		{"id is not a string", event(map[string]any{"id": 7}), "id"},
		{"id is not a uuid", event(map[string]any{"id": "not-a-uuid"}), "id"},
		{"id without hyphens", event(map[string]any{"id": "0b6f4c7e2a514a0f9a3e0d5f6f1c1a01"}), "id"},
		{"id in urn form", event(map[string]any{"id": "urn:uuid:0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a01"}), "id"},
		{"missing type", event(map[string]any{"type": nil}), "type"},
		{"packet event is local only", typed("packet.sent", unit(nil)), "type"},
		{"simulation event is local only", typed("simulation.started", unit(nil)), "type"},
		{"derived event is server only", typed("progress.updated", unit(map[string]any{"kind": "lab", "status": "completed"})), "type"},
		{"unknown type", event(map[string]any{"type": "lesson.started"}), "type"},
		{"type differs in case", event(map[string]any{"type": "Lesson.Completed"}), "type"},
		{"missing occurredAt", event(map[string]any{"occurredAt": nil}), "occurredAt"},
		{"occurredAt is not a timestamp", event(map[string]any{"occurredAt": "yesterday"}), "occurredAt"},
		{"occurredAt is a date only", event(map[string]any{"occurredAt": "2026-01-15"}), "occurredAt"},
		{"occurredAt is a number", event(map[string]any{"occurredAt": 1768469400000}), "occurredAt"},
		{"occurredAt too far ahead", event(map[string]any{"occurredAt": "2026-06-02T12:00:00.001Z"}), "occurredAt"},
		{"missing payload", event(map[string]any{"payload": nil}), "payload"},
		{"payload is an array", event(map[string]any{"payload": []any{}}), "payload"},
		{"payload is a string", event(map[string]any{"payload": "x"}), "payload"},

		// Identifiers.
		{"missing unitId", typed("lesson.completed", map[string]any{"domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId with two segments", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle", "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId with four segments", typed("lesson.completed", map[string]any{"unitId": "networking.a.b.c", "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId in upper case", typed("lesson.completed", map[string]any{"unitId": "Networking.tcp-castle.x", "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId with underscore", typed("lesson.completed", map[string]any{"unitId": "networking.tcp_castle.x", "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId with trailing newline", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x\n", "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"unitId too long", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle." + strings.Repeat("a", MaxUnitIDLength), "domainId": "networking", "kind": "theory"}), "payload.unitId"},
		{"missing domainId", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x", "kind": "theory"}), "payload.domainId"},
		{"domainId is not a slug", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x", "domainId": "Net working", "kind": "theory"}), "payload.domainId"},
		{"unitId of another domain", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x", "domainId": "linux", "kind": "theory"}), "payload.unitId"},
		{"domainId is only a prefix", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x", "domainId": "net", "kind": "theory"}), "payload.unitId"},
		{"missing missionId", typed("mission.started", map[string]any{}), "payload.missionId"},
		{"missionId is not a slug", typed("mission.completed", map[string]any{"missionId": "Production Ready"}), "payload.missionId"},
		{"missionId with a dot", typed("mission.started", map[string]any{"missionId": "a.b"}), "payload.missionId"},
		{"missionId too long", typed("mission.started", map[string]any{"missionId": strings.Repeat("a", MaxSlugLength+1)}), "payload.missionId"},

		// lesson.completed.
		{"lesson without kind", typed("lesson.completed", map[string]any{"unitId": "networking.tcp-castle.x", "domainId": "networking"}), "payload.kind"},
		{"lesson with lab kind", typed("lesson.completed", unit(map[string]any{"kind": "lab"})), "payload.kind"},
		{"lesson score above range", typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": 101})), "payload.score"},
		{"lesson score below range", typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": -1})), "payload.score"},
		{"lesson score is fractional", typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": 99.5})), "payload.score"},
		{"lesson score is a string", typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": "100"})), "payload.score"},

		// lab.configured.
		{"lab without configuration", typed("lab.configured", unit(nil)), "payload.configuration"},
		{"lab configuration is an array", typed("lab.configured", unit(map[string]any{"configuration": []any{1}})), "payload.configuration"},
		{"lab configuration is a string", typed("lab.configured", unit(map[string]any{"configuration": "{}"})), "payload.configuration"},
		{"lab configuration too large", typed("lab.configured", unit(map[string]any{"configuration": map[string]any{"blob": strings.Repeat("x", MaxConfigurationBytes)}})), "payload.configuration"},
		{"lab configuration nested too deeply", typed("lab.configured", unit(map[string]any{"configuration": deep})), "payload.configuration"},
		{"lab configuration with NUL in a value", typed("lab.configured", unit(map[string]any{"configuration": map[string]any{"a": "x\x00y"}})), "payload.configuration"},
		{"lab configuration with NUL in a key", typed("lab.configured", unit(map[string]any{"configuration": map[string]any{"a\x00": 1}})), "payload.configuration"},
		{"lab configuration with an unrepresentable number", json.RawMessage(`{"id":"0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a01","type":"lab.configured","occurredAt":"2026-01-15T09:30:00.000Z","payload":{"unitId":"networking.tcp-castle.x","domainId":"networking","configuration":{"n":1e999}}}`), "payload.configuration"},

		// lab.completed.
		{"lab completed without attempts", typed("lab.completed", unit(nil)), "payload.attempts"},
		{"lab completed with negative attempts", typed("lab.completed", unit(map[string]any{"attempts": -1})), "payload.attempts"},
		{"lab completed with too many attempts", typed("lab.completed", unit(map[string]any{"attempts": MaxAttempts + 1})), "payload.attempts"},

		// challenge.completed.
		{"challenge without score", typed("challenge.completed", unit(map[string]any{"hintsUsed": 0, "attempts": 1})), "payload.score"},
		{"challenge score above range", typed("challenge.completed", unit(map[string]any{"score": 250, "hintsUsed": 0, "attempts": 1})), "payload.score"},
		{"challenge without hintsUsed", typed("challenge.completed", unit(map[string]any{"score": 80, "attempts": 1})), "payload.hintsUsed"},
		{"challenge with too many hints", typed("challenge.completed", unit(map[string]any{"score": 80, "hintsUsed": MaxHintsUsed + 1, "attempts": 1})), "payload.hintsUsed"},
		{"challenge without attempts", typed("challenge.completed", unit(map[string]any{"score": 80, "hintsUsed": 0})), "payload.attempts"},
		{"challenge attempts is null", typed("challenge.completed", unit(map[string]any{"score": 80, "hintsUsed": 0, "attempts": json.RawMessage(`null`)})), "payload.attempts"},

		// scenario.failed.
		{"scenario without kind", typed("scenario.failed", unit(map[string]any{"reason": "timeout"})), "payload.kind"},
		{"scenario with theory kind", typed("scenario.failed", unit(map[string]any{"kind": "theory", "reason": "timeout"})), "payload.kind"},
		{"scenario without reason", typed("scenario.failed", unit(map[string]any{"kind": "lab"})), "payload.reason"},
		{"scenario reason is not a string", typed("scenario.failed", unit(map[string]any{"kind": "lab", "reason": 5})), "payload.reason"},
		{"scenario reason too long", typed("scenario.failed", unit(map[string]any{"kind": "lab", "reason": strings.Repeat("é", MaxReasonLength+1)})), "payload.reason"},
		{"scenario reason with NUL", typed("scenario.failed", unit(map[string]any{"kind": "lab", "reason": "a\x00b"})), "payload.reason"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			_, err := Decode(tt.raw, testNow)
			if err == nil {
				t.Fatalf("Decode accepted %s", tt.raw)
			}
			var verr *ValidationError
			if !errors.As(err, &verr) {
				t.Fatalf("error is %T, want *ValidationError", err)
			}
			if verr.Field != tt.wantField {
				t.Errorf("rejected field = %q (%v), want %q", verr.Field, err, tt.wantField)
			}
		})
	}
}

func TestDecodeAccepts(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		raw  json.RawMessage
		want Payload
	}{
		{
			"lesson without score",
			typed("lesson.completed", unit(map[string]any{"kind": "visualization"})),
			LessonCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Kind: KindVisualization},
		},
		{
			"lesson with null score",
			typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": json.RawMessage(`null`)})),
			LessonCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Kind: KindTheory},
		},
		{
			"whole number written as a float",
			typed("lesson.completed", unit(map[string]any{"kind": "theory", "score": json.RawMessage(`85.0`)})),
			LessonCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Kind: KindTheory, Score: intPtr(85)},
		},
		{
			"boundary values",
			typed("challenge.completed", unit(map[string]any{"score": 0, "hintsUsed": MaxHintsUsed, "attempts": MaxAttempts})),
			ChallengeCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Score: 0, HintsUsed: MaxHintsUsed, Attempts: MaxAttempts},
		},
		{
			"reason exactly at the length limit",
			typed("scenario.failed", unit(map[string]any{"kind": "challenge", "reason": strings.Repeat("ế", MaxReasonLength)})),
			ScenarioFailed{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Kind: KindChallenge, Reason: strings.Repeat("ế", MaxReasonLength)},
		},
		{
			"unknown payload fields are dropped",
			typed("lab.completed", unit(map[string]any{"attempts": 3, "futureField": true})),
			LabCompleted{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Attempts: 3},
		},
		{
			"empty configuration object",
			typed("lab.configured", unit(map[string]any{"configuration": map[string]any{}})),
			LabConfigured{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Configuration: json.RawMessage(`{}`)},
		},
		{
			"configuration is canonicalised",
			json.RawMessage(`{"id":"0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a01","type":"lab.configured","occurredAt":"2026-01-15T09:30:00.000Z","payload":{"unitId":"networking.tcp-castle.refused-or-silent","domainId":"networking","configuration":{ "z": [1, 2.50, "<b>"], "a": {"k": null} }}}`),
			LabConfigured{UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking", Configuration: json.RawMessage(`{"a":{"k":null},"z":[1,2.50,"<b>"]}`)},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			got, err := Decode(tt.raw, testNow)
			if err != nil {
				t.Fatalf("Decode: %v", err)
			}
			if !reflect.DeepEqual(got.Data, tt.want) {
				t.Errorf("payload = %#v, want %#v", got.Data, tt.want)
			}
			// The stored payload must be exactly the typed payload.
			var stored, typedJSON any
			if err := json.Unmarshal(got.Payload, &stored); err != nil {
				t.Fatalf("stored payload is not JSON: %v", err)
			}
			wantJSON, _ := json.Marshal(tt.want)
			_ = json.Unmarshal(wantJSON, &typedJSON)
			if !reflect.DeepEqual(stored, typedJSON) {
				t.Errorf("stored payload = %s, want %s", got.Payload, wantJSON)
			}
		})
	}
}

func TestDecodeNormalisesEnvelope(t *testing.T) {
	t.Parallel()

	raw := event(map[string]any{
		"id":         "0B6F4C7E-2A51-4A0F-9A3E-0D5F6F1C1A01",
		"occurredAt": "2026-01-15T16:30:00.123456+07:00",
	})
	got, err := Decode(raw, testNow)
	if err != nil {
		t.Fatalf("Decode: %v", err)
	}
	if got.ID != uuid.MustParse("0b6f4c7e-2a51-4a0f-9a3e-0d5f6f1c1a01") {
		t.Errorf("id = %s", got.ID)
	}
	if text := got.OccurredAt.String(); text != "2026-01-15T09:30:00.123Z" {
		t.Errorf("occurredAt = %s, want UTC with millisecond precision", text)
	}
}

func TestDecodeFutureSkewBoundary(t *testing.T) {
	t.Parallel()

	atLimit := event(map[string]any{"occurredAt": testNow.Add(MaxFutureSkew).Format(time.RFC3339Nano)})
	if _, err := Decode(atLimit, testNow); err != nil {
		t.Errorf("an event exactly 24h ahead should be accepted: %v", err)
	}
	old := event(map[string]any{"occurredAt": "2019-01-01T00:00:00Z"})
	if _, err := Decode(old, testNow); err != nil {
		t.Errorf("an old event should be accepted: %v", err)
	}
}

func TestDecodeBatch(t *testing.T) {
	t.Parallel()

	valid := event(nil)

	t.Run("names the offending index", func(t *testing.T) {
		t.Parallel()
		_, err := DecodeBatch([]json.RawMessage{valid, valid, typed("packet.sent", unit(nil)), valid}, testNow)
		var batchErr *BatchError
		if !errors.As(err, &batchErr) {
			t.Fatalf("error is %T (%v), want *BatchError", err, err)
		}
		if batchErr.Index != 2 {
			t.Errorf("index = %d, want 2", batchErr.Index)
		}
		if !strings.HasPrefix(err.Error(), "events[2]: type ") {
			t.Errorf("message = %q, want it to start with the index and field", err.Error())
		}
	})

	t.Run("size limits", func(t *testing.T) {
		t.Parallel()
		for _, size := range []int{0, MaxBatchSize + 1} {
			_, err := DecodeBatch(make([]json.RawMessage, size), testNow)
			var sizeErr *BatchSizeError
			if !errors.As(err, &sizeErr) {
				t.Errorf("size %d: error is %T (%v), want *BatchSizeError", size, err, err)
			}
		}
		full := make([]json.RawMessage, MaxBatchSize)
		for i := range full {
			full[i] = event(map[string]any{"id": fmt.Sprintf("0b6f4c7e-2a51-4a0f-9a3e-%012d", i)})
		}
		if _, err := DecodeBatch(full, testNow); err != nil {
			t.Errorf("a batch of %d should be accepted: %v", MaxBatchSize, err)
		}
	})
}

func TestIdentifierPatterns(t *testing.T) {
	t.Parallel()

	unitIDs := map[string]bool{
		"networking.tcp-castle.three-way-handshake": true,
		"a.b.c":                      true,
		"ai-lab.rag-tower.top-k-2":   true,
		"networking.tcp-castle":      false,
		"networking.tcp-castle.a.b":  false,
		"networking..handshake":      false,
		"networking.tcp-castle.":     false,
		".tcp-castle.handshake":      false,
		"networking.tcp--castle.x":   false,
		"networking.-castle.x":       false,
		"networking.tcp castle.x":    false,
		"Networking.tcp-castle.x":    false,
		"":                           false,
		"networking.tcp-castle.x\n":  false,
		"networking.tcp-castle.ünit": false,
	}
	for id, want := range unitIDs {
		if got := IsUnitID(id); got != want {
			t.Errorf("IsUnitID(%q) = %v, want %v", id, got, want)
		}
	}

	slugs := map[string]bool{
		"networking":           true,
		"production-ready-api": true,
		"a1":                   true,
		"":                     false,
		"-a":                   false,
		"a-":                   false,
		"a--b":                 false,
		"a.b":                  false,
		"A":                    false,
	}
	for slug, want := range slugs {
		if got := IsSlug(slug); got != want {
			t.Errorf("IsSlug(%q) = %v, want %v", slug, got, want)
		}
	}
}

func TestNewProgressUpdatedShape(t *testing.T) {
	t.Parallel()

	id := uuid.MustParse("5f0c1f0e-5a8e-4a43-9d0a-3a1f4b6c7d8e")
	at := time.Date(2026, 1, 15, 10, 0, 0, 0, time.UTC)

	withScore, err := NewProgressUpdated(id, at, ProgressUpdated{
		UnitID: "networking.tcp-castle.refused-or-silent", DomainID: "networking",
		Kind: KindChallenge, Status: StatusCompleted, Score: intPtr(85),
	})
	if err != nil {
		t.Fatalf("NewProgressUpdated: %v", err)
	}
	raw, err := json.Marshal(withScore)
	if err != nil {
		t.Fatalf("Marshal: %v", err)
	}
	want := `{"id":"5f0c1f0e-5a8e-4a43-9d0a-3a1f4b6c7d8e","type":"progress.updated","occurredAt":"2026-01-15T10:00:00.000Z",` +
		`"payload":{"unitId":"networking.tcp-castle.refused-or-silent","domainId":"networking","kind":"challenge","status":"completed","score":85}}`
	if string(raw) != want {
		t.Errorf("envelope =\n %s\nwant\n %s", raw, want)
	}

	withoutScore, err := NewProgressUpdated(id, at, ProgressUpdated{
		UnitID: "networking.tcp-castle.lab", DomainID: "networking", Kind: KindLab, Status: StatusInProgress,
	})
	if err != nil {
		t.Fatalf("NewProgressUpdated: %v", err)
	}
	if strings.Contains(string(withoutScore.Payload), "score") {
		t.Errorf("payload %s should omit an absent score", withoutScore.Payload)
	}
}
