package main

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync/atomic"
	"testing"
	"time"
)

func TestAuthErasureDoesNotFollowRedirects(t *testing.T) {
	var redirected atomic.Bool
	target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { redirected.Store(true) }))
	defer target.Close()
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodDelete || r.URL.Path != "/internal/users/7" || r.Header.Get("Authorization") != "Bearer test-token" {
			t.Error("auth erasure request did not match its contract")
		}
		http.Redirect(w, r, target.URL, http.StatusTemporaryRedirect)
	}))
	defer auth.Close()

	t.Setenv("AUTH_ACCOUNT_LIFECYCLE_EXTERNAL", "1")
	t.Setenv("AUTH_LIFECYCLE_SYNC_URL", auth.URL)
	t.Setenv("AUTH_INTERNAL_TOKEN", "test-token")
	t.Setenv("NODE_ENV", "test")
	erase, err := authEraser()
	if err != nil {
		t.Fatal(err)
	}
	if err := erase(t.Context(), 7); err == nil || redirected.Load() {
		t.Fatalf("redirect was not rejected: redirected=%t err=%v", redirected.Load(), err)
	}
}

// Run only against disposable MySQL loaded with apps/server/schema.sql.
func TestAccountErasureMySQL(t *testing.T) {
	if os.Getenv("TEST_ACCOUNT_ERASURE_DB") != "1" {
		t.Skip("requires disposable MySQL database")
	}
	db, err := openDB()
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := t.Context()
	now := time.Now().UTC()

	var ids []int64
	for i, age := range []int{31, 31, 31, 2000, 29} {
		res := mustExec(t, db, "INSERT INTO users(email, is_deleted, deleted_at) VALUES (?, 1, ?)",
			fmt.Sprintf("erasure-%d@example.test", i), now.AddDate(0, 0, -age))
		id, err := res.LastInsertId()
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	due, held, recentConsent, oldConsent, recentClosure := ids[0], ids[1], ids[2], ids[3], ids[4]
	mustExec(t, db, "INSERT INTO account_erasure_holds(user_id, reason, review_at) VALUES (?, 'test hold', ?)", held, now.AddDate(0, 0, 1))
	for _, id := range []int64{recentConsent, oldConsent} {
		mustExec(t, db, `INSERT INTO policy_consents
			(user_id, terms_version, privacy_version, security_version, display_language, accepted_at)
			VALUES (?, 'test', 'test', 'test', 'ja', ?)`, id, now.AddDate(-6, 0, 0))
	}
	subject, err := mustExec(t, db, "INSERT INTO subjects(name_ja) VALUES ('erasure test')").LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	task, err := mustExec(t, db, "INSERT INTO tasks(added_user_id, title, subject_id, deadline) VALUES (?, 'fixture', ?, ?)", due, subject, now).LastInsertId()
	if err != nil {
		t.Fatal(err)
	}
	mustExec(t, db, "INSERT INTO tasks_users_completions(user_id, task_id) VALUES (?, ?)", held, task)
	mustExec(t, db, `INSERT INTO notifications_queue(kind, when_label, subject, title, user_id, event_key)
		VALUES ('task', 'today', 'subject', 'erase', ?, ?)`, held, fmt.Sprintf("task:2026-09-22:morning:%d:webpush:%d", task, held))
	mustExec(t, db, "INSERT INTO integration_jobs(kind, payload, status) VALUES ('task_discord', ?, 'done')",
		fmt.Sprintf(`{"Task":{"AddedUserID":%d}}`, due))

	reject := func(context.Context, int64) error { return fmt.Errorf("auth fixture unavailable") }
	if _, err := eraseNextAccount(ctx, db, now.AddDate(0, 0, -30), now.AddDate(-5, 0, 0), reject, skipExternal); err == nil {
		t.Fatal("expected auth failure to stop erasure")
	}
	assertCount(t, db, 5, "SELECT COUNT(*) FROM users")
	t.Setenv("AUTH_ACCOUNT_LIFECYCLE_EXTERNAL", "0")
	if err := eraseAccounts(ctx, db, now); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{held, recentConsent, recentClosure} {
		assertCount(t, db, 1, "SELECT COUNT(*) FROM users WHERE id = ?", id)
	}
	for _, id := range []int64{due, oldConsent} {
		assertCount(t, db, 0, "SELECT COUNT(*) FROM users WHERE id = ?", id)
	}
	assertCount(t, db, 0, "SELECT COUNT(*) FROM policy_consents WHERE user_id = ?", oldConsent)
	assertCount(t, db, 0, "SELECT COUNT(*) FROM tasks WHERE id = ?", task)
	assertCount(t, db, 0, "SELECT COUNT(*) FROM tasks_users_completions WHERE task_id = ?", task)
	assertCount(t, db, 0, "SELECT COUNT(*) FROM notifications_queue WHERE user_id = ?", held)
	assertCount(t, db, 0, "SELECT COUNT(*) FROM integration_jobs WHERE kind = 'task_discord'")
	if err := eraseAccounts(ctx, db, now); err != nil {
		t.Fatal(err)
	}
	assertCount(t, db, 3, "SELECT COUNT(*) FROM users")
}

func assertCount(t *testing.T, db *sql.DB, want int, query string, args ...any) {
	t.Helper()
	var got int
	if err := db.QueryRowContext(t.Context(), query, args...).Scan(&got); err != nil || got != want {
		t.Fatalf("%s: got %d, %v; want %d", query, got, err, want)
	}
}

func mustExec(t *testing.T, db *sql.DB, query string, args ...any) sql.Result {
	t.Helper()
	result, err := db.ExecContext(t.Context(), query, args...)
	if err != nil {
		t.Fatal(err)
	}
	return result
}
