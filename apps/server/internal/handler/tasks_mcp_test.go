package handler

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/legal"
	"github.com/asari194617/taskly/apps/server/internal/middleware"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	"github.com/gofiber/fiber/v2"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestMCPTaskRoutesIncludeDetailsAndPersonalCompletion(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:mcp-tasks?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&domain.User{}, &domain.MCP{}, &domain.Block{}, &domain.RoleUser{}, &domain.Permission{}, &domain.Subject{}, &legal.Consent{}); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{`CREATE TABLE tasks (
		id integer primary key, added_user_id integer, title text, subject_id integer,
		description text, type text, is_require_hand_in boolean, is_self_check_required boolean, is_completion_disabled boolean default 0,
		is_hidden boolean, image_key text, deadline date, effective_deadline date, deadline_since text,
		deadline_until text, created_at datetime, updated_at datetime
	)`, `CREATE TABLE tasks_users_completions (user_id integer, task_id integer, completed_at datetime)`,
		`CREATE TABLE task_images (task_id integer, image_key text, position integer)`} {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	user := domain.User{Email: "mcp-owner@example.test"}
	if err := db.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&legal.Consent{UserID: user.ID, TermsVersion: legal.Version, PrivacyVersion: legal.Version, SecurityVersion: legal.Version, DisplayLanguage: "ja"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&domain.MCP{UserID: user.ID, HashedToken: utils.Sha256Hex([]byte("owner-token"))}).Error; err != nil {
		t.Fatal(err)
	}
	other := domain.User{Email: "mcp-other@example.test"}
	if err := db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&legal.Consent{UserID: other.ID, TermsVersion: legal.Version, PrivacyVersion: legal.Version, SecurityVersion: legal.Version, DisplayLanguage: "ja"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&domain.MCP{UserID: other.ID, HashedToken: utils.Sha256Hex([]byte("other-token"))}).Error; err != nil {
		t.Fatal(err)
	}
	english := "Mathematics"
	past := time.Now().AddDate(0, 0, -1)
	if err := db.Create(&domain.Subject{ID: 1, NameJa: "数学", NameEn: &english, ExpiresAt: &past}).Error; err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().AddDate(0, 0, 1).Format("2006-01-02")
	for _, row := range []struct {
		id     int
		owner  uint
		hidden bool
	}{{1, user.ID, false}, {2, user.ID, true}, {3, other.ID, false}, {4, other.ID, false}, {5, other.ID, false}} {
		if err := db.Exec(`INSERT INTO tasks (id, added_user_id, title, subject_id, is_hidden, deadline, effective_deadline, deadline_since, deadline_until)
			VALUES (?, ?, 'task', 1, ?, ?, ?, 'NONE', 'NONE')`, row.id, row.owner, row.hidden, deadline, deadline).Error; err != nil {
			t.Fatal(err)
		}
	}
	const image1 = "task-images/2/00000000-0000-4000-8000-000000000001"
	const image2 = "task-images/2/00000000-0000-4000-8000-000000000002"
	const legacyImage = "task-images/1/00000000-0000-4000-8000-000000000003"
	if err := db.Exec("UPDATE tasks SET image_key = ? WHERE id = 1", legacyImage).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE tasks SET is_completion_disabled = 1 WHERE id = 5").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("INSERT INTO task_images(task_id, image_key, position) VALUES (3, ?, 1), (3, ?, 0)", image2, image1).Error; err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ userID, taskID uint }{{user.ID, 3}, {other.ID, 4}, {user.ID, 5}, {user.ID, 2}} {
		if err := db.Exec("INSERT INTO tasks_users_completions(user_id, task_id, completed_at) VALUES (?, ?, '2026-12-01 12:00:00')", row.userID, row.taskID).Error; err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("R2_ENDPOINT", "https://example.test")
	t.Setenv("R2_BUCKET", "test-bucket")
	t.Setenv("R2_ACCESS_KEY_ID", "test-access-key")
	t.Setenv("R2_SECRET_ACCESS_KEY", "test-secret-key")
	t.Setenv("TASK_IMAGE_CDN_URL", "https://images.example.test")
	t.Setenv("TASK_IMAGE_CDN_SECRET", strings.Repeat("x", 32))
	mw := middleware.NewMiddleware(db, nil, nil)
	app := fiber.New()
	app.Use(mw.ApiKeyRouteScope)
	NewHandler(db, nil, nil).RegisterTasksRoutes(app.Group("/tasks", mw.AuthRequired))
	list := func(path, token string, status int) []mcpTaskDetail {
		t.Helper()
		get := httptest.NewRequest("GET", path, nil)
		get.Header.Set("X-MCP-Token", token)
		res, err := app.Test(get)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != status {
			t.Fatalf("list status = %d, want %d", res.StatusCode, status)
		}
		var result struct{ Items []mcpTaskDetail }
		if err := json.NewDecoder(res.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result.Items
	}
	own := list("/tasks?limit=10", "owner-token", 200)
	if len(own) != 1 || own[0].ID != 1 || own[0].IsCompleted || len(own[0].ImageKeys) != 1 || own[0].ImageKeys[0] != legacyImage {
		t.Fatalf("owner list = %+v", own)
	}
	all := list("/tasks?scope=all&limit=10&user_id=2", "owner-token", 200)
	if len(all) != 4 || all[0].ID != 5 || all[1].ID != 4 || all[2].ID != 3 || all[3].ID != 1 {
		t.Fatalf("shared list = %+v", all)
	}
	if !all[0].IsCompletionDisabled || all[0].IsCompleted || all[0].CompletedAt != nil || all[1].IsCompleted || all[1].CompletedAt != nil {
		t.Fatalf("unexpected completion for disabled or other-user task: %+v", all[:2])
	}
	completed := all[2]
	if !completed.IsCompleted || completed.CompletedAt == nil || completed.SubjectNameJa == nil || *completed.SubjectNameJa != "数学" || completed.SubjectNameEn == nil || *completed.SubjectNameEn != english {
		t.Fatalf("missing personal completion or expired subject names: %+v", completed)
	}
	if len(completed.ImageKeys) != 2 || completed.ImageKeys[0] != image1 || completed.ImageKeys[1] != image2 || len(completed.ImageURLs) != 2 || completed.ImageURL == nil || *completed.ImageURL != completed.ImageURLs[0] || !strings.HasPrefix(completed.ImageURLs[0], "https://images.example.test/"+image1+"?") {
		t.Fatalf("missing or unordered images: %+v", completed)
	}
	page := list("/tasks?scope=all&limit=1&offset=1", "other-token", 200)
	if len(page) != 1 || page[0].ID != 4 || !page[0].IsCompleted || page[0].CompletedAt == nil {
		t.Fatalf("other user's own completion: %+v", page)
	}
	list("/tasks?scope=invalid", "owner-token", 400)
	patch := httptest.NewRequest("PATCH", "/tasks/3", strings.NewReader(`{"title":"changed"}`))
	patch.Header.Set("X-MCP-Token", "owner-token")
	patch.Header.Set("Content-Type", "application/json")
	res, err := app.Test(patch)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 403 {
		t.Fatalf("cross-owner patch status = %d", res.StatusCode)
	}
	res.Body.Close()
}
