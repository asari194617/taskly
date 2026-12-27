package academics

import (
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

var (
	ErrInvalid      = errors.New("invalid academic term")
	jst             = time.FixedZone("JST", 9*60*60)
	validID         = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	validCourseCode = regexp.MustCompile(`^[0-9]{2}-[0-9]{4}$`)
	validClock      = regexp.MustCompile(`^([01][0-9]|2[0-3]):[0-5][0-9]$`)
)

type Term struct {
	ID           string           `json:"id"`
	AcademicYear int              `json:"academicYear"`
	Name         string           `json:"name"`
	StartsOn     string           `json:"startsOn"`
	EndsOn       string           `json:"endsOn"`
	Cohorts      []Cohort         `json:"cohorts"`
	Courses      []Course         `json:"courses"`
	Lessons      []Lesson         `json:"lessons"`
	Events       []SchoolEvent    `json:"events"`
	DayRules     []DayRule        `json:"dayRules"`
	Overrides    []LessonOverride `json:"overrides"`
	Sources      []Source         `json:"sources"`
	Notes        []string         `json:"notes,omitempty"`
}

type TermSummary struct {
	ID           string   `json:"id"`
	AcademicYear int      `json:"academicYear"`
	Name         string   `json:"name"`
	StartsOn     string   `json:"startsOn"`
	EndsOn       string   `json:"endsOn"`
	Cohorts      []Cohort `json:"cohorts"`
	Revision     int      `json:"revision"`
}

type Publication struct {
	Term      Term      `json:"term"`
	Revision  int       `json:"revision"`
	UpdatedAt time.Time `json:"updatedAt"`
}

func (p Publication) Summary() TermSummary {
	t := p.Term
	return TermSummary{
		ID: t.ID, AcademicYear: t.AcademicYear, Name: t.Name,
		StartsOn: t.StartsOn, EndsOn: t.EndsOn, Cohorts: t.Cohorts, Revision: p.Revision,
	}
}

type Cohort struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Course struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	CourseCode  string   `json:"courseCode,omitempty"`
	SyllabusURL string   `json:"syllabusUrl,omitempty"`
	SubjectID   uint     `json:"subjectId,omitempty"`
	Elective    bool     `json:"elective,omitempty"`
	CohortIDs   []string `json:"cohortIds,omitempty"`
	Aliases     []string `json:"aliases,omitempty"`
	Instructors []string `json:"instructors,omitempty"`
}

type Lesson struct {
	ID       string `json:"id"`
	CohortID string `json:"cohortId"`
	CourseID string `json:"courseId"`
	Weekday  int    `json:"weekday"`
	Period   string `json:"period"`
	StartsAt string `json:"startsAt"`
	EndsAt   string `json:"endsAt"`
	Room     string `json:"room,omitempty"`
}

type SchoolEvent struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	StartsOn string `json:"startsOn"`
	EndsOn   string `json:"endsOn"`
	CohortID string `json:"cohortId,omitempty"`
}

type DayRule struct {
	Date     string `json:"date"`
	CohortID string `json:"cohortId,omitempty"`
	Weekday  int    `json:"weekday"` // zero means no recurring lessons
	Reason   string `json:"reason,omitempty"`
}

type LessonOverride struct {
	LessonID  string `json:"lessonId"`
	Date      string `json:"date"`
	MoveTo    string `json:"moveTo,omitempty"`
	StartsAt  string `json:"startsAt,omitempty"`
	EndsAt    string `json:"endsAt,omitempty"`
	Room      string `json:"room,omitempty"`
	Reason    string `json:"reason,omitempty"`
	Cancelled bool   `json:"cancelled,omitempty"`
}

type Source struct {
	Name string `json:"name"`
	URL  string `json:"url,omitempty"`
}

func parseDate(value string) (time.Time, error) {
	return time.ParseInLocation(time.DateOnly, value, jst)
}

func dateWithin(value, first, last string) bool {
	_, err := parseDate(value)
	return err == nil && first <= value && value <= last
}

func weekdayOf(date time.Time) int {
	if date.Weekday() == time.Sunday {
		return 7
	}
	return int(date.Weekday())
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

func textOK(value string, limit int) bool {
	return strings.TrimSpace(value) != "" && utf8.ValidString(value) &&
		utf8.RuneCountInString(value) <= limit && !strings.ContainsFunc(value, unicode.IsControl)
}

func optionalText(value string, limit int) bool {
	return value == "" || textOK(value, limit)
}

func clockRangeOK(start, end string) bool {
	return (start == "" && end == "") ||
		(validClock.MatchString(start) && validClock.MatchString(end) && start < end)
}

func httpsURL(value string) (*url.URL, bool) {
	u, err := url.Parse(value)
	return u, err == nil && len(value) <= 2048 && textOK(value, 2048) &&
		u.Scheme == "https" && u.Hostname() != "" && u.User == nil
}

func (t Term) Validate() error {
	if !validID.MatchString(t.ID) || !textOK(t.Name, 255) || t.AcademicYear < 2000 || t.AcademicYear > 9998 {
		return invalid("学期ID・表示名・年度を確認してください")
	}
	first := fmt.Sprintf("%04d-04-01", t.AcademicYear)
	last := fmt.Sprintf("%04d-03-31", t.AcademicYear+1)
	if !dateWithin(t.StartsOn, first, last) || !dateWithin(t.EndsOn, t.StartsOn, last) {
		return invalid("学期の開始日と終了日を同じ年度内で設定してください")
	}

	cohorts := make(map[string]bool, len(t.Cohorts))
	if len(t.Cohorts) == 0 {
		return invalid("対象クラスを1件以上設定してください")
	}
	for _, cohort := range t.Cohorts {
		if !validID.MatchString(cohort.ID) || !textOK(cohort.Name, 255) || cohorts[cohort.ID] {
			return invalid("クラスIDまたは表示名を確認してください (%q)", cohort.ID)
		}
		cohorts[cohort.ID] = true
	}
	courses := make(map[string]bool, len(t.Courses))
	for _, course := range t.Courses {
		if err := course.validate(cohorts); err != nil {
			return err
		}
		if courses[course.ID] {
			return invalid("科目IDが重複しています (%q)", course.ID)
		}
		courses[course.ID] = true
	}
	lessons := make(map[string]Lesson, len(t.Lessons))
	for _, lesson := range t.Lessons {
		if !validID.MatchString(lesson.ID) || lessons[lesson.ID].ID != "" ||
			!cohorts[lesson.CohortID] || !courses[lesson.CourseID] ||
			lesson.Weekday < 1 || lesson.Weekday > 7 || !textOK(lesson.Period, 40) ||
			!clockRangeOK(lesson.StartsAt, lesson.EndsAt) || !optionalText(lesson.Room, 255) {
			return invalid("授業のID・クラス・科目・時限・時刻を確認してください (%q)", lesson.ID)
		}
		lessons[lesson.ID] = lesson
	}
	if err := t.validateCalendar(cohorts, lessons, first, last); err != nil {
		return err
	}
	for _, source := range t.Sources {
		_, safeURL := httpsURL(source.URL)
		if !textOK(source.Name, 255) || (source.URL != "" && !safeURL) {
			return invalid("出典名またはHTTPSのURLを確認してください")
		}
	}
	for _, note := range t.Notes {
		if !textOK(note, 1000) {
			return invalid("出典についての注記を確認してください")
		}
	}
	return nil
}

func (course Course) validate(cohorts map[string]bool) error {
	if !validID.MatchString(course.ID) || !textOK(course.Name, 255) ||
		(course.CourseCode != "" && !validCourseCode.MatchString(course.CourseCode)) {
		return invalid("科目ID・名称・科目コードを確認してください (%q)", course.ID)
	}
	if course.SyllabusURL != "" {
		u, ok := httpsURL(course.SyllabusURL)
		if !ok || (u.Host != "syllaget.crystaworld.dev" && u.Host != "syllabus.kosen-k.go.jp") {
			return invalid("シラバスはSyllagetまたは高専機構のHTTPS URLを指定してください (%q)", course.ID)
		}
	}
	seen := make(map[string]bool, len(course.CohortIDs))
	for _, id := range course.CohortIDs {
		if !cohorts[id] || seen[id] {
			return invalid("科目の対象クラスを確認してください (%q)", course.ID)
		}
		seen[id] = true
	}
	for _, values := range [][]string{course.Aliases, course.Instructors} {
		for _, value := range values {
			if !textOK(value, 255) {
				return invalid("科目の別名または担当教員名を確認してください (%q)", course.ID)
			}
		}
	}
	return nil
}

func (t Term) validateCalendar(cohorts map[string]bool, lessons map[string]Lesson, first, last string) error {
	eventIDs := make(map[string]bool, len(t.Events))
	for _, event := range t.Events {
		if !validID.MatchString(event.ID) || eventIDs[event.ID] || !textOK(event.Name, 255) ||
			!dateWithin(event.StartsOn, first, last) || !dateWithin(event.EndsOn, event.StartsOn, last) ||
			(event.CohortID != "" && !cohorts[event.CohortID]) {
			return invalid("行事のID・名称・日付・対象クラスを確認してください (%q)", event.ID)
		}
		eventIDs[event.ID] = true
	}
	type datedKey struct{ date, id string }
	rules := make(map[datedKey]int, len(t.DayRules))
	for _, rule := range t.DayRules {
		key := datedKey{rule.Date, rule.CohortID}
		_, exists := rules[key]
		if exists || !dateWithin(rule.Date, t.StartsOn, t.EndsOn) ||
			(rule.CohortID != "" && !cohorts[rule.CohortID]) ||
			rule.Weekday < 0 || rule.Weekday > 7 || !optionalText(rule.Reason, 255) {
			return invalid("日付の変更・振替設定を確認してください (%q, %q)", rule.Date, rule.CohortID)
		}
		rules[key] = rule.Weekday
	}
	overrides := make(map[datedKey]bool, len(t.Overrides))
	for _, override := range t.Overrides {
		key := datedKey{override.Date, override.LessonID}
		lesson, ok := lessons[override.LessonID]
		if !ok || overrides[key] || !dateWithin(override.Date, t.StartsOn, t.EndsOn) ||
			(override.MoveTo != "" && !dateWithin(override.MoveTo, t.StartsOn, t.EndsOn)) ||
			!clockRangeOK(override.StartsAt, override.EndsAt) ||
			!optionalText(override.Room, 255) || !optionalText(override.Reason, 255) {
			return invalid("授業の個別変更を確認してください (%q, %q)", override.LessonID, override.Date)
		}
		day, _ := parseDate(override.Date)
		weekday := weekdayOf(day)
		if dayRule, found := rules[datedKey{override.Date, ""}]; found {
			weekday = dayRule
		}
		if dayRule, found := rules[datedKey{override.Date, lesson.CohortID}]; found {
			weekday = dayRule
		}
		if weekday != lesson.Weekday {
			return invalid("変更前の日付に授業がありません (%q, %q)", override.LessonID, override.Date)
		}
		if override.Cancelled && (override.MoveTo != "" || override.StartsAt != "" || override.Room != "") {
			return invalid("休講と時刻・教室変更は同時に指定できません (%q, %q)", override.LessonID, override.Date)
		}
		overrides[key] = true
	}
	return nil
}
