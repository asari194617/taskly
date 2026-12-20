package middleware

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/gofiber/fiber/v2"
	"gorm.io/gorm"
)

var mcpOAuthClient = &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

// The API and MCP facade form the Taskly MCP resource server. OAuth
// credentials are only accepted through the dedicated MCP route allowlist.
func (mw *Middleware) userFromMCPOAuth(c *fiber.Ctx) int {
	resource := os.Getenv("MCP_OAUTH_RESOURCE")
	issuer := strings.TrimRight(os.Getenv("AUTH_ISSUER"), "/")
	id, secret := os.Getenv("AUTH_CLIENT_ID"), os.Getenv("AUTH_CLIENT_SECRET")
	token := c.Get("X-MCP-OAuth-Token")
	if resource == "" || token == "" || len(token) > 4096 || strings.EqualFold(os.Getenv("MCP_ENABLED"), "false") {
		return http.StatusUnauthorized
	}
	if issuer == "" || id == "" || secret == "" {
		return http.StatusServiceUnavailable
	}
	for _, raw := range []string{resource, issuer} {
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery || (u.Scheme != "https" && (u.Scheme != "http" || strings.EqualFold(os.Getenv("NODE_ENV"), "production"))) {
			return http.StatusServiceUnavailable
		}
	}
	form := url.Values{"token": {token}, "token_type_hint": {"access_token"}}
	req, err := http.NewRequestWithContext(c.UserContext(), http.MethodPost, issuer+"/oauth/introspect", strings.NewReader(form.Encode()))
	if err != nil {
		return http.StatusServiceUnavailable
	}
	req.SetBasicAuth(id, secret)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := mcpOAuthClient.Do(req)
	if err != nil {
		return http.StatusServiceUnavailable
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return http.StatusServiceUnavailable
	}
	var claims struct {
		Active    bool   `json:"active"`
		ClientID  string `json:"client_id"`
		Subject   string `json:"sub"`
		Scope     string `json:"scope"`
		Audience  string `json:"aud"`
		Issuer    string `json:"iss"`
		Expires   int64  `json:"exp"`
		TokenType string `json:"token_type"`
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 16385))
	if err != nil || len(body) > 16384 || json.Unmarshal(body, &claims) != nil {
		return http.StatusServiceUnavailable
	}
	if !claims.Active || claims.ClientID != "taskly-mcp-chatgpt" || claims.Scope != "taskly:mcp" || claims.Audience != resource || claims.Issuer != issuer || claims.TokenType != "Bearer" || claims.Expires <= time.Now().Unix() {
		return http.StatusUnauthorized
	}
	uid, err := strconv.ParseUint(claims.Subject, 10, strconv.IntSize)
	if err != nil || uid == 0 {
		return http.StatusUnauthorized
	}
	db := mw.db.WithContext(c.UserContext())
	var user domain.User
	if err := db.Where("id = ? AND is_deleted = 0", uid).First(&user).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		return http.StatusUnauthorized
	} else if err != nil {
		return http.StatusServiceUnavailable
	}
	var blocks int64
	if err := db.Model(&domain.Block{}).Where("user_id = ? AND (expires_at IS NULL OR expires_at > ?)", user.ID, time.Now()).Count(&blocks).Error; err != nil {
		return http.StatusServiceUnavailable
	}
	if blocks > 0 {
		return http.StatusUnauthorized
	}
	c.Locals("user", &user)
	c.Locals("mcpToken", true)
	return http.StatusOK
}
