package academics

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/asari194617/taskly/apps/server/internal/utils"
)

type Occurrence struct {
	ID       string `json:"id"`
	LessonID string `json:"lessonId"`
	CourseID string `json:"courseId"`
	Date     string `json:"date"`
	Period   string `json:"period"`
	StartsAt string `json:"startsAt"`
	EndsAt   string `json:"endsAt"`
	Room     string `json:"room"`
	Changed  bool   `json:"changed,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

const calendarInstant = "20060102T150405Z"

// Occurrences expands the selected cohort's schedule between inclusive dates in JST.
// A zero boundary leaves that side of the range unrestricted.
func Occurrences(term Term, cohortID string, from, to time.Time) []Occurrence {
	result := []Occurrence{}
	start, startErr := parseDate(term.StartsOn)
	end, endErr := parseDate(term.EndsOn)
	if startErr != nil || endErr != nil {
		return result
	}

	lessonsByWeekday := make(map[int][]Lesson)
	for _, lesson := range term.Lessons {
		if lesson.CohortID == cohortID {
			lessonsByWeekday[lesson.Weekday] = append(lessonsByWeekday[lesson.Weekday], lesson)
		}
	}
	rules := make(map[string]DayRule)
	for _, rule := range term.DayRules {
		if rule.CohortID == cohortID || (rule.CohortID == "" && rules[rule.Date].CohortID == "") {
			rules[rule.Date] = rule
		}
	}
	type lessonDate struct{ lessonID, date string }
	overrides := make(map[lessonDate]LessonOverride, len(term.Overrides))
	for _, override := range term.Overrides {
		overrides[lessonDate{override.LessonID, override.Date}] = override
	}

	fromDate, toDate := dateBound(from), dateBound(to)
	for day := start; !day.After(end); day = day.AddDate(0, 0, 1) {
		date := day.Format(time.DateOnly)
		weekday := weekdayOf(day)
		rule, hasRule := rules[date]
		if hasRule {
			weekday = rule.Weekday
		}
		for _, lesson := range lessonsByWeekday[weekday] {
			override, hasOverride := overrides[lessonDate{lesson.ID, date}]
			if override.Cancelled {
				continue
			}
			actualDate := firstNonEmpty(override.MoveTo, date)
			if actualDate < term.StartsOn || actualDate > term.EndsOn ||
				actualDate < fromDate || (toDate != "" && actualDate > toDate) {
				continue
			}
			result = append(result, Occurrence{
				ID: term.ID + "/" + lesson.ID + "/" + date, LessonID: lesson.ID, CourseID: lesson.CourseID,
				Date: actualDate, Period: lesson.Period, StartsAt: firstNonEmpty(override.StartsAt, lesson.StartsAt),
				EndsAt: firstNonEmpty(override.EndsAt, lesson.EndsAt), Room: firstNonEmpty(override.Room, lesson.Room),
				Changed: hasRule || hasOverride, Reason: firstNonEmpty(override.Reason, rule.Reason),
			})
		}
	}
	slices.SortFunc(result, func(a, b Occurrence) int {
		return cmp.Or(cmp.Compare(a.Date, b.Date), cmp.Compare(a.StartsAt, b.StartsAt), cmp.Compare(a.ID, b.ID))
	})
	return result
}

func buildTimetableICalendar(publications []Publication, legacyCohortID string) (string, bool) {
	var calendar strings.Builder
	wroteHeader := false

	for _, publication := range publications {
		term := publication.Term
		cohortID := timetableFeedCohort(term.AcademicYear, legacyCohortID)
		cohort, found := findCohort(term.Cohorts, cohortID)
		if !found {
			continue
		}
		if !wroteHeader {
			name := "Taskly 授業時間表 電子制御工学科"
			if legacyCohortID != "" {
				name = "Taskly 授業時間表 " + cohort.Name
			}
			writeCalendarHeader(&calendar, name)
			wroteHeader = true
		}
		stamp := publication.UpdatedAt.UTC().Format(calendarInstant)
		sequence := strconv.Itoa(publication.Revision)
		courses := make(map[string]Course, len(term.Courses))
		for _, course := range term.Courses {
			courses[course.ID] = course
		}
		for _, occurrence := range Occurrences(term, cohortID, time.Time{}, time.Time{}) {
			start, startErr := time.ParseInLocation(time.DateOnly+" 15:04", occurrence.Date+" "+occurrence.StartsAt, jst)
			end, endErr := time.ParseInLocation(time.DateOnly+" 15:04", occurrence.Date+" "+occurrence.EndsAt, jst)
			course, found := courses[occurrence.CourseID]
			if startErr != nil || endErr != nil || !start.Before(end) || !found {
				continue
			}
			writeCalendarEventStart(&calendar, "lesson-"+occurrence.ID, stamp)
			writeCalendarLine(&calendar, "SEQUENCE:"+sequence)
			writeCalendarLine(&calendar, "DTSTART:"+start.UTC().Format(calendarInstant))
			writeCalendarLine(&calendar, "DTEND:"+end.UTC().Format(calendarInstant))
			writeCalendarLine(&calendar, "SUMMARY:"+calendarText(course.Name))
			if occurrence.Room != "" {
				writeCalendarLine(&calendar, "LOCATION:"+calendarText(occurrence.Room))
			}
			if occurrence.Reason != "" {
				writeCalendarLine(&calendar, "DESCRIPTION:"+calendarText(occurrence.Reason))
			}
			if syllabus, ok := httpsURL(course.SyllabusURL); ok {
				writeCalendarLine(&calendar, "URL:"+syllabus.String())
			}
			writeCalendarLine(&calendar, "END:VEVENT")
		}
	}
	if !wroteHeader {
		return "", false
	}
	writeCalendarLine(&calendar, "END:VCALENDAR")
	return calendar.String(), true
}

func buildSchoolEventsICalendar(publications []Publication) string {
	var calendar strings.Builder
	writeCalendarHeader(&calendar, "Taskly 年間行事予定")
	for _, event := range annualSchoolEvents(publications) {
		start, startErr := time.Parse(time.DateOnly, event.StartsOn)
		end, endErr := time.Parse(time.DateOnly, firstNonEmpty(event.EndsOn, event.StartsOn))
		if startErr != nil || endErr != nil || end.Before(start) {
			continue
		}
		// School events retain their identity across terms. A term revision is
		// unsuitable for SEQUENCE because it can decrease on relocation.
		writeCalendarEventStart(&calendar, "school-"+event.feedID, event.updatedAt.UTC().Format(calendarInstant))
		writeCalendarLine(&calendar, "DTSTART;VALUE=DATE:"+start.Format("20060102"))
		writeCalendarLine(&calendar, "DTEND;VALUE=DATE:"+end.AddDate(0, 0, 1).Format("20060102"))
		writeCalendarLine(&calendar, "SUMMARY:"+calendarText(event.Name))
		writeCalendarLine(&calendar, "TRANSP:TRANSPARENT")
		writeCalendarLine(&calendar, "END:VEVENT")
	}
	writeCalendarLine(&calendar, "END:VCALENDAR")
	return calendar.String()
}

type schoolEventPublication struct {
	SchoolEvent
	feedID    string
	updatedAt time.Time
	revision  int
}

func (event schoolEventPublication) newerThan(previous schoolEventPublication) bool {
	return cmp.Or(event.updatedAt.Compare(previous.updatedAt), cmp.Compare(event.revision, previous.revision)) > 0
}

func sortSchoolEvents(events []schoolEventPublication) {
	slices.SortFunc(events, func(a, b schoolEventPublication) int {
		return cmp.Or(cmp.Compare(a.StartsOn, b.StartsOn), cmp.Compare(a.Name, b.Name), cmp.Compare(a.feedID, b.feedID))
	})
}

// First apply publication revisions independently to each event and cohort.
// Then collapse copies of the same entry created for different cohorts.
func annualSchoolEvents(publications []Publication) []schoolEventPublication {
	type identity struct {
		year       int
		cohort, id string
	}
	latest := make(map[identity]schoolEventPublication)
	for _, publication := range publications {
		year := publication.Term.AcademicYear
		for _, event := range publication.Term.Events {
			key := identity{year, event.CohortID, event.ID}
			id := strconv.Itoa(year) + "/" + event.ID
			if event.CohortID != "" {
				id += "/" + event.CohortID
			}
			entry := schoolEventPublication{event, id, publication.UpdatedAt, publication.Revision}
			if previous, found := latest[key]; !found || entry.newerThan(previous) {
				latest[key] = entry
			}
		}
	}
	type occurrence struct {
		year             int
		name, start, end string
	}
	unique := make(map[occurrence]schoolEventPublication)
	for identity, event := range latest {
		key := occurrence{identity.year, event.Name, event.StartsOn, firstNonEmpty(event.EndsOn, event.StartsOn)}
		if previous, found := unique[key]; found {
			// Choose an identity independent of iteration order and preserve the
			// newest publication stamp even if it belongs to a different copy.
			event.feedID = min(event.feedID, previous.feedID)
			if previous.newerThan(event) {
				event.updatedAt = previous.updatedAt
				event.revision = previous.revision
			}
		}
		unique[key] = event
	}
	events := make([]schoolEventPublication, 0, len(unique))
	for _, event := range unique {
		events = append(events, event)
	}
	sortSchoolEvents(events)
	return events
}

// School events may appear in multiple terms of the same academic year.
// Apply the date filter after selecting the newest applicable copy so that an
// event moved outside the range does not leave an older copy behind.
func publishedSchoolEvents(publications []Publication, cohortID string, from, to time.Time) []schoolEventPublication {
	result := []schoolEventPublication{}
	fromDate, toDate := dateBound(from), dateBound(to)
	if toDate != "" && fromDate > toDate {
		return result
	}
	years := make(map[int]bool)
	for _, publication := range publications {
		if _, found := findCohort(publication.Term.Cohorts, cohortID); found {
			years[publication.Term.AcademicYear] = true
		}
	}
	latest := make(map[string]schoolEventPublication)
	for _, publication := range publications {
		term := publication.Term
		if !years[term.AcademicYear] {
			continue
		}
		idPrefix := strconv.Itoa(term.AcademicYear) + "/"
		for _, event := range term.Events {
			if event.CohortID != "" && event.CohortID != cohortID {
				continue
			}
			id := idPrefix + event.ID
			entry := schoolEventPublication{event, id, publication.UpdatedAt, publication.Revision}
			if previous, found := latest[id]; !found || entry.newerThan(previous) {
				latest[id] = entry
			}
		}
	}
	for _, event := range latest {
		if firstNonEmpty(event.EndsOn, event.StartsOn) >= fromDate && (toDate == "" || event.StartsOn <= toDate) {
			result = append(result, event)
		}
	}
	sortSchoolEvents(result)
	return result
}

func writeCalendarHeader(calendar *strings.Builder, name string) {
	writeCalendarLine(calendar, "BEGIN:VCALENDAR")
	writeCalendarLine(calendar, "VERSION:2.0")
	writeCalendarLine(calendar, "PRODID:-//Taskly//Academic Calendar//JA")
	writeCalendarLine(calendar, "CALSCALE:GREGORIAN")
	writeCalendarLine(calendar, "X-WR-CALNAME:"+calendarText(name))
}

func writeCalendarEventStart(calendar *strings.Builder, id, stamp string) {
	writeCalendarLine(calendar, "BEGIN:VEVENT")
	writeCalendarLine(calendar, "UID:"+calendarText(id)+"@taskly")
	writeCalendarLine(calendar, "DTSTAMP:"+stamp)
}

func dateBound(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.In(jst).Format(time.DateOnly)
}

func firstNonEmpty(first, fallback string) string {
	if first != "" {
		return first
	}
	return fallback
}

func calendarText(value string) string {
	value = strings.ReplaceAll(value, "\r\n", "\n")
	value = strings.ReplaceAll(value, "\r", "\n")
	value = strings.Map(func(character rune) rune {
		if character < ' ' && character != '\t' && character != '\n' || character == 0x7f {
			return -1
		}
		return character
	}, value)
	return utils.ICalEscape(value)
}

func writeCalendarLine(calendar *strings.Builder, line string) {
	const limit = 75
	available := limit
	for len(line) > available {
		end := available
		for !utf8.RuneStart(line[end]) {
			end--
		}
		calendar.WriteString(line[:end])
		calendar.WriteString("\r\n ")
		line = line[end:]
		available = limit - 1
	}
	calendar.WriteString(line)
	calendar.WriteString("\r\n")
}
