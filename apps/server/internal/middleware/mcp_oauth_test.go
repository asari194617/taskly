package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/legal"
	"github.com/gofiber/fiber/v2"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestMCPOAuthResourceAndRouteBoundaries(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:mcp-oauth-policy?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.User{}, &domain.Block{}, &legal.Consent{}); err != nil {
		t.Fatal(err)
	}
	user := domain.User{Email: "oauth-mcp@example.test"}
	if err := db.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	if err := legal.Accept(db, user.ID, legal.Version, legal.Version, legal.Version, "ja"); err != nil {
		t.Fatal(err)
	}
	const resource = "https://mcp.example.test/mcp"
	var issuer string
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, secret, ok := r.BasicAuth()
		if !ok || id != "taskly-web" || secret != "test-only-secret" || r.URL.Path != "/oauth/introspect" {
			t.Error("wrong introspection request")
		}
		_ = r.ParseForm()
		claims := map[string]any{"active": true, "client_id": "taskly-mcp-chatgpt", "scope": "taskly:mcp", "aud": resource, "iss": issuer, "token_type": "Bearer", "sub": strconv.FormatUint(uint64(user.ID), 10), "exp": time.Now().Add(time.Minute).Unix()}
		switch r.Form.Get("token") {
		case "wrong-aud":
			claims["aud"] = "https://guidance.example.test/mcp"
		case "wrong-client":
			claims["client_id"] = "nnct-guidance-chatgpt"
		case "wrong-scope":
			claims["scope"] = "taskly:login"
		case "wrong-issuer":
			claims["iss"] = "https://evil.example.test"
		case "expired":
			claims["exp"] = time.Now().Add(-time.Minute).Unix()
		case "revoked":
			claims["active"] = false
		}
		_ = json.NewEncoder(w).Encode(claims)
	}))
	defer auth.Close()
	issuer = auth.URL
	t.Setenv("NODE_ENV", "test")
	t.Setenv("MCP_ENABLED", "true")
	t.Setenv("MCP_OAUTH_RESOURCE", resource)
	t.Setenv("AUTH_ISSUER", issuer)
	t.Setenv("AUTH_CLIENT_ID", "taskly-web")
	t.Setenv("AUTH_CLIENT_SECRET", "test-only-secret")
	mw := NewMiddleware(db, nil, nil)
	app := fiber.New()
	app.Use(mw.ApiKeyRouteScope)
	app.Use(mw.AuthRequired)
	app.Get("/tasks", func(c *fiber.Ctx) error {
		if c.Locals("mcpToken") != true || c.Locals("user").(*domain.User).ID != user.ID {
			return c.SendStatus(500)
		}
		return c.SendStatus(200)
	})
	app.Get("/users/mcp-identity", func(c *fiber.Ctx) error { return c.SendStatus(200) })
	app.Get("/academic/mcp/timetable", func(c *fiber.Ctx) error {
		if c.Locals("user").(*domain.User).ID != user.ID {
			return c.SendStatus(500)
		}
		return c.SendStatus(200)
	})
	app.Get("/settings", func(c *fiber.Ctx) error { return c.SendStatus(200) })
	call := func(path, token string, ambiguous bool) int {
		req := httptest.NewRequest("GET", path, nil)
		req.Header.Set("X-MCP-OAuth-Token", token)
		if ambiguous {
			req.Header.Set("X-MCP-Token", "legacy")
		}
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	if got := call("/tasks", "valid", false); got != 200 {
		t.Fatalf("valid status %d", got)
	}
	if got := call("/users/mcp-identity", "valid", false); got != 200 {
		t.Fatalf("identity status %d", got)
	}
	if got := call("/academic/mcp/timetable", "valid", false); got != 200 {
		t.Fatalf("academic route status %d", got)
	}
	if got := call("/academic/mcp/timetable", "wrong-aud", false); got != 401 {
		t.Fatalf("wrong audience on academic route: %d", got)
	}
	if got := call("/ical/tokens", "valid", false); got != 403 {
		t.Fatalf("token management reachable through OAuth: %d", got)
	}
	for _, token := range []string{"wrong-aud", "wrong-client", "wrong-scope", "wrong-issuer", "expired", "revoked"} {
		if got := call("/tasks", token, false); got != 401 {
			t.Errorf("%s status=%d", token, got)
		}
	}
	if got := call("/settings", "valid", false); got != 403 {
		t.Fatalf("out-of-scope status %d", got)
	}
	if got := call("/tasks", "valid", true); got != 403 {
		t.Fatalf("ambiguous status %d", got)
	}
	if err := db.Create(&domain.Block{UserID: user.ID}).Error; err != nil {
		t.Fatal(err)
	}
	if got := call("/tasks", "valid", false); got != 401 {
		t.Fatalf("blocked status %d", got)
	}
}
