package bridge

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

var toolNames = []string{
	"academic_events", "academic_search_courses", "academic_terms", "academic_timetable", "ical_settings",
	"tasks_create", "tasks_delete", "tasks_list", "tasks_update", "user_get", "user_update",
}

func connect(t *testing.T, transport mcp.Transport) *mcp.ClientSession {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	client := mcp.NewClient(&mcp.Implementation{Name: "taskly-test", Version: "1.0.0"}, nil)
	session, err := client.Connect(ctx, transport, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := session.Close(); err != nil && !errors.Is(err, context.Canceled) {
			t.Error(err)
		}
	})
	return session
}

func checkTools(t *testing.T, session *mcp.ClientSession) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	result, err := session.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	names := make([]string, 0, len(result.Tools))
	for _, tool := range result.Tools {
		names = append(names, tool.Name)
		readOnly := strings.HasPrefix(tool.Name, "academic_") || tool.Name == "ical_settings" ||
			tool.Name == "tasks_list" || tool.Name == "user_get"
		if tool.Annotations == nil || tool.Annotations.ReadOnlyHint != readOnly {
			t.Errorf("incorrect read-only hint for %s: %+v", tool.Name, tool.Annotations)
		}
		if tool.Name == "user_update" {
			input := tool.InputSchema.(map[string]any)
			patch := input["properties"].(map[string]any)["patch"].(map[string]any)
			fields := patch["properties"].(map[string]any)
			if patch["additionalProperties"] != false || len(fields) != 2 ||
				fields["display_name"] == nil || fields["notification_lang"] == nil {
				t.Fatalf("unexpected user_update schema: %v", patch)
			}
		}
		if tool.Name == "ical_settings" {
			input := tool.InputSchema.(map[string]any)
			kind := input["properties"].(map[string]any)["kind"].(map[string]any)
			if !reflect.DeepEqual(input["required"], []any{"kind"}) ||
				!reflect.DeepEqual(kind["enum"], []any{"tasks", "timetable", "events"}) {
				t.Errorf("unexpected ical_settings schema: %v", input)
			}
		}
	}
	if !reflect.DeepEqual(names, toolNames) {
		t.Fatalf("tools %v, want %v", names, toolNames)
	}
}

func TestBridge(t *testing.T) {
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-MCP-Token") != "integration-test-token" {
			t.Error("missing MCP token")
		}
		body, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		switch r.Method + " " + r.URL.RequestURI() {
		case "GET /mcp/tasks?limit=1&q=integration+%26+report&scope=all":
			fmt.Fprint(w, `[{ "id": 42, "title": "MCP integration test", "subject_name_ja": "数学", "is_completed": false }]`)
		case "GET /mcp/tasks?scope=all&subject_id=25":
			fmt.Fprint(w, `[{"id":42,"subject_id":25}]`)
		case "GET /mcp/academic/terms":
			fmt.Fprint(w, `[{"id":"2026-fall","cohorts":[{"id":"ec4"}]}]`)
		case "GET /mcp/academic/mcp/timetable?cohort_id=ec4&from=2026-12-01&term_id=2026-fall&to=2026-12-02":
			fmt.Fprint(w, `{"occurrences":[{"courseId":"control"}]}`)
		case "GET /mcp/academic/mcp/courses?cohort_id=ec4&limit=5&offset=20&search=C%2B%2B+%26+%E6%BC%94%E7%BF%92&subject_id=25&term_id=2026-fall":
			fmt.Fprint(w, `{"items":[{"name":"C++ 演習","subjectId":25}],"nextOffset":25}`)
		case "GET /mcp/academic/mcp/events?cohort_id=ec4&from=2026-12-01&limit=5&offset=20&to=2026-12-31":
			fmt.Fprint(w, `{"items":[{"name":"冬季休業"}]}`)
		case "GET /mcp/academic/mcp/ical-settings?cohort_id=ec4&kind=timetable":
			fmt.Fprint(w, `{"url":"https://taskly.example.test/settings/ical?cohort=ec4&kind=timetable"}`)
		case "POST /mcp/tasks":
			if string(body) != `{"is_completion_disabled":true,"title":"new"}` {
				t.Errorf("unexpected create body %s", body)
			}
			fmt.Fprint(w, `{"id":42}`)
		case "PATCH /mcp/tasks/42":
			if string(body) != `{"deadline":null,"is_require_hand_in":false}` {
				t.Errorf("unexpected task patch %s", body)
			}
			fmt.Fprint(w, `{"ok":true}`)
		case "DELETE /mcp/tasks/42":
			w.WriteHeader(403)
			fmt.Fprint(w, `{"error":"forbidden"}`)
		case "GET /mcp/users/123":
			fmt.Fprint(w, `{"id":123}`)
		case "PATCH /mcp/users/123":
			if string(body) != `{"notification_lang":"en"}` {
				t.Errorf("unexpected profile patch %s", body)
			}
			fmt.Fprint(w, `{"ok":true}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			w.WriteHeader(500)
		}
	}))
	t.Cleanup(api.Close)

	server, err := New(api.URL+"/mcp/", "integration-test-token")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	toServer, toClient := mcp.NewInMemoryTransports()
	serverSession, err := server.Connect(ctx, toServer, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = serverSession.Close() })
	session := connect(t, toClient)
	checkTools(t, session)
	for _, tt := range []struct {
		name string
		args map[string]any
		want string
		fail bool
	}{
		{"tasks_list", map[string]any{"limit": 1, "search": "integration & report", "scope": "all"}, `[{"id":42,"title":"MCP integration test","subject_name_ja":"数学","is_completed":false}]`, false},
		{"tasks_list", map[string]any{"scope": "all", "subject_id": 25}, `[{"id":42,"subject_id":25}]`, false},
		{"tasks_list", map[string]any{"scope": "invalid"}, "invalid scope", true},
		{"tasks_list", map[string]any{"subject_id": 0}, "invalid subject_id", true},
		{"tasks_list", map[string]any{"subject_id": maxSafeInteger + 1}, "invalid subject_id", true},
		{"academic_terms", nil, `[{"id":"2026-fall","cohorts":[{"id":"ec4"}]}]`, false},
		{"academic_timetable", map[string]any{"cohort_id": "ec4", "from": "2026-12-01", "term_id": "2026-fall", "to": "2026-12-02"}, `{"occurrences":[{"courseId":"control"}]}`, false},
		{"academic_search_courses", map[string]any{"cohort_id": "ec4", "limit": 5, "offset": 20, "search": "C++ & 演習", "subject_id": 25, "term_id": "2026-fall"}, `{"items":[{"name":"C++ 演習","subjectId":25}],"nextOffset":25}`, false},
		{"academic_search_courses", map[string]any{"limit": "5"}, "invalid limit", true},
		{"academic_events", map[string]any{"cohort_id": "ec4", "from": "2026-12-01", "limit": 5, "offset": 20, "to": "2026-12-31"}, `{"items":[{"name":"冬季休業"}]}`, false},
		{"academic_events", map[string]any{"user_id": 42}, `unexpected argument "user_id"`, true},
		{"ical_settings", map[string]any{"kind": "timetable", "cohort_id": "ec4"}, `{"url":"https://taskly.example.test/settings/ical?cohort=ec4&kind=timetable"}`, false},
		{"ical_settings", nil, "missing kind", true},
		{"tasks_create", map[string]any{"title": "new", "is_completion_disabled": true}, `{"id":42}`, false},
		{"tasks_update", map[string]any{"id": 42, "patch": map[string]any{"deadline": nil, "is_require_hand_in": false}}, `{"ok":true}`, false},
		{"tasks_delete", map[string]any{"id": 42}, `HTTP 403 Forbidden: {"error":"forbidden"}`, true},
		{"user_get", map[string]any{"id": 123}, `{"id":123}`, false},
		{"user_update", map[string]any{"id": 123, "patch": map[string]any{"notification_lang": "en"}}, `{"ok":true}`, false},
		{"tasks_delete", map[string]any{"id": "../users/123"}, "invalid tool arguments", true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			call(t, ctx, session, tt.name, tt.args, tt.want, tt.fail)
		})
	}
}

// The release workflow points this test at the actual executable for each target.
func TestStdioBinary(t *testing.T) {
	binary := os.Getenv("TASKLY_MCP_TEST_BINARY")
	if binary == "" {
		t.Skip("set TASKLY_MCP_TEST_BINARY to a built executable")
	}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("X-MCP-Token") != "stdio-test-token" {
			t.Error("missing MCP token")
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		switch r.Method + " " + r.URL.RequestURI() {
		case "GET /tasks", "GET /academic/terms":
			fmt.Fprint(w, `[]`)
		case "GET /academic/mcp/ical-settings?kind=events":
			fmt.Fprint(w, `{"url":"https://taskly.example.test/settings/ical?kind=events"}`)
		default:
			t.Errorf("unexpected request %s %s", r.Method, r.URL)
			w.WriteHeader(500)
		}
	}))
	t.Cleanup(api.Close)
	binary, err := filepath.Abs(binary)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	t.Cleanup(cancel)
	cmd := exec.CommandContext(ctx, binary)
	cmd.Stderr = os.Stderr
	cmd.Env = append(os.Environ(), "TASKLY_MCP_BASE_URL="+api.URL, "TASKLY_MCP_TOKEN=", "MCP_TOKEN=stdio-test-token")
	session := connect(t, &mcp.CommandTransport{Command: cmd})
	checkTools(t, session)
	call(t, ctx, session, "tasks_list", nil, "[]", false)
	call(t, ctx, session, "academic_terms", nil, "[]", false)
	call(t, ctx, session, "ical_settings", map[string]any{"kind": "events"}, `{"url":"https://taskly.example.test/settings/ical?kind=events"}`, false)
}

func call(t *testing.T, ctx context.Context, session *mcp.ClientSession, name string, args map[string]any, want string, wantErr bool) {
	t.Helper()
	result, err := session.CallTool(ctx, &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatal(err)
	}
	if result.IsError != wantErr || len(result.Content) != 1 {
		t.Fatalf("unexpected result: %#v", result)
	}
	content, ok := result.Content[0].(*mcp.TextContent)
	if !ok || strings.TrimSpace(content.Text) != want {
		t.Fatalf("unexpected tool content: %#v, want %q", content, want)
	}
}
