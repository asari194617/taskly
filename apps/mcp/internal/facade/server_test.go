package facade

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
)

func newTestServer(t *testing.T, upstream http.HandlerFunc) (http.Handler, sqlmock.Sqlmock) {
	t.Helper()
	db, mock, err := sqlmock.New(sqlmock.QueryMatcherOption(sqlmock.QueryMatcherEqual))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Error(err)
		}
		_ = db.Close()
	})
	api := httptest.NewServer(upstream)
	t.Cleanup(api.Close)
	handler, err := New(db, api.URL+"/ignored-for-relative-root/")
	if err != nil {
		t.Fatal(err)
	}
	return handler, mock
}

func unexpectedUpstream(t *testing.T) http.HandlerFunc {
	t.Helper()
	return func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected upstream request: %s %s", r.Method, r.URL)
		w.WriteHeader(http.StatusInternalServerError)
	}
}

func expectToken(mock sqlmock.Sqlmock, token string) *sqlmock.ExpectedQuery {
	hash := sha256.Sum256([]byte(token))
	return mock.ExpectQuery(authQuery).WithArgs(hex.EncodeToString(hash[:]))
}

func allowToken(mock sqlmock.Sqlmock, token string) {
	expectToken(mock, token).WillReturnRows(sqlmock.NewRows([]string{"user_id"}).AddRow(123))
}

func request(h http.Handler, method, path, token, jsonBody string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(jsonBody))
	req.RemoteAddr = "192.0.2.1:1234"
	if token != "" {
		req.Header.Set("X-MCP-Token", token)
	}
	if jsonBody != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func check(t *testing.T, res *httptest.ResponseRecorder, status int, body string) {
	t.Helper()
	if res.Code != status {
		t.Fatalf("status %d, want %d: %s", res.Code, status, res.Body)
	}
	var got, want any
	if json.Unmarshal(res.Body.Bytes(), &got) != nil || json.Unmarshal([]byte(body), &want) != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("body %s, want %s", res.Body, body)
	}
}

func TestAuthentication(t *testing.T) {
	h, mock := newTestServer(t, unexpectedUpstream(t))
	check(t, request(h, "GET", "/tasks", "", ""), 401, `{"error":"missing token"}`)
	expectToken(mock, "invalid").WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
	check(t, request(h, "GET", "/tasks", "invalid", ""), 401, `{"error":"invalid token"}`)
	expectToken(mock, "offline").WillReturnError(errors.New("database unavailable"))
	check(t, request(h, "GET", "/tasks", "offline", ""), 500, `{"error":"internal server error"}`)

	allowToken(mock, "primary")
	allowToken(mock, "legacy")
	for _, primary := range []string{"primary", ""} {
		req := httptest.NewRequest("GET", "/users/456", nil)
		req.Header.Set("X-MCP-Token", primary)
		req.Header.Set("X-MCP-API-Token", "legacy")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		check(t, rec, 403, `{"error":"forbidden"}`)
	}
}

func TestTasks(t *testing.T) {
	var calls atomic.Int32
	h, mock := newTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Header.Get("X-MCP-Token") != "allowed" {
			t.Error("upstream did not receive the MCP token")
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /tasks":
			query := r.URL.Query()
			if query.Get("q") == "shared" && query.Get("scope") != "all" {
				t.Errorf("missing shared scope: %v", query)
			}
			if query.Get("q") == "linked" && query.Get("subject_id") != "7" {
				t.Errorf("missing exact subject filter: %v", query)
			}
			switch query.Get("q") {
			case "report & 日本語":
				if query.Get("limit") != "50" || query.Get("offset") != "10" {
					t.Errorf("unexpected pagination: %v", query)
				}
			case "":
				if query.Get("limit") != "200" || query.Get("offset") != "0" {
					t.Errorf("unexpected default pagination: %v", query)
				}
			case "clamped":
				if query.Get("limit") != "500" || query.Get("offset") != "0" {
					t.Errorf("unexpected clamped pagination: %v", query)
				}
			}
			fmt.Fprint(w, `{"items":[{"ID":7,"Title":"task","is_completion_disabled":false,"Deadline":null,"IsHidden":false,"subject_name_ja":"数学","subject_name_en":null,"is_completed":true,"completed_at":"2026-12-01T12:00:00Z","image_keys":["key"],"image_url":"https://images.example.test/key","image_urls":["https://images.example.test/key"],"internal_field":"private"}],"next_cursor":null}`)
		case "POST /tasks":
			data, _ := io.ReadAll(r.Body)
			if string(data) != `{"title":"new","subject_id":1}` || r.Header.Get("Content-Type") != "application/json" {
				t.Errorf("unexpected create payload: %s", data)
			}
			w.WriteHeader(201)
			fmt.Fprint(w, `{"ID":8}`)
		case "PATCH /tasks/8":
			fmt.Fprint(w, `{"id":8}`)
		case "DELETE /tasks/8":
			w.WriteHeader(204)
		default:
			t.Errorf("unexpected upstream request: %s %s", r.Method, r.URL)
			w.WriteHeader(500)
		}
	})

	const list = `[{"id":7,"title":"task","is_completion_disabled":false,"deadline":null,"is_hidden":false,"subject_name_ja":"数学","subject_name_en":null,"is_completed":true,"completed_at":"2026-12-01T12:00:00Z","image_keys":["key"],"image_url":"https://images.example.test/key","image_urls":["https://images.example.test/key"]}]`
	for _, tt := range []struct {
		method, path, body, want string
		status                   int
	}{
		{"GET", "/tasks?limit=50&offset=10&q=report+%26+%E6%97%A5%E6%9C%AC%E8%AA%9E", "", list, 200},
		{"GET", "/tasks", "", list, 200},
		{"GET", "/tasks?limit=999&offset=-10&q=clamped", "", list, 200},
		{"GET", "/tasks?q=shared&scope=all", "", list, 200},
		{"GET", "/tasks?q=linked&scope=all&subject_id=7", "", list, 200},
		{"GET", "/tasks?subject_id=7.5", "", `{"error":"invalid subject_id"}`, 400},
		{"GET", "/tasks?scope=someone-else", "", `{"error":"invalid scope"}`, 400},
		{"POST", "/tasks", `{"title":"new","subject_id":1}`, `{"id":8}`, 201},
		{"PATCH", "/tasks/8", `{"title":"updated"}`, `{"ok":true}`, 200},
		{"DELETE", "/tasks/8", "", `{"ok":true}`, 200},
		{"GET", "/tasks?limit=invalid", "", `{"error":"invalid pagination"}`, 400},
		{"GET", "/tasks?offset=9007199254740992", "", `{"error":"invalid pagination"}`, 400},
		{"PATCH", "/tasks/1.5", "{}", `{"error":"invalid id"}`, 400},
		{"POST", "/tasks", "{", `{"error":"invalid JSON"}`, 400},
	} {
		t.Run(tt.method+tt.path, func(t *testing.T) {
			allowToken(mock, "allowed")
			check(t, request(h, tt.method, tt.path, "allowed", tt.body), tt.status, tt.want)
		})
	}
	if calls.Load() != 8 {
		t.Fatalf("upstream called %d times", calls.Load())
	}
}

func TestTaskUpstreamFailures(t *testing.T) {
	h, mock := newTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Query().Get("q") {
		case "denied":
			w.WriteHeader(403)
			fmt.Fprint(w, `{"error":"forbidden"}`)
		case "plain":
			w.WriteHeader(503)
			fmt.Fprint(w, "unavailable")
		case "empty":
			fmt.Fprint(w, "{}")
		case "malformed":
			fmt.Fprint(w, `{"items":false}`)
		default:
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			_ = conn.Close()
		}
	})
	for _, tt := range []struct {
		query, want string
		status      int
	}{
		{"denied", `{"error":"forbidden"}`, 403},
		{"plain", `{"error":"unavailable"}`, 503},
		{"empty", `[]`, 200},
		{"malformed", `{"error":"task API unavailable"}`, 502},
		{"closed", `{"error":"task API unavailable"}`, 502},
	} {
		allowToken(mock, "allowed")
		check(t, request(h, "GET", "/tasks?q="+tt.query, "allowed", ""), tt.status, tt.want)
	}
}

func TestProfile(t *testing.T) {
	var updates atomic.Int32
	h, mock := newTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		updates.Add(1)
		if r.Method != "PATCH" || r.URL.Path != "/users/me" || r.Header.Get("X-MCP-Token") != "allowed" {
			t.Errorf("unexpected profile request: %s %s", r.Method, r.URL)
		}
		body, _ := io.ReadAll(r.Body)
		switch string(body) {
		case `{"display_name":"Taskly","notification_lang":"en"}`:
			w.WriteHeader(204)
		case `{"notification_lang":"invalid"}`:
			w.WriteHeader(400)
			fmt.Fprint(w, `{"error":"invalid notification_lang"}`)
		default:
			t.Errorf("unexpected profile patch %s", body)
			w.WriteHeader(500)
		}
	})

	columns := []string{"id", "email", "display_name", "is_deleted", "notification_lang", "is_registered", "is_agreed_policies", "created_at"}
	allowToken(mock, "allowed")
	mock.ExpectQuery(profileQuery).WithArgs(123).WillReturnRows(sqlmock.NewRows(columns).
		AddRow(123, "sample@example.test", nil, 0, "en", 1, nil, time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)))
	check(t, request(h, "GET", "/users/123", "allowed", ""), 200,
		`{"id":123,"email":"sample@example.test","display_name":null,"is_deleted":0,"notification_lang":"en","is_registered":1,"is_agreed_policies":null,"created_at":"2026-01-02T03:04:05.000Z"}`)
	allowToken(mock, "allowed")
	mock.ExpectQuery(profileQuery).WithArgs(123).WillReturnError(sql.ErrNoRows)
	check(t, request(h, "GET", "/users/123", "allowed", ""), 404, `{"error":"not found"}`)

	for _, body := range []string{`{"is_deleted":"0"}`, `{"is_registered":true}`, `{"is_agreed_policies":true}`,
		`{"notification_lang":null}`, `{"notification_lang":1}`, `[]`, `null`} {
		allowToken(mock, "allowed")
		check(t, request(h, "PATCH", "/users/123", "allowed", body), 400, `{"error":"invalid profile patch"}`)
	}
	allowToken(mock, "allowed")
	check(t, request(h, "PATCH", "/users/456", "allowed", "{}"), 403, `{"error":"forbidden"}`)
	allowToken(mock, "allowed")
	check(t, request(h, "PATCH", "/users/123", "allowed", "{}"), 200, `{"ok":true}`)
	allowToken(mock, "allowed")
	check(t, request(h, "PATCH", "/users/123", "allowed",
		`{"display_name":"Taskly","notification_lang":"en"}`), 200, `{"ok":true}`)
	allowToken(mock, "allowed")
	check(t, request(h, "PATCH", "/users/123", "allowed", `{"notification_lang":"invalid"}`),
		400, `{"error":"invalid notification_lang"}`)
	if updates.Load() != 2 {
		t.Fatalf("upstream got %d profile patches", updates.Load())
	}
}

func TestReadiness(t *testing.T) {
	var upstreamStatus atomic.Int32
	h, mock := newTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/readyz" || r.Header.Get("X-MCP-Token") != "" {
			t.Errorf("unexpected readiness request: %s", r.URL)
		}
		w.WriteHeader(int(upstreamStatus.Load()))
	})
	ready := func(status int, ok bool) {
		t.Helper()
		check(t, request(h, "GET", "/readyz", "", ""), status, fmt.Sprintf(`{"ok":%t}`, ok))
	}
	upstreamStatus.Store(200)
	for i := range 2 {
		mock.ExpectQuery("SELECT 1").WillReturnRows(sqlmock.NewRows([]string{"1"}).AddRow(1))
		ready(200, true)
		if i == 0 {
			mock.ExpectQuery("SELECT 1").WillReturnError(errors.New("offline"))
			ready(503, false)
			check(t, request(h, "GET", "/healthz", "", ""), 200, `{"ok":true}`)
		}
	}
	upstreamStatus.Store(503)
	mock.ExpectQuery("SELECT 1").WillReturnRows(sqlmock.NewRows([]string{"1"}).AddRow(1))
	ready(503, false)
}

func TestRateLimitBeforeAuthentication(t *testing.T) {
	h, mock := newTestServer(t, unexpectedUpstream(t))
	for i := range requestsPerMinute {
		token := fmt.Sprintf("invalid-%d", i)
		expectToken(mock, token).WillReturnRows(sqlmock.NewRows([]string{"user_id"}))
		req := httptest.NewRequest("GET", "/tasks", nil)
		req.RemoteAddr = fmt.Sprintf("192.0.2.1:%d", 2000+i)
		req.Header.Set("X-MCP-Token", token)
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("192.0.2.%d", i%254+1))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		check(t, rec, 401, `{"error":"invalid token"}`)
	}
	limited := request(h, "GET", "/users/1", "another-token", "")
	check(t, limited, 429, `{"error":"rate limit exceeded"}`)
	if retry, _ := strconv.Atoi(limited.Header().Get("Retry-After")); retry <= 0 {
		t.Fatal("missing or invalid Retry-After")
	}
	check(t, request(h, "GET", "/readyz", "", ""), 429, `{"error":"rate limit exceeded"}`)
	check(t, request(h, "GET", "/healthz", "", ""), 200, `{"ok":true}`)

	req := httptest.NewRequest("GET", "/tasks", nil)
	req.RemoteAddr = "192.0.2.2:1234"
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	check(t, rec, 401, `{"error":"missing token"}`)
}

func TestRateLimitWindowExpires(t *testing.T) {
	l := peerLimiter{peers: make(map[string]peerWindow)}
	now := time.Now()
	for range requestsPerMinute {
		l.take("peer1", now)
	}
	if _, _, ok := l.take("peer1", now.Add(time.Minute-time.Second)); ok {
		t.Fatal("budget reset before the minute elapsed")
	}
	if remaining, _, ok := l.take("peer2", now.Add(time.Minute)); !ok || remaining != requestsPerMinute-1 {
		t.Fatal("new budget is incorrect")
	}
	if _, ok := l.peers["peer1"]; ok {
		t.Fatal("expired peer was retained")
	}
}
