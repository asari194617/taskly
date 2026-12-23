package server

import (
	"crypto/sha256"
	"fmt"
	"maps"
	"os"
	"testing"

	"github.com/go-sql-driver/mysql"
	"github.com/prometheus/client_golang/prometheus"
	gormMySQL "gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// Exercise MySQL's SHA2, SUBSTR, and CASE against the production table definitions.
func TestMySQLOperationsMetrics(t *testing.T) {
	if os.Getenv("TEST_SCHEMA_DB") != "1" {
		t.Skip("requires a disposable MySQL database")
	}
	config := mysql.NewConfig()
	config.User = os.Getenv("MYSQL_USER")
	config.Passwd = os.Getenv("MYSQL_PASSWORD")
	config.Net = "tcp"
	config.Addr = os.Getenv("DB_HOST") + ":" + os.Getenv("DB_PORT")
	config.DBName = os.Getenv("MYSQL_DATABASE")
	db, err := gorm.Open(gormMySQL.Open(config.FormatDSN()), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	tx := db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer tx.Rollback()

	const (
		failedAt = "2026-12-23 17:02:56"
		oldAt    = "2026-12-23 16:00:00"
		newAt    = "2026-12-23 18:00:00"
		userID   = 123
	)
	for _, tc := range []struct {
		name, channel, status, message, subscriptionCreatedAt string
	}{
		{"sent", "email", "sent", "", ""},
		{"sending", "email", "sending", "", ""},
		{"expired-410", "webpush", "error", "webpush HTTP 410", ""},
		{"expired-404", "webpush", "error", "webpush HTTP 404", ""},
		{"subscribed-again", "webpush", "error", "webpush HTTP 410", newAt},
		{"retirement-failed", "webpush", "error", "webpush HTTP 410", oldAt},
		{"server-error", "webpush", "error", "webpush HTTP 503", ""},
		{"email-error", "email", "error", "SMTP delivery failed", ""},
		{"email-http-message", "email", "error", "webpush HTTP 410", ""},
	} {
		endpoint := "https://push.example.test/" + tc.name
		key := fmt.Sprintf("%s:sub:%x", tc.name, sha256.Sum256([]byte(endpoint)))
		if err := tx.Exec(`INSERT INTO notification_deliveries
			(delivery_key, channel, user_id, status, error_message, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
			key, tc.channel, userID, tc.status, tc.message, failedAt).Error; err != nil {
			t.Fatal(err)
		}
		if tc.subscriptionCreatedAt != "" {
			if err := tx.Exec(`INSERT INTO web_push_subscriptions
				(user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, 'key', 'auth', ?)`,
				userID, endpoint, tc.subscriptionCreatedAt).Error; err != nil {
				t.Fatal(err)
			}
		}
	}

	const name = "taskly_notification_deliveries"
	collector := &operationsCollector{db: tx, notifications: prometheus.NewDesc(name, "Deliveries", []string{"outcome"}, nil)}
	registry := prometheus.NewRegistry()
	if err := registry.Register(collector); err != nil {
		t.Fatal(err)
	}
	families, err := registry.Gather()
	if err != nil {
		t.Fatal(err)
	}
	if len(families) != 1 || families[0].GetName() != name {
		t.Fatalf("unexpected metric families: %v", families)
	}
	counts := map[string]float64{}
	for _, metric := range families[0].GetMetric() {
		labels := metric.GetLabel()
		if len(labels) != 1 || labels[0].GetName() != "outcome" {
			t.Fatalf("unexpected metric labels: %v", labels)
		}
		counts[labels[0].GetValue()] = metric.GetGauge().GetValue()
	}
	want := map[string]float64{"error": 4, "expired": 3, "sent": 1}
	if !maps.Equal(counts, want) {
		t.Fatalf("delivery counts = %v, want %v", counts, want)
	}
}
