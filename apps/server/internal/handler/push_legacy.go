package handler

import "gorm.io/gorm"

// ReconcileLegacyWebPushDevices expands the old account-wide Web Push setting
// into per-subscription devices. Preserve any explicit device preference and
// never opt in subscriptions belonging to users without a legacy setting.
func ReconcileLegacyWebPushDevices(db *gorm.DB) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Exec(`
			INSERT INTO notification_devices (user_id, platform, name, payload, is_enabled)
			SELECT s.user_id, 'WEBPUSH', 'Web Push', JSON_QUOTE(s.endpoint), MAX(legacy.is_enabled)
			FROM web_push_subscriptions s
			JOIN notification_devices legacy ON legacy.user_id = s.user_id
				AND legacy.platform = 'WEBPUSH' AND legacy.payload IS NULL
			WHERE NOT EXISTS (
				SELECT 1 FROM notification_devices d WHERE d.user_id = s.user_id
					AND d.platform = 'WEBPUSH' AND JSON_UNQUOTE(d.payload) = s.endpoint
			)
			GROUP BY s.user_id, s.endpoint
		`).Error; err != nil {
			return err
		}
		return tx.Exec(`
			DELETE FROM notification_devices
			WHERE platform = 'WEBPUSH' AND payload IS NULL
				AND user_id IN (SELECT user_id FROM web_push_subscriptions)
		`).Error
	})
}
