package handler

import (
	"context"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/taskimage"
	"gorm.io/gorm"
)

type mcpTaskDetail struct {
	domain.Task
	SubjectNameJa *string    `json:"subject_name_ja"`
	SubjectNameEn *string    `json:"subject_name_en"`
	IsCompleted   bool       `json:"is_completed"`
	CompletedAt   *time.Time `json:"completed_at"`
	ImageKeys     []string   `json:"image_keys"`
	ImageURLs     []string   `json:"image_urls"`
	ImageURL      *string    `json:"image_url"`
}

// Enrich only the visible, paginated tasks, using the authenticated user's completion records.
func mcpTaskDetails(ctx context.Context, db *gorm.DB, userID uint, tasks []domain.Task) ([]mcpTaskDetail, error) {
	result := make([]mcpTaskDetail, 0, len(tasks))
	if len(tasks) == 0 {
		return result, nil
	}
	ids := make([]uint, 0, len(tasks))
	for _, task := range tasks {
		ids = append(ids, task.ID)
	}
	type metadata struct {
		TaskID        uint
		SubjectNameJa *string
		SubjectNameEn *string
		CompletedAt   *time.Time
	}
	var rows []metadata
	if err := db.Table("tasks").Select(`tasks.id AS task_id, subjects.name_ja AS subject_name_ja,
		subjects.name_en AS subject_name_en, completions.completed_at`).
		Joins("LEFT JOIN subjects ON subjects.id = tasks.subject_id").
		Joins("LEFT JOIN tasks_users_completions completions ON completions.task_id = tasks.id AND completions.user_id = ?", userID).
		Where("tasks.id IN ?", ids).Scan(&rows).Error; err != nil {
		return nil, err
	}
	byTask := make(map[uint]metadata, len(rows))
	for _, row := range rows {
		byTask[row.TaskID] = row
	}
	keysByTask, err := taskimage.KeysForTasks(db, ids)
	if err != nil {
		return nil, err
	}
	images, _ := taskimage.NewFromEnv()
	for _, task := range tasks {
		row := byTask[task.ID]
		keys := keysByTask[task.ID]
		if len(keys) == 0 && task.ImageKey != nil {
			keys = []string{*task.ImageKey}
		}
		if keys == nil {
			keys = []string{}
		}
		detail := mcpTaskDetail{
			Task: task, SubjectNameJa: row.SubjectNameJa, SubjectNameEn: row.SubjectNameEn,
			ImageKeys: keys, ImageURLs: []string{},
		}
		if !task.IsCompletionDisabled && row.CompletedAt != nil {
			detail.IsCompleted = true
			detail.CompletedAt = row.CompletedAt
		}
		if images != nil {
			for _, key := range keys {
				url, err := images.PresignView(ctx, key)
				if err != nil {
					detail.ImageURLs = []string{}
					break
				}
				detail.ImageURLs = append(detail.ImageURLs, url)
			}
			if len(detail.ImageURLs) != 0 {
				detail.ImageURL = &detail.ImageURLs[0]
			}
		}
		result = append(result, detail)
	}
	return result, nil
}
