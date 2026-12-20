package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/asari194617/taskly/apps/server/internal/domain"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// getOrInitVAPID preserves the key used by registered browsers. In particular,
// a transient database error must never trigger key rotation.
func (h *Handler) getOrInitVAPID() (string, string, error) {
	var rec domain.WebPushVAPID
	err := h.db.Order("id DESC").First(&rec).Error
	if err == nil {
		if rec.PublicKey == "" || rec.PrivateKey == "" {
			return "", "", errors.New("incomplete VAPID key pair")
		}
		return rec.PublicKey, rec.PrivateKey, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return "", "", err
	}

	// Preserve the keys from the legacy GORM table when first initializing.
	if h.db.Migrator().HasTable("web_push_v_api_ds") {
		err := h.db.Table("web_push_v_api_ds").Order("id DESC").First(&rec).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return "", "", err
		}
	}
	if rec.PublicKey == "" || rec.PrivateKey == "" {
		rec.PrivateKey, rec.PublicKey, err = webpush.GenerateVAPIDKeys()
		if err != nil {
			return "", "", err
		}
	}
	// Concurrent first requests must persist a single pair and all return it.
	rec.ID = 1
	rec.CreatedAt = time.Time{}
	if err := h.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&rec).Error; err != nil {
		return "", "", err
	}
	if err := h.db.Order("id DESC").First(&rec).Error; err != nil {
		return "", "", err
	}
	return rec.PublicKey, rec.PrivateKey, nil
}

func enabledPushSubscriptions(db *gorm.DB, uid uint) *gorm.DB {
	return db.Model(&domain.WebPushSubscription{}).
		Where("web_push_subscriptions.user_id = ?", uid).
		Where(`EXISTS (SELECT 1 FROM notification_devices d
			WHERE d.user_id = web_push_subscriptions.user_id AND d.platform = 'WEBPUSH'
			AND d.is_enabled = 1 AND JSON_UNQUOTE(d.payload) = web_push_subscriptions.endpoint)`)
}

func removePushSubscription(db *gorm.DB, uid uint, endpoint string) error {
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("user_id = ? AND endpoint = ?", uid, endpoint).Delete(&domain.WebPushSubscription{}).Error; err != nil {
			return err
		}
		return tx.Model(&domain.NotificationDevice{}).Where("user_id = ? AND platform = 'WEBPUSH' AND JSON_UNQUOTE(payload) = ?", uid, endpoint).Update("is_enabled", false).Error
	})
}

// sendPushToUser counts only notifications accepted by the push service.
func (h *Handler) sendPushToUser(uid uint, endpoint string, payload map[string]any) (int, error) {
	var subs []domain.WebPushSubscription
	query := enabledPushSubscriptions(h.db, uid)
	if endpoint != "" {
		query = query.Where("endpoint = ?", endpoint)
	}
	if err := query.Find(&subs).Error; err != nil {
		return 0, err
	}
	if len(subs) == 0 {
		return 0, nil
	}
	pub, priv, err := h.getOrInitVAPID()
	if err != nil {
		return 0, err
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return 0, err
	}
	subscriber := strings.TrimPrefix(strings.TrimSpace(os.Getenv("VAPID_SUBJECT")), "mailto:")
	if subscriber == "" {
		subscriber = "https://taskly.iy0306.com"
	}
	opts := &webpush.Options{
		Subscriber: subscriber, VAPIDPublicKey: pub, VAPIDPrivateKey: priv,
		TTL: 60, HTTPClient: &http.Client{Timeout: 15 * time.Second},
	}
	sent := 0
	var sendErr error
	for _, s := range subs {
		sub := &webpush.Subscription{Endpoint: s.Endpoint, Keys: webpush.Keys{P256dh: s.P256dh, Auth: s.Auth}}
		resp, err := webpush.SendNotification(body, sub, opts)
		if resp != nil {
			_ = resp.Body.Close()
			switch {
			case resp.StatusCode == http.StatusGone || resp.StatusCode == http.StatusNotFound:
				err = removePushSubscription(h.db, uid, s.Endpoint)
				if err == nil {
					continue
				}
			case resp.StatusCode < 200 || resp.StatusCode >= 300:
				err = fmt.Errorf("webpush HTTP %d", resp.StatusCode)
			}
		}
		if err != nil {
			// Transport errors can contain private subscription URLs.
			sendErr = errors.Join(sendErr, errors.New("webpush delivery failed"))
			continue
		}
		sent++
	}
	return sent, sendErr
}
