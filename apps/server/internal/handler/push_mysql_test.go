package handler

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func TestWebPushLegacyRepairAndDeliveryMySQL(t *testing.T) {
	dsn := os.Getenv("TEST_WEB_PUSH_MYSQL_DSN")
	if dsn == "" {
		t.Skip("set TEST_WEB_PUSH_MYSQL_DSN to a disposable taskly_webpush_test database")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	var database string
	if err := db.Raw("SELECT DATABASE()").Scan(&database).Error; err != nil || database != "taskly_webpush_test" {
		t.Fatal("requires disposable taskly_webpush_test database")
	}
	if err := db.AutoMigrate(&domain.NotificationDevice{}, &domain.WebPushSubscription{}, &domain.WebPushVAPID{}); err != nil {
		t.Fatal(err)
	}
	for _, model := range []any{&domain.NotificationDevice{}, &domain.WebPushSubscription{}, &domain.WebPushVAPID{}} {
		if err := db.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(model).Error; err != nil {
			t.Fatal(err)
		}
	}

	requests := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		auth := r.Header.Get("Authorization")
		token := strings.Split(strings.TrimPrefix(auth, "vapid t="), ".")
		if len(token) != 3 {
			t.Error("missing VAPID JWT")
		} else {
			claims, _ := base64.RawURLEncoding.DecodeString(token[1])
			if !strings.Contains(string(claims), "mailto:push@example.test") {
				t.Errorf("unexpected VAPID subject: %s", claims)
			}
		}
		switch r.URL.Path {
		case "/gone":
			w.WriteHeader(http.StatusGone)
		case "/retry":
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			w.WriteHeader(http.StatusCreated)
		}
	}))
	defer provider.Close()
	t.Setenv("VAPID_SUBJECT", "mailto:push@example.test")
	receiver, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	p256dh := base64.RawURLEncoding.EncodeToString(receiver.PublicKey().Bytes())
	auth := base64.RawURLEncoding.EncodeToString(make([]byte, 16))
	for _, tc := range []struct {
		uid  uint
		path string
	}{
		{1, "/ok"}, {1, "/gone"}, {1, "/retry"}, {1, "/explicitly-disabled"}, {2, "/legacy-off"}, {3, "/orphan"},
	} {
		sub := domain.WebPushSubscription{UserID: tc.uid, Endpoint: provider.URL + tc.path, P256dh: p256dh, Auth: auth}
		if err := db.Create(&sub).Error; err != nil {
			t.Fatal(err)
		}
	}
	// An old account-level enabled row, a disabled setting, and an explicit
	// disabled device. The latter must take precedence over the old setting.
	for _, query := range []string{
		"INSERT INTO notification_devices(user_id, platform, is_enabled) VALUES (1,'WEBPUSH',1),(2,'WEBPUSH',0)",
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Exec("INSERT INTO notification_devices(user_id,platform,payload,is_enabled) VALUES (1,'WEBPUSH',JSON_QUOTE(?),0)", provider.URL+"/explicitly-disabled").Error; err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := ReconcileLegacyWebPushDevices(db); err != nil {
			t.Fatal(err)
		}
	}
	for uid, want := range map[uint]int64{1: 3, 2: 0, 3: 0} {
		var got int64
		if err := enabledPushSubscriptions(db, uid).Count(&got).Error; err != nil || got != want {
			t.Fatalf("user %d: enabled subscriptions=%d, want %d, error=%v", uid, got, want, err)
		}
	}
	var deviceCount int64
	if err := db.Model(&domain.NotificationDevice{}).Count(&deviceCount).Error; err != nil || deviceCount != 5 {
		t.Fatalf("idempotent repair: device count=%d, error=%v", deviceCount, err)
	}

	h := NewHandler(db, nil, nil)
	payload := map[string]any{"title": "test"}
	for _, tc := range []struct {
		path      string
		want      int
		wantError bool
	}{
		{"/ok", 1, false}, {"/gone", 0, false}, {"/retry", 0, true}, {"/explicitly-disabled", 0, false},
	} {
		got, err := h.sendPushToUser(1, provider.URL+tc.path, payload)
		if got != tc.want || (err != nil) != tc.wantError {
			t.Fatalf("path=%s, sent=%d, error=%v", tc.path, got, err)
		}
	}
	if requests != 3 {
		t.Fatalf("provider requests=%d, want 3", requests)
	}
	var count int64
	if err := db.Model(&domain.WebPushSubscription{}).Where("endpoint = ?", provider.URL+"/gone").Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("expired subscription still registered: %d, %v", count, err)
	}
	if err := enabledPushSubscriptions(db, 1).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("expired device remains enabled: %d, %v", count, err)
	}
}
