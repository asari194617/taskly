package common

import (
	"database/sql"
	"fmt"
	"strings"
)

type UserTask struct {
	UserID uint
	TaskID uint
}

// LoadExcludedElectiveTasks identifies unselected electives for users with
// a nonempty plan for the course's academic year.
func LoadExcludedElectiveTasks(db *sql.DB, taskIDs, userIDs []uint) (map[UserTask]bool, error) {
	excluded := make(map[UserTask]bool)
	if len(userIDs) == 0 || len(taskIDs) == 0 {
		return excluded, nil
	}
	args := make([]any, 0, len(userIDs)+len(taskIDs))
	for _, id := range taskIDs {
		args = append(args, id)
	}
	for _, id := range userIDs {
		args = append(args, id)
	}
	query := fmt.Sprintf(`
		SELECT p.user_id, t.id
		FROM tasks t
		JOIN subjects s ON t.subject_id = s.id
		JOIN fifth_year_elective_plans p ON p.academic_year = s.academic_year
		WHERE t.id IN (%s) AND p.user_id IN (%s)
		  AND s.academic_year >= 2027 AND s.is_elective = 1
		  AND JSON_SEARCH(p.selection, 'one', '_%%', NULL, '$.electives[*]', '$.preferences.*[*]') IS NOT NULL
		  AND JSON_SEARCH(p.selection, 'one', s.course_code, NULL, '$.electives[*]', '$.preferences.*[*]') IS NULL`,
		strings.TrimSuffix(strings.Repeat("?,", len(taskIDs)), ","),
		strings.TrimSuffix(strings.Repeat("?,", len(userIDs)), ","),
	)
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var pair UserTask
		if err := rows.Scan(&pair.UserID, &pair.TaskID); err != nil {
			return nil, err
		}
		excluded[pair] = true
	}
	return excluded, rows.Err()
}
