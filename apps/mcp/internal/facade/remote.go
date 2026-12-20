package facade

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/asari194617/taskly/apps/mcp/internal/bridge"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type remoteIdentityKey struct{}

func resourceMetadata(resource, issuer string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"resource": resource, "authorization_servers": []string{issuer},
			"scopes_supported": []string{"taskly:mcp"}, "bearer_methods_supported": []string{"header"},
		})
	}
}

func (s server) remote(routes http.Handler, resource, issuer string) (http.Handler, error) {
	issuer = strings.TrimRight(issuer, "/")
	var metadata string
	if resource != "" {
		u, err := url.Parse(resource)
		auth, authErr := url.Parse(issuer)
		if err != nil || authErr != nil || u.Host == "" || u.Path != "/mcp" || u.RawPath != "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || (u.Scheme != "https" && u.Scheme != "http") || auth.Host == "" || auth.User != nil || auth.RawQuery != "" || auth.ForceQuery || auth.Fragment != "" || (auth.Scheme != "https" && auth.Scheme != "http") {
			return nil, errors.New("invalid MCP OAuth resource or issuer")
		}
		metadata = u.Scheme + "://" + u.Host + "/.well-known/oauth-protected-resource/mcp"
	}
	// Stateless transport binds the authenticated identity to this HTTP request;
	// each tool call and protocol request must present its own credential.
	transport := mcp.NewStreamableHTTPHandler(func(r *http.Request) *mcp.Server {
		user := r.Context().Value(remoteIdentityKey{}).(identity)
		return bridge.NewRemote(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			routes.ServeHTTP(w, req.WithContext(context.WithValue(req.Context(), remoteIdentityKey{}, user)))
		}), metadata != "")
	}, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Taskly's MCP clients connect directly over HTTP, without browser origins.
		// Reject all Origin-bearing requests, including null, to prevent rebinding.
		if len(r.Header.Values("Origin")) != 0 {
			writeError(w, http.StatusForbidden, "origin not allowed")
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		parts := strings.Fields(r.Header.Get("Authorization"))
		if len(r.Header.Values("Authorization")) != 1 || len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || len(parts[1]) > 4096 {
			remoteUnauthorized(w, metadata)
			return
		}
		user, status := s.remoteIdentity(r.Context(), parts[1], metadata != "")
		if status == http.StatusUnauthorized {
			remoteUnauthorized(w, metadata)
			return
		}
		if status != http.StatusOK {
			writeError(w, status, "authentication unavailable or forbidden")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
		transport.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), remoteIdentityKey{}, user)))
	}), nil
}

func remoteUnauthorized(w http.ResponseWriter, metadata string) {
	challenge := `Bearer realm="Taskly MCP"`
	if metadata != "" {
		challenge += `, resource_metadata="` + metadata + `", scope="taskly:mcp"`
	}
	w.Header().Set("WWW-Authenticate", challenge)
	writeError(w, http.StatusUnauthorized, "unauthorized")
}

func (s server) remoteIdentity(ctx context.Context, token string, oauth bool) (identity, int) {
	digest := sha256.Sum256([]byte(token))
	dbCtx, cancel := context.WithTimeout(ctx, dbTimeout)
	defer cancel()
	user := identity{token: token}
	err := s.db.QueryRowContext(dbCtx, authQuery, hex.EncodeToString(digest[:])).Scan(&user.id)
	if err == nil {
		return user, http.StatusOK
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return identity{}, http.StatusServiceUnavailable
	}
	if !oauth {
		return identity{}, http.StatusUnauthorized
	}
	user.oauth = true
	status, data, err := s.api.requestWithIdentity(ctx, user, http.MethodGet, &url.URL{Path: "/users/mcp-identity"}, nil)
	if err != nil {
		return identity{}, http.StatusServiceUnavailable
	}
	if status == http.StatusUnauthorized || status == http.StatusForbidden {
		return identity{}, status
	}
	if status != http.StatusOK {
		return identity{}, http.StatusServiceUnavailable
	}
	var result struct {
		ID uint64 `json:"id"`
	}
	if json.Unmarshal(data, &result) != nil || result.ID == 0 {
		return identity{}, http.StatusServiceUnavailable
	}
	user.id = result.ID
	return user, http.StatusOK
}
