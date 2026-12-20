package gqlH

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/legal"
	"github.com/gofiber/fiber/v2"
	"github.com/redis/go-redis/v9"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestAdminNotificationSettings(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:admin-notification-settings?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.RoleUser{}, &legal.Consent{}, &domain.NotificationDevice{}, &domain.NotificationTypePref{}, &domain.Log{}); err != nil {
		t.Fatal(err)
	}
	for _, row := range []any{
		&domain.RoleUser{UserID: 1, Role: "admin"},
		&legal.Consent{UserID: 1, TermsVersion: legal.Version, PrivacyVersion: legal.Version, SecurityVersion: legal.Version, DisplayLanguage: "ja"},
		&domain.NotificationDevice{ID: 1, UserID: 42, Platform: "WEBPUSH", IsEnabled: true},
		&domain.NotificationDevice{ID: 2, UserID: 42, Platform: "WEBPUSH", IsEnabled: true},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Model(&domain.NotificationDevice{}).Where("id = 2").Update("is_enabled", false).Error; err != nil {
		t.Fatal(err)
	}
	server := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: server.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })
	app := fiber.New()
	app.Use(func(c *fiber.Ctx) error { c.Locals("user", &domain.User{ID: 1}); return c.Next() })
	NewHandler(db, rdb, nil).RegisterGraphQL(app.Group("/graphql"))

	assertSettings := func(email, push, morning bool) {
		t.Helper()
		body, _ := json.Marshal(map[string]string{"query": `query { adminUserNotificationSettings(user_id:42){ email_enabled webpush_enabled } adminUserNotificationTypePrefs(user_id:42){ TASK TASK_MORNING TASK_EVENING DAYSHIFT } }`})
		req := httptest.NewRequest("POST", "/graphql/", strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var result struct {
			Data struct {
				Channels map[string]bool `json:"adminUserNotificationSettings"`
				Types    map[string]bool `json:"adminUserNotificationTypePrefs"`
			}
			Errors []any `json:"errors"`
		}
		if err := json.NewDecoder(res.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 200 || len(result.Errors) > 0 || len(result.Data.Channels) != 2 || len(result.Data.Types) != 4 || result.Data.Channels["email_enabled"] != email || result.Data.Channels["webpush_enabled"] != push || result.Data.Types["TASK_MORNING"] != morning || !result.Data.Types["TASK"] || !result.Data.Types["TASK_EVENING"] || !result.Data.Types["DAYSHIFT"] {
			t.Fatalf("unexpected settings: %+v", result)
		}
	}
	assertSettings(true, true, true)
	assertAdminGraphQLResult(t, app, `mutation { adminUserSetNotificationSettings(user_id:42, email_enabled:false) }`, 200, "")
	assertAdminGraphQLResult(t, app, `mutation { adminUserSetNotificationTypePref(user_id:42, notification_type:"TASK_MORNING", enabled:false) }`, 200, "")
	assertSettings(false, true, false)
	var devices []domain.NotificationDevice
	if err := db.Where("user_id = 42 AND platform = 'WEBPUSH'").Order("id").Find(&devices).Error; err != nil || len(devices) != 2 || !devices[0].IsEnabled || devices[1].IsEnabled {
		t.Fatalf("email-only update changed push devices: %+v, %v", devices, err)
	}
	assertAdminGraphQLResult(t, app, `mutation { adminUserSetNotificationSettings(user_id:42, webpush_enabled:false) }`, 200, "")
	assertSettings(false, false, false)
	assertAdminGraphQLResult(t, app, `mutation { adminUserSetNotificationSettings(user_id:42, email_enabled:true, webpush_enabled:true) }`, 200, "")
	assertSettings(true, true, false)
	assertAdminGraphQLResult(t, app, `mutation { adminUserCreateDevice(user_id:42, platform:"IOS", enabled:false){ id } }`, 200, "")
	var device domain.NotificationDevice
	if err := db.Where("user_id = 42 AND platform = 'IOS'").First(&device).Error; err != nil || device.IsEnabled {
		t.Fatalf("disabled device: %+v, %v", device, err)
	}
}
