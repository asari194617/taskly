package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	ical "github.com/emersion/go-ical"
)

const (
	indexKey      = "day_shift_current_index"
	cycleKey      = "day_shift_current_cycle"
	skipIndexKey  = "day_shift_index_increment_skip"
	skipNotifyKey = "skip_day_shift_notifications"
	indexDateKey  = "day_shift_last_increment_date"
	skipDateKey   = "day_shift_last_notification_skip_date"
)

func incrementDayShift(ctx context.Context, db *sql.DB, today time.Time) error {
	date := today.Format(time.DateOnly)
	holiday, err := isHoliday(ctx, today)
	if err != nil {
		postDiscord(ctx, "Holiday ICS fetch failed", err.Error(), nil)
	}
	reason := ""
	if holiday {
		reason = "Holiday/Weekend"
	} else {
		events, err := schoolEvents(ctx, today)
		if err != nil {
			postDiscord(ctx, "School calendar fetch failed", err.Error(), nil)
		}
		for _, event := range events {
			description, _ := event.Props.Text(ical.PropDescription)
			if strings.Contains(description, "DAY_SHIFT_OFF") {
				reason = "DAY_SHIFT_OFF (School Calendar)"
				break
			}
		}
	}

	var title string
	var fields []discordField
	err = inTransaction(ctx, db, func(tx *sql.Tx) error {
		// Lock a persistent row even on the first run. Record the date in the
		// same transaction as the index and flags so a retry cannot advance twice.
		last, err := lockConfig(ctx, tx, indexDateKey)
		if err != nil || last >= date {
			return err
		}
		index, err := lockConfig(ctx, tx, indexKey)
		if err != nil {
			return err
		}
		before := number(index)
		after := before
		fields = []discordField{{"Date", date}, {"Before", strconv.Itoa(before)}}
		title = "Day Shift Index Skipped"
		if reason == "" {
			flag, err := lockConfig(ctx, tx, skipIndexKey)
			if err != nil {
				return err
			}
			switch strings.ToLower(strings.TrimSpace(flag)) {
			case "", "0", "false", "no":
			default:
				reason = "day_shift_index_increment_skip flag"
				if err := writeConfig(ctx, tx, skipIndexKey, ""); err != nil {
					return err
				}
			}
		}

		if reason == "" {
			cycle, err := activeCycle(ctx, tx, date, 0)
			if err != nil {
				return err
			}
			configured, err := lockConfig(ctx, tx, cycleKey)
			if err != nil {
				return err
			}
			switch {
			case cycle == 0:
				if _, err := tx.ExecContext(ctx, "DELETE FROM configs WHERE `key` = ?", cycleKey); err != nil {
					return err
				}
				reason = "No active cycle"
			case cycle != number(configured):
				after, title = 0, "Day Shift Cycle Changed"
				if err := writeConfig(ctx, tx, cycleKey, strconv.Itoa(cycle)); err != nil {
					return err
				}
				fields = append(fields, discordField{"Old Cycle ID", configured}, discordField{"New Cycle ID", strconv.Itoa(cycle)})
			default:
				after, title = before+1, "Day Shift Index Incremented"
				members, err := cycleMembers(ctx, tx, cycle, after)
				if err != nil {
					return err
				}
				fields = append(fields, discordField{"Cycle ID", strconv.Itoa(cycle)}, discordField{"Next Members", strings.Join(memberNames(members), ", ")})
			}
		}
		if reason != "" {
			fields = append(fields, discordField{"Reason", reason})
			if err := writeConfig(ctx, tx, skipNotifyKey, "1"); err != nil {
				return err
			}
		} else if err := writeConfig(ctx, tx, indexKey, strconv.Itoa(after)); err != nil {
			return err
		}
		fields = append(fields, discordField{"After", strconv.Itoa(after)})
		return writeConfig(ctx, tx, indexDateKey, date)
	})
	if err == nil && title != "" {
		postDiscord(ctx, title, "", fields)
	}
	return err
}

type dayShiftMember struct {
	id                 int64
	email, name, lang  string
	blocked, enabled   bool
	emailOK, webPushOK bool
}

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func activeCycle(ctx context.Context, db queryer, date string, preferred int) (int, error) {
	var id int
	err := db.QueryRowContext(ctx, `SELECT id FROM day_shift_cycles WHERE begin_date <= ? AND finish_date >= ?
		ORDER BY (id = ?) DESC, finish_date DESC, id DESC LIMIT 1`, date, date, preferred).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return id, err
}

func cycleMembers(ctx context.Context, db queryer, cycle, index int) ([]dayShiftMember, error) {
	groupRows, err := db.QueryContext(ctx, `SELECT id FROM day_shift_cycle_groups
		WHERE cycle_id = ? ORDER BY position, id`, cycle)
	if err != nil {
		return nil, err
	}
	defer groupRows.Close()
	var groups []int64
	for groupRows.Next() {
		var id int64
		if err := groupRows.Scan(&id); err != nil {
			return nil, err
		}
		groups = append(groups, id)
	}
	if err := groupRows.Err(); err != nil || len(groups) == 0 {
		return nil, err
	}
	if err := groupRows.Close(); err != nil {
		return nil, err
	}

	rows, err := db.QueryContext(ctx, `SELECT u.id, COALESCE(u.email, ''), COALESCE(u.display_name, ''),
		COALESCE(u.notification_lang, ''),
		EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = u.id AND (b.expires_at IS NULL OR b.expires_at > NOW())),
		COALESCE((SELECT p.is_enabled FROM notification_type_prefs p
			WHERE p.user_id = u.id AND p.notification_type = 'DAYSHIFT' ORDER BY p.id DESC LIMIT 1), 1),
		COALESCE((SELECT MAX(d.is_enabled) FROM notification_devices d WHERE d.user_id = u.id AND d.platform = 'EMAIL'), 1),
		EXISTS (SELECT 1 FROM web_push_subscriptions w
			JOIN notification_devices d ON d.user_id = w.user_id AND d.platform = 'WEBPUSH' AND d.is_enabled = 1
				AND JSON_UNQUOTE(d.payload) = w.endpoint WHERE w.user_id = u.id)
		FROM day_shift_cycle_group_members m JOIN users u ON u.id = m.user_id
		WHERE m.group_id = ? AND u.is_deleted = 0 ORDER BY m.position, m.id`, groups[max(index, 0)%len(groups)])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var members []dayShiftMember
	seen := map[int64]bool{}
	for rows.Next() {
		var m dayShiftMember
		if err := rows.Scan(&m.id, &m.email, &m.name, &m.lang, &m.blocked, &m.enabled, &m.emailOK, &m.webPushOK); err != nil {
			return nil, err
		}
		if seen[m.id] {
			continue
		}
		seen[m.id] = true
		m.email = strings.TrimSpace(m.email)
		m.name = strings.TrimSpace(m.name)
		if m.name == "" {
			m.name = m.email
		}
		members = append(members, m)
	}
	return members, rows.Err()
}

func memberNames(members []dayShiftMember) []string {
	var names []string
	for _, member := range members {
		if member.name != "" {
			names = append(names, member.name)
		}
	}
	return names
}

func number(s string) int {
	n, _ := strconv.Atoi(strings.TrimSpace(s))
	return max(n, 0)
}

func lockConfig(ctx context.Context, tx *sql.Tx, key string) (string, error) {
	if _, err := tx.ExecContext(ctx, "INSERT INTO configs (`key`, value) VALUES (?, '') ON DUPLICATE KEY UPDATE value = value", key); err != nil {
		return "", err
	}
	var value string
	err := tx.QueryRowContext(ctx, "SELECT COALESCE(value, '') FROM configs WHERE `key` = ? FOR UPDATE", key).Scan(&value)
	return value, err
}

func readConfig(ctx context.Context, db queryer, key string) (string, error) {
	var value string
	err := db.QueryRowContext(ctx, "SELECT COALESCE(value, '') FROM configs WHERE `key` = ?", key).Scan(&value)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return value, err
}

func writeConfig(ctx context.Context, tx *sql.Tx, key, value string) error {
	_, err := tx.ExecContext(ctx, "INSERT INTO configs (`key`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = ?", key, value, value)
	return err
}

func skipDayShiftNotification(ctx context.Context, db *sql.DB, date string) (bool, error) {
	var skip bool
	err := inTransaction(ctx, db, func(tx *sql.Tx) error {
		last, err := lockConfig(ctx, tx, skipDateKey)
		if err != nil {
			return err
		}
		if last >= date {
			skip = true
			return nil
		}
		flag, err := lockConfig(ctx, tx, skipNotifyKey)
		if err != nil {
			return err
		}
		skip = strings.TrimSpace(flag) == "1"
		if !skip {
			return nil
		}
		if _, err := tx.ExecContext(ctx, "DELETE FROM configs WHERE `key` = ?", skipNotifyKey); err != nil {
			return err
		}
		return writeConfig(ctx, tx, skipDateKey, date)
	})
	return skip, err
}

func notifyDayShift(ctx context.Context, db *sql.DB, today time.Time) error {
	date := today.Format(time.DateOnly)
	skip, err := skipDayShiftNotification(ctx, db, date)
	if err != nil {
		return err
	}
	fields := []discordField{{"Date", date}}
	if skip {
		postDiscord(ctx, "Day Shift Notification Skipped", "Skip flag enabled", fields)
		return nil
	}
	index, err := readConfig(ctx, db, indexKey)
	if err != nil {
		return err
	}
	configured, err := readConfig(ctx, db, cycleKey)
	if err != nil {
		return err
	}
	cycle, err := activeCycle(ctx, db, date, number(configured))
	if err != nil {
		return err
	}
	if cycle == 0 {
		postDiscord(ctx, "Day Shift Notification Skipped", "No active cycle", fields)
		return nil
	}
	fields = append(fields, discordField{"Cycle ID", strconv.Itoa(cycle)})
	members, err := cycleMembers(ctx, db, cycle, number(index))
	if err != nil {
		return err
	}
	var enabled, blocked []dayShiftMember
	email := map[string][]dayShiftMember{}
	pushCount := 0
	for _, m := range members {
		if m.blocked {
			blocked = append(blocked, m)
			continue
		}
		if !m.enabled {
			continue
		}
		enabled = append(enabled, m)
		if m.emailOK && m.email != "" {
			locale := "ja"
			if m.lang == "en" {
				locale = "en"
			}
			email[locale] = append(email[locale], m)
		}
		if m.webPushOK {
			if err := enqueueDayShiftPush(ctx, db, date, m.id); err != nil {
				return err
			}
			pushCount++
		}
	}
	emailCount := len(email["ja"]) + len(email["en"])
	if emailCount+pushCount == 0 {
		postDiscord(ctx, "Day Shift Notification Skipped", "No eligible users", fields)
		return nil
	}
	enabledNames := memberNames(enabled)
	var failures error
	if emailCount > 0 {
		events, err := schoolEvents(ctx, today)
		if err != nil {
			fmt.Fprintln(os.Stderr, "School calendar:", err)
		}
		var summaries []string
		seen := map[string]bool{}
		for _, event := range events {
			summary, _ := event.Props.Text(ical.PropSummary)
			summary = strings.TrimSpace(summary)
			if summary != "" && !seen[summary] {
				summaries = append(summaries, summary)
				seen[summary] = true
			}
		}
		failures = deliverDayShiftEmail(ctx, db, date, email, enabledNames, summaries)
	}
	blockedNames := memberNames(blocked)
	fields = append(fields, discordField{"Users", strings.Join(append(enabledNames, blockedNames...), ", ")},
		discordField{"Email", strconv.Itoa(emailCount)}, discordField{"Web Push", strconv.Itoa(pushCount)})
	if len(blockedNames) > 0 {
		fields = append(fields, discordField{"Blocked", strings.Join(blockedNames, ", ")})
	}
	postDiscord(ctx, "Day Shift Delivery Attempted", "", fields)
	return failures
}

func enqueueDayShiftPush(ctx context.Context, db *sql.DB, date string, user int64) error {
	key := fmt.Sprintf("dayshift:%s:webpush:%d", date, user)
	_, err := db.ExecContext(ctx, `INSERT INTO notifications_queue
		(kind, when_label, subject, title, body, user_id, channel, event_key)
		VALUES ('dayshift', '今日', '日直', '日直の担当日です',
		'本日は日直の担当日です。よろしくお願いします。', ?, 'webpush', ?)
		ON DUPLICATE KEY UPDATE id=id`, user, key)
	return err
}
