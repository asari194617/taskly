package gqlH

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/electiveplan"
	"github.com/asari194617/taskly/apps/server/internal/legal"
	"github.com/gofiber/fiber/v2"
	"github.com/redis/go-redis/v9"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestElectivePlanGraphQLUsesCurrentAccountAndConsent(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&legal.Consent{}, &electiveplan.Record{}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []uint{1, 2} {
		consent := legal.Consent{
			UserID: id, TermsVersion: legal.Version, PrivacyVersion: legal.Version,
			SecurityVersion: legal.Version, DisplayLanguage: "ja",
		}
		if err := db.Create(&consent).Error; err != nil {
			t.Fatal(err)
		}
	}
	server := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	app := fiber.New()
	var userID uint
	app.Use(func(c *fiber.Ctx) error {
		if userID > 0 {
			c.Locals("user", &domain.User{ID: userID})
		}
		return c.Next()
	})
	NewHandler(db, rdb, nil).RegisterGraphQL(app.Group("/graphql"))

	request := func(query string, variables map[string]any, status int) string {
		t.Helper()
		body, err := json.Marshal(map[string]any{"query": query, "variables": variables})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest("POST", "/graphql/", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var data bytes.Buffer
		if _, err := data.ReadFrom(res.Body); err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != status {
			t.Fatalf("status %d, want %d: %s", res.StatusCode, status, data.String())
		}
		return data.String()
	}

	const query = "query { fifthYearElectivePlan { revision selection } }"
	const save = "mutation($plan: String!) { saveFifthYearElectivePlan(revision: 0, selection: $plan) }"
	variables := map[string]any{"plan": `{"preferences":{},"electives":["14-0121"]}`}
	request(query, nil, 401)
	request(save, variables, 401)
	userID = 3
	request(save, variables, 403)
	userID = 1
	request(save, variables, 200)
	if got := request(query, nil, 200); !strings.Contains(got, "14-0121") {
		t.Fatalf("owner response: %s", got)
	}
	userID = 2
	if got := request(query, nil, 200); strings.Contains(got, "14-0121") {
		t.Fatalf("another account received choices: %s", got)
	}
}
