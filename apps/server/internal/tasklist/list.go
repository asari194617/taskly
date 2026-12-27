package tasklist

import (
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	"gorm.io/gorm"
)

const MaxLimit = 200

type Options struct {
	EnrolledElectivesOnly bool
	Limit                 int
	Overdue               bool
	UpcomingOnly          bool
	Search                string
	SubjectID             uint
	CursorDeadline        string
	CursorID              string
	MCP                   bool
	MCPIncludeShared      bool
	Offset                int
}

type Cursor struct {
	CursorDeadline string `json:"cursor_deadline"`
	CursorID       string `json:"cursor_id"`
}

// List applies the same visibility, ordering and cursor rules for REST and GraphQL.
func List(db *gorm.DB, userID uint, options Options) ([]domain.Task, *Cursor, error) {
	limit := options.Limit
	maxLimit := MaxLimit
	if options.MCP {
		maxLimit = 500
	}
	if limit <= 0 || limit > maxLimit {
		limit = 20
	}
	var cursorDeadline *time.Time
	if options.CursorDeadline != "" {
		parsed, err := time.Parse("2006-01-02", options.CursorDeadline)
		if err != nil {
			// Accept cursors emitted by older GraphQL deployments during rollout.
			parsed, err = time.Parse(time.RFC3339, options.CursorDeadline)
			if err != nil {
				return nil, nil, fmt.Errorf("invalid cursor_deadline")
			}
		}
		day := utils.DateOnly(parsed)
		cursorDeadline = &day
	}
	var cursorID uint64
	if options.CursorID != "" {
		parsed, err := strconv.ParseUint(options.CursorID, 10, 64)
		if err != nil || parsed == 0 {
			return nil, nil, fmt.Errorf("invalid cursor_id")
		}
		cursorID = parsed
	}
	if cursorDeadline != nil && cursorID == 0 {
		return nil, nil, fmt.Errorf("cursor_id required")
	}

	query := db.Model(&domain.Task{})
	if options.SubjectID != 0 {
		query = query.Where("subject_id = ?", options.SubjectID)
	}
	if options.EnrolledElectivesOnly {
		query = query.Where(`
			NOT EXISTS (
				SELECT 1 FROM subjects s
				JOIN fifth_year_elective_plans p ON p.academic_year = s.academic_year AND p.user_id = ?
				WHERE s.id = tasks.subject_id AND s.academic_year >= 2027 AND s.is_elective = 1
				  AND JSON_SEARCH(p.selection, 'one', '_%', NULL, '$.electives[*]', '$.preferences.*[*]') IS NOT NULL
				  AND JSON_SEARCH(p.selection, 'one', s.course_code, NULL, '$.electives[*]', '$.preferences.*[*]') IS NULL
			)`, userID)
	}
	if options.MCP && !options.MCPIncludeShared {
		query = query.Where("added_user_id = ?", userID)
	}
	isAdmin, err := utils.UserHasRole(userID, "admin", db)
	if err != nil {
		return nil, nil, err
	}
	isManager, err := utils.UserHasRole(userID, "manager", db)
	if err != nil {
		return nil, nil, err
	}
	if options.MCP || (!isAdmin && !isManager) {
		query = query.Where("is_hidden = 0")
	}
	search := strings.TrimSpace(options.Search)
	today := utils.DateOnly(time.Now()).Format("2006-01-02")
	if options.MCP {
		// MCP includes tasks regardless of deadline, with ID-descending offset pagination.
	} else if options.Overdue {
		query = query.Where("effective_deadline < ?", today)
	} else if options.UpcomingOnly || (search == "" && options.SubjectID == 0) {
		query = query.Where("effective_deadline >= ?", today)
	}
	if search != "" {
		like := "%" + search + "%"
		query = query.Where("(title LIKE ? OR description LIKE ?)", like, like)
	}
	if options.MCP {
		if options.Offset > 0 {
			query = query.Offset(options.Offset)
		}
	} else if cursorDeadline != nil {
		cursorDate := cursorDeadline.Format("2006-01-02")
		if options.Overdue {
			query = query.Where("(effective_deadline < ?) OR (effective_deadline = ? AND id < ?)", cursorDate, cursorDate, cursorID)
		} else {
			query = query.Where("(effective_deadline > ?) OR (effective_deadline = ? AND id > ?)", cursorDate, cursorDate, cursorID)
		}
	} else if cursorID != 0 {
		if options.Overdue {
			query = query.Where("id < ?", cursorID)
		} else {
			query = query.Where("id > ?", cursorID)
		}
	}
	if options.MCP {
		query = query.Order("id DESC")
	} else if options.Overdue {
		query = query.Order("effective_deadline DESC").Order("id DESC")
	} else {
		query = query.Order("effective_deadline ASC").Order("id ASC")
	}
	var items []domain.Task
	if err := query.Limit(limit + 1).Find(&items).Error; err != nil {
		return nil, nil, err
	}
	if options.MCP {
		if len(items) > limit {
			items = items[:limit]
		}
		return items, nil, nil
	}
	if len(items) <= limit {
		return items, nil, nil
	}
	items = items[:limit]
	last := items[len(items)-1]
	return items, &Cursor{CursorDeadline: last.Deadline.Format("2006-01-02"), CursorID: strconv.FormatUint(uint64(last.ID), 10)}, nil
}
