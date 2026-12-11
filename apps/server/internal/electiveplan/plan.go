// Package electiveplan stores a student's elective choices by academic year.
package electiveplan

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"

	mysql "github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
)

const AcademicYear = 2027

var (
	ErrInvalid  = errors.New("invalid elective selection")
	ErrConflict = errors.New("elective selection has changed")
)

type selection struct {
	Preferences map[string][]string `json:"preferences"`
	Electives   []string            `json:"electives"`
}

// Course IDs come from the 2027 enrollment catalog. An empty group denotes
// a specialty elective, including other departments and internships.
var courses = map[string]struct{ group, slot string }{
	"14-0098": {"general-1", ""}, "14-0099": {"general-1", ""}, "14-0100": {"general-1", ""},
	"14-0109": {"general-2", ""}, "14-0102": {"general-2", ""}, "14-0103": {"general-2", ""}, "14-0104": {"general-2", ""},
	"14-0101": {"general-3", ""}, "14-0106": {"general-3", ""}, "14-0107": {"general-3", ""},
	"14-0121": {}, "14-0120": {}, "14-0097": {}, "14-0116": {}, "14-0111": {}, "14-0122": {}, "14-0118": {}, "14-0110": {},
	"17-0030": {}, "17-0026": {}, "17-0027": {}, "17-0028": {}, "17-0029": {},
	"14-0113": {"", "front"}, "15-0100": {"", "front"}, "16-0105": {"", "front"},
	"14-0112": {"", "back"}, "12-0114": {"", "back"}, "13-0093": {"", "back"}, "15-0102": {"", "back"},
	"16-0102": {}, "15-0094": {},
}

var groupRanks = map[string]int{"general-1": 3, "general-2": 3, "general-3": 1}

func parse(raw string) (selection, error) {
	if len(raw) > 2048 {
		return selection{}, ErrInvalid
	}
	in := json.NewDecoder(bytes.NewBufferString(raw))
	in.DisallowUnknownFields()
	var plan selection
	if err := in.Decode(&plan); err != nil || plan.Preferences == nil || plan.Electives == nil {
		return selection{}, ErrInvalid
	}
	if err := in.Decode(new(any)); err != io.EOF {
		return selection{}, ErrInvalid
	}

	for group, ids := range plan.Preferences {
		limit, ok := groupRanks[group]
		if !ok || len(ids) > limit {
			return selection{}, ErrInvalid
		}
		used := map[string]bool{}
		for _, id := range ids {
			if id == "" {
				continue
			}
			if courses[id].group != group || used[id] {
				return selection{}, ErrInvalid
			}
			used[id] = true
		}
	}
	used := map[string]bool{}
	slots := map[string]bool{}
	for _, id := range plan.Electives {
		course, ok := courses[id]
		if !ok || course.group != "" || used[id] || (course.slot != "" && slots[course.slot]) {
			return selection{}, ErrInvalid
		}
		used[id] = true
		slots[course.slot] = true
	}
	return plan, nil
}

// Record holds the account's plan and the revision used to detect concurrent writes.
type Record struct {
	UserID       uint `gorm:"primaryKey;autoIncrement:false"`
	AcademicYear int  `gorm:"primaryKey;autoIncrement:false"`
	Revision     int
	Selection    string `gorm:"type:json"`
}

func (Record) TableName() string { return "fifth_year_elective_plans" }

func Load(db *gorm.DB, userID uint) (Record, error) {
	var record Record
	err := db.Take(&record, "user_id = ? AND academic_year = ?", userID, AcademicYear).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		record.Selection = `{"preferences":{},"electives":[]}`
		return record, nil
	}
	return record, err
}

// Save uses a conditional update so concurrent changes from another device
// are never overwritten by an earlier revision.
func Save(db *gorm.DB, userID uint, revision int, raw string) (int, error) {
	if revision < 0 || revision >= 2147483647 {
		return 0, ErrInvalid
	}
	plan, err := parse(raw)
	if err != nil {
		return 0, err
	}
	canonical, err := json.Marshal(plan)
	if err != nil {
		return 0, err
	}
	next := revision + 1
	if revision == 0 {
		err = db.Create(&Record{
			UserID: userID, AcademicYear: AcademicYear, Revision: next, Selection: string(canonical),
		}).Error
		var duplicate *mysql.MySQLError
		if errors.Is(err, gorm.ErrDuplicatedKey) || (errors.As(err, &duplicate) && duplicate.Number == 1062) {
			return 0, ErrConflict
		}
		return next, err
	}
	res := db.Model(&Record{}).
		Where("user_id = ? AND academic_year = ? AND revision = ?", userID, AcademicYear, revision).
		Updates(map[string]any{"revision": next, "selection": string(canonical)})
	if res.Error != nil {
		return 0, res.Error
	}
	if res.RowsAffected == 0 {
		return 0, ErrConflict
	}
	return next, nil
}
