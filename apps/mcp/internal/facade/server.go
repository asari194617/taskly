package facade

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"math"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sync/errgroup"
)

const (
	dbTimeout        = 5 * time.Second
	readinessTimeout = 1500 * time.Millisecond
	maxSafeInteger   = 1<<53 - 1
)

const authQuery = `SELECT m.user_id FROM mcps m
JOIN users u ON u.id = m.user_id AND u.is_deleted = 0
WHERE m.hashed_token = ? AND (m.expires_at IS NULL OR m.expires_at > NOW())
AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = u.id
  AND (b.expires_at IS NULL OR b.expires_at > NOW())) LIMIT 1`

const profileQuery = `SELECT id, email, display_name, is_deleted, notification_lang,
is_registered, is_agreed_policies, created_at FROM users WHERE id = ? LIMIT 1`

type server struct {
	db  *sql.DB
	api upstream
}

type identity struct {
	id    uint64
	token string
	oauth bool
}

type errorBody struct {
	Error string `json:"error"`
}

type healthBody struct {
	OK bool `json:"ok"`
}

func New(db *sql.DB, apiBaseURL string) (http.Handler, error) {
	return NewRemote(db, apiBaseURL, "", "")
}

func NewRemote(db *sql.DB, apiBaseURL, resource, issuer string) (http.Handler, error) {
	api, err := newUpstream(apiBaseURL)
	if err != nil {
		return nil, err
	}
	s := server{db: db, api: api}
	mux := http.NewServeMux()
	remote, err := s.remote(mux, resource, issuer)
	if err != nil {
		return nil, err
	}
	mux.Handle("/mcp", remote)
	registerDiscovery(mux, resource)
	if resource != "" {
		mux.HandleFunc("GET /.well-known/oauth-protected-resource/mcp", resourceMetadata(resource, strings.TrimRight(issuer, "/")))
		mux.HandleFunc("GET /.well-known/oauth-protected-resource", resourceMetadata(resource, strings.TrimRight(issuer, "/")))
	}
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, healthBody{OK: true})
	})
	mux.HandleFunc("GET /readyz", s.ready)
	mux.HandleFunc("GET /tasks", s.authenticate(s.listTasks))
	mux.HandleFunc("POST /tasks", s.authenticate(s.createTask))
	mux.HandleFunc("PATCH /tasks/{id}", s.authenticate(s.modifyTask))
	mux.HandleFunc("DELETE /tasks/{id}", s.authenticate(s.modifyTask))
	mux.HandleFunc("GET /users/{id}", s.authenticate(s.profile))
	mux.HandleFunc("PATCH /users/{id}", s.authenticate(s.patchProfile))
	for _, path := range []string{
		"/academic/terms", "/academic/mcp/timetable", "/academic/mcp/courses", "/academic/mcp/events", "/academic/mcp/ical-settings",
	} {
		mux.HandleFunc("GET "+path, s.authenticate(s.academic(path)))
	}
	limiter := peerLimiter{peers: make(map[string]peerWindow)}
	return limiter.wrap(mux), nil
}

func (s server) ready(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), readinessTimeout)
	defer cancel()
	checks, ctx := errgroup.WithContext(ctx)
	checks.Go(func() error {
		var one int
		return s.db.QueryRowContext(ctx, "SELECT 1").Scan(&one)
	})
	checks.Go(func() error {
		if !s.api.ready(ctx) {
			return errors.New("task API unavailable")
		}
		return nil
	})
	if err := checks.Wait(); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, healthBody{})
		return
	}
	writeJSON(w, http.StatusOK, healthBody{OK: true})
}

func (s server) authenticate(next func(http.ResponseWriter, *http.Request, identity)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if user, ok := r.Context().Value(remoteIdentityKey{}).(identity); ok {
			next(w, r, user)
			return
		}
		token := r.Header.Get("X-MCP-Token")
		if token == "" {
			token = r.Header.Get("X-MCP-API-Token")
		}
		if token == "" {
			writeError(w, http.StatusUnauthorized, "missing token")
			return
		}

		digest := sha256.Sum256([]byte(token))
		ctx, cancel := context.WithTimeout(r.Context(), dbTimeout)
		defer cancel()
		var id uint64
		switch err := s.db.QueryRowContext(ctx, authQuery, hex.EncodeToString(digest[:])).Scan(&id); {
		case errors.Is(err, sql.ErrNoRows):
			writeError(w, http.StatusUnauthorized, "invalid token")
		case err != nil:
			slog.ErrorContext(r.Context(), "MCP token lookup failed", "error", err)
			writeError(w, http.StatusInternalServerError, "internal server error")
		default:
			next(w, r, identity{id: id, token: token})
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if value != nil {
		_ = json.NewEncoder(w).Encode(value)
	}
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, errorBody{Error: message})
}

func readJSON(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	var limitErr *http.MaxBytesError
	switch {
	case errors.As(err, &limitErr):
		writeError(w, http.StatusRequestEntityTooLarge, "body too large")
	case err != nil:
		writeError(w, http.StatusBadRequest, "invalid body")
	default:
		mediaType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		switch {
		case len(body) == 0 && mediaType == "":
			return nil, true
		case mediaType == "application/json" && json.Valid(body):
			return body, true
		case mediaType == "application/json":
			writeError(w, http.StatusBadRequest, "invalid JSON")
		case mediaType == "text/plain":
			data, _ := json.Marshal(string(body))
			return data, true
		default:
			writeError(w, http.StatusUnsupportedMediaType, "unsupported content type")
		}
	}
	return nil, false
}

// The legacy facade exposed JavaScript-safe integer IDs and pagination.
func safeInteger(value float64) bool {
	return math.Trunc(value) == value && math.Abs(value) <= maxSafeInteger
}

func parseNumber(raw string) float64 {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0
	}
	if len(raw) > 2 && raw[0] == '0' && strings.ContainsRune("xXoObB", rune(raw[1])) {
		if value, err := strconv.ParseUint(raw, 0, 64); err == nil && !strings.Contains(raw, "_") {
			return float64(value)
		}
		return math.NaN()
	}
	if strings.ContainsAny(raw, "_xXpP") {
		return math.NaN()
	}
	value, err := strconv.ParseFloat(raw, 64)
	if err != nil {
		return math.NaN()
	}
	return value
}

func resourceID(r *http.Request) (uint64, bool) {
	id := parseNumber(r.PathValue("id"))
	if !safeInteger(id) || id <= 0 {
		return 0, false
	}
	return uint64(id), true
}

func (s server) forward(w http.ResponseWriter, r *http.Request, user identity, path *url.URL, body []byte, want int, failure string) (json.RawMessage, bool) {
	method := r.Method
	if method == http.MethodHead {
		method = http.MethodGet
	}
	status, data, err := s.api.requestWithIdentity(r.Context(), user, method, path, body)
	switch {
	case err != nil:
		writeError(w, http.StatusBadGateway, failure)
	case status != want:
		if len(data) == 0 {
			writeJSON(w, status, nil)
		} else {
			writeJSON(w, status, data)
		}
	default:
		return data, true
	}
	return nil, false
}
