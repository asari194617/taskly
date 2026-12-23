package server

import (
	"github.com/prometheus/client_golang/prometheus"
	"gorm.io/gorm"
)

type operationsCollector struct {
	db            *gorm.DB
	notifications *prometheus.Desc
}

func registerOperationsMetrics(db *gorm.DB) {
	prometheus.MustRegister(&operationsCollector{
		db:            db,
		notifications: prometheus.NewDesc("taskly_notification_deliveries", "Notification delivery records by fixed outcome (including retired Web Push subscriptions).", []string{"outcome"}, nil),
	})
}

func (c *operationsCollector) Describe(ch chan<- *prometheus.Desc) {
	ch <- c.notifications
}

func (c *operationsCollector) Collect(ch chan<- prometheus.Metric) {
	var deliveries []struct {
		Outcome string
		Count   int64
	}
	// 404/410 responses are expected when a Web Push subscription expires. The
	// sender retains the original error for auditing, but removes the subscription
	// and disables the associated device. If removal failed, keep alerting.
	// A later subscription to the same endpoint must not reopen an old failure.
	if err := c.db.Raw(`
		SELECT CASE
			WHEN d.status = 'error' AND d.channel = 'webpush'
				AND d.error_message IN ('webpush HTTP 404', 'webpush HTTP 410')
				AND SUBSTR(d.delivery_key, -69, 5) = ':sub:'
				AND NOT EXISTS (
					SELECT 1 FROM web_push_subscriptions s
					WHERE s.user_id = d.user_id
						AND SHA2(s.endpoint, 256) = SUBSTR(d.delivery_key, -64)
						AND s.created_at <= d.updated_at
				)
			THEN 'expired'
			ELSE d.status
		END AS outcome, COUNT(*) AS count
		FROM notification_deliveries d
		WHERE d.status IN ('sent', 'error')
		GROUP BY outcome`).Scan(&deliveries).Error; err != nil {
		ch <- prometheus.NewInvalidMetric(c.notifications, err)
		return
	}
	counts := map[string]int64{"sent": 0, "error": 0, "expired": 0}
	for _, delivery := range deliveries {
		counts[delivery.Outcome] = delivery.Count
	}
	for _, outcome := range []string{"sent", "error", "expired"} {
		ch <- prometheus.MustNewConstMetric(c.notifications, prometheus.GaugeValue, float64(counts[outcome]), outcome)
	}
}
