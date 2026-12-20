package main

import (
	"database/sql"
	"fmt"
	"strconv"
	"strings"

	dcCommon "github.com/asari194617/taskly/batches/notifications/delivery-channels/common"
)

// This file contains deterministic delivery policy and idempotency state.
// External web-push transport stays in main.go and outside unit coverage.
func notificationKey(it dcCommon.QueueItem) string {
	if it.EventKey.Valid && it.EventKey.String != "" {
		return it.EventKey.String
	}
	return fmt.Sprintf("queue:%d", it.ID)
}

func webPushEligible(db *sql.DB, it dcCommon.QueueItem) (bool, error) {
	if !it.UserID.Valid || it.UserID.Int64 <= 0 {
		return false, nil
	}
	device, prefs, eligible, err := dcCommon.LoadEligibleUserAndPrefs(db, uint(it.UserID.Int64),
		dcCommon.UserDevicePrefs{Email: true, WebPush: false},
		map[string]bool{"TASK": true, "TASK_MORNING": true, "TASK_EVENING": true, "DAYSHIFT": true})
	if err != nil || !eligible || !device.WebPush {
		return false, err
	}
	typeKey := "TASK"
	slotKey := slotType(it.Slot)
	if it.Kind == "dayshift" {
		typeKey = "DAYSHIFT"
		slotKey = "DAYSHIFT"
	}
	if !prefs[typeKey] || !prefs[slotKey] {
		return false, nil
	}
	// The queue key carries the task ID. Recheck it because the user's plan can
	// change between enqueueing and delivery, especially on a retry.
	key := strings.Split(it.EventKey.String, ":")
	if it.Kind != "task" || !it.EventKey.Valid || len(key) != 6 || key[0] != "task" || key[4] != "webpush" {
		return true, nil
	}
	taskID, err := strconv.ParseUint(key[3], 10, strconv.IntSize)
	if err != nil || taskID == 0 {
		return false, fmt.Errorf("invalid task ID in web push key %q", it.EventKey.String)
	}
	userID := uint(it.UserID.Int64)
	excluded, err := dcCommon.LoadExcludedElectiveTasks(db, []uint{uint(taskID)}, []uint{userID})
	return !excluded[dcCommon.UserTask{UserID: userID, TaskID: uint(taskID)}], err
}

func slotType(slot sql.NullString) string {
	switch slot.String {
	case "morning":
		return "TASK_MORNING"
	case "evening":
		return "TASK_EVENING"
	default:
		return "TASK"
	}
}

func claimWebPushDelivery(db *sql.DB, key string, userID int64) (bool, error) {
	result, err := db.Exec(`INSERT INTO notification_deliveries (delivery_key, channel, user_id, status, attempts)
		VALUES (?, 'webpush', ?, 'sending', 1)
		ON DUPLICATE KEY UPDATE
		attempts = IF(status='error', attempts+1, attempts),
		error_message = IF(status='error', NULL, error_message),
		status = IF(status='error', 'sending', status)`, key, userID)
	if err != nil {
		return false, err
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func finishWebPushDelivery(db *sql.DB, key string, sendErr error) error {
	status := "sent"
	var message any
	if sendErr != nil {
		status = "error"
		message = fmt.Sprintf("%.2000s", sendErr.Error())
	}
	_, err := db.Exec(`UPDATE notification_deliveries SET status=?, error_message=?, sent_at=IF(?='sent', NOW(), sent_at)
		WHERE delivery_key=? AND status='sending'`, status, message, status, key)
	return err
}

// A 404 or 410 means the push service can no longer deliver to this endpoint.
// Retire both records atomically so subsequent scheduled jobs skip it.
func removeExpiredSubscription(db *sql.DB, userID int64, endpoint string) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM web_push_subscriptions WHERE user_id=? AND endpoint=?`, userID, endpoint); err != nil {
		return err
	}
	if _, err := tx.Exec(`UPDATE notification_devices SET is_enabled=0
		WHERE user_id=? AND platform='WEBPUSH' AND JSON_UNQUOTE(payload)=?`, userID, endpoint); err != nil {
		return err
	}
	return tx.Commit()
}
