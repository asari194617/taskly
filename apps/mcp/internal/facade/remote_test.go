package facade

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
)

func TestRemoteTransport(t *testing.T) {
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
				Name string
				Meta map[string]any `json:"_meta"`
			}
		}
	}
	if list.Code != 200 || json.Unmarshal(list.Body.Bytes(), &tools) != nil || len(tools.Result.Tools) != 6 {
		t.Fatalf("list %d: %s", list.Code, list.Body)
	}
	for _, tool := range tools.Result.Tools {
		if tool.Meta["securitySchemes"] == nil {
			t.Errorf("missing auth metadata for %s", tool.Name)
		}
	}
	for _, token := range []string{"legacy-token", "oauth-token"} {
		if token == "legacy-token" {
			allowToken(mock, token)
		} else {
			expectToken(mock, token).WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
		}
		result := request(token, "", "tools/call", `{"name":"tasks_list","arguments":{"scope":"all"}}`)
		if result.Code != 200 || !strings.Contains(result.Body.String(), "test task") || !strings.Contains(result.Body.String(), `\"subject_name_ja\":\"数学\"`) || !strings.Contains(result.Body.String(), `\"is_completed\":true`) {
			t.Fatalf("call %d: %s", result.Code, result.Body)
		}
	}
	// OAuth identities must not be reused by a different request.
	expectToken(mock, "oauth-token").WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
	result := request("oauth-token", "", "tools/call", `{"name":"user_get","arguments":{"id":123}}`)
	if result.Code != 200 || !strings.Contains(result.Body.String(), `"isError":true`) {
		t.Fatalf("other user call %d: %s", result.Code, result.Body)
	}
}
