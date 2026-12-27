package facade

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

func TestRemoteTransport(t *testing.T) {
	academicCalls := []struct {
		name, path, arguments, query, response, marker string
	}{
		{"academic_terms", "/academic/terms", `{}`, "", `[{"id":"2026-undergrad-second"}]`, "2026-undergrad-second"},
		{"academic_timetable", "/academic/mcp/timetable", `{"cohort_id":"ec4","from":"2026-12-21","to":"2026-12-25"}`,
			"cohort_id=ec4&from=2026-12-21&to=2026-12-25", `{"occurrences":[{"period":"1–2"}]}`, "1–2"},
		{"academic_search_courses", "/academic/mcp/courses", `{"search":"制御 + A","subject_id":7}`,
			url.Values{"search": {"制御 + A"}, "subject_id": {"7"}}.Encode(), `{"items":[{"name":"制御工学"}]}`, "制御工学"},
		{"academic_events", "/academic/mcp/events", `{"from":"2026-10-01","to":"2026-11-02"}`,
			"from=2026-10-01&to=2026-11-02", `{"items":[{"name":"未工祭"}]}`, "未工祭"},
		{"ical_settings", "/academic/mcp/ical-settings", `{"kind":"timetable","cohort_id":"ec4"}`,
			"cohort_id=ec4&kind=timetable", `{"url":"https://taskly.example.test/settings/ical?cohort=ec4&kind=timetable"}`, "/settings/ical"},
	}
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherEqual))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	defer func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
	}()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/users/mcp-identity":
			if r.Header.Get("X-MCP-OAuth-Token") != "oauth-token" {
				t.Error("wrong OAuth credential")
			}
			fmt.Fprint(w, `{"id":42}`)
		case "/tasks":
			if r.Header.Get("X-MCP-OAuth-Token") != "oauth-token" && r.Header.Get("X-MCP-Token") != "legacy-token" {
				t.Error("unexpected credential")
			}
			if r.URL.Query().Get("scope") != "all" {
				t.Error("missing shared scope")
			}
			fmt.Fprint(w, `{"items":[{"ID":1,"Title":"test task","subject_name_ja":"数学","is_completed":true}]}`)
		default:
			for _, call := range academicCalls {
				if r.URL.Path != call.path {
					continue
				}
				if r.Header.Get("X-MCP-OAuth-Token") != "oauth-token" && r.Header.Get("X-MCP-Token") != "legacy-token" {
					t.Error("academic request missing the user's credential")
				}
				if r.Method != http.MethodGet || r.URL.Query().Encode() != call.query {
					t.Errorf("unexpected academic request: %s %s", r.Method, r.URL)
				}
				fmt.Fprint(w, call.response)
				return
			}
			t.Errorf("unexpected upstream path %s", r.URL.Path)
		}
	}))
	defer upstream.Close()
	resource, issuer := "https://mcp.example.test/mcp", "https://auth.example.test"
	h, err := NewRemote(db, upstream.URL, resource, issuer)
	if err != nil {
		t.Fatal(err)
	}
	request := func(token, origin, method, params string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"`+method+`","params":`+params+`}`))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		req.Header.Set("MCP-Protocol-Version", "2025-11-25")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	unauthorized := request("", "", "tools/list", `{}`)
	if unauthorized.Code != 401 || !strings.Contains(unauthorized.Header().Get("WWW-Authenticate"), "https://mcp.example.test/.well-known/oauth-protected-resource/mcp") {
		t.Fatalf("missing OAuth discovery: %v", unauthorized.Result().Header)
	}
	if got := request("legacy-token", "https://evil.example.test", "tools/list", `{}`); got.Code != 403 {
		t.Fatalf("origin status %d", got.Code)
	}
	metadata := httptest.NewRecorder()
	h.ServeHTTP(metadata, httptest.NewRequest("GET", "/.well-known/oauth-protected-resource/mcp", nil))
	check(t, metadata, 200, `{"resource":"https://mcp.example.test/mcp","authorization_servers":["https://auth.example.test"],"scopes_supported":["taskly:mcp"],"bearer_methods_supported":["header"]}`)
	allowToken(mock, "legacy-token")
	init := request("legacy-token", "", "initialize", `{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}`)
	if init.Code != 200 || !strings.Contains(init.Body.String(), `"version":"2.0.0"`) || init.Header().Get("Mcp-Session-Id") != "" {
		t.Fatalf("initialize %d: %s", init.Code, init.Body)
	}
	expectToken(mock, "oauth-token").WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
	list := request("oauth-token", "", "tools/list", `{}`)
	var tools struct {
		Result struct {
			Tools []struct {
				Name        string
				Meta        map[string]any `json:"_meta"`
				Annotations struct {
					ReadOnlyHint bool `json:"readOnlyHint"`
				}
			}
		}
	}
	if list.Code != 200 || json.Unmarshal(list.Body.Bytes(), &tools) != nil || len(tools.Result.Tools) != 6+len(academicCalls) {
		t.Fatalf("list %d: %s", list.Code, list.Body)
	}
	readOnly := make(map[string]bool, len(tools.Result.Tools))
	for _, tool := range tools.Result.Tools {
		if tool.Meta["securitySchemes"] == nil {
			t.Errorf("missing auth metadata for %s", tool.Name)
		}
		readOnly[tool.Name] = tool.Annotations.ReadOnlyHint
	}
	for _, call := range academicCalls {
		if !readOnly[call.name] {
			t.Errorf("missing read-only tool: %s", call.name)
		}
	}
	authorize := func(token string) {
		if token == "legacy-token" {
			allowToken(mock, token)
			return
		}
		expectToken(mock, token).WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
	}
	for _, token := range []string{"legacy-token", "oauth-token"} {
		authorize(token)
		result := request(token, "", "tools/call", `{"name":"tasks_list","arguments":{"scope":"all"}}`)
		if result.Code != 200 || !strings.Contains(result.Body.String(), "test task") || !strings.Contains(result.Body.String(), `\"subject_name_ja\":\"数学\"`) || !strings.Contains(result.Body.String(), `\"is_completed\":true`) {
			t.Fatalf("call %d: %s", result.Code, result.Body)
		}
		for _, call := range academicCalls {
			authorize(token)
			result := request(token, "", "tools/call", `{"name":"`+call.name+`","arguments":`+call.arguments+`}`)
			if result.Code != 200 || !strings.Contains(result.Body.String(), call.marker) || strings.Contains(result.Body.String(), `"isError":true`) {
				t.Fatalf("%s over %s: %d %s", call.name, token, result.Code, result.Body)
			}
		}
	}
	// OAuth identities must not be reused by a different request.
	expectToken(mock, "oauth-token").WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
	result := request("oauth-token", "", "tools/call", `{"name":"user_get","arguments":{"id":123}}`)
	if result.Code != 200 || !strings.Contains(result.Body.String(), `"isError":true`) {
		t.Fatalf("other user call %d: %s", result.Code, result.Body)
	}
}
