package academics

import (
	"reflect"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

func TestOccurrencesAppliesCohortDayRulesAndDatedChanges(t *testing.T) {
	term := Term{
		ID: "2026-first", StartsOn: "2026-04-06", EndsOn: "2026-04-10",
		Lessons: []Lesson{
			{ID: "math", CohortID: "ec1", CourseID: "math", Weekday: 1, Period: "1-2", StartsAt: "08:40", EndsAt: "10:10", Room: "教室1"},
			{ID: "english", CohortID: "ec1", CourseID: "english", Weekday: 2, Period: "3-4", StartsAt: "10:30", EndsAt: "12:00"},
			{ID: "physics", CohortID: "ec2", CourseID: "physics", Weekday: 1, Period: "1-2", StartsAt: "08:40", EndsAt: "10:10"},
		},
		DayRules: []DayRule{
			{Date: "2026-04-07", Weekday: 1, Reason: "月曜授業"},
			{Date: "2026-04-08", CohortID: "ec1", Weekday: 1, Reason: "1年月曜授業"},
			{Date: "2026-04-08", Weekday: 0, Reason: "休業"},
		},
		Overrides: []LessonOverride{
			{Date: "2026-04-06", LessonID: "math", Cancelled: true},
			{Date: "2026-04-07", LessonID: "math", MoveTo: "2026-04-10", StartsAt: "10:30", EndsAt: "12:00", Room: "教室2", Reason: "金曜に変更"},
		},
	}
	// 15:00 UTC on April 7 is midnight on April 8 in Japan.
	from := time.Date(2026, 4, 7, 15, 0, 0, 0, time.UTC)
	to := time.Date(2026, 4, 10, 0, 0, 0, 0, jst)
	want := []Occurrence{
		{ID: "2026-first/math/2026-04-08", LessonID: "math", CourseID: "math", Date: "2026-04-08", Period: "1-2", StartsAt: "08:40", EndsAt: "10:10", Room: "教室1", Changed: true, Reason: "1年月曜授業"},
		{ID: "2026-first/math/2026-04-07", LessonID: "math", CourseID: "math", Date: "2026-04-10", Period: "1-2", StartsAt: "10:30", EndsAt: "12:00", Room: "教室2", Changed: true, Reason: "金曜に変更"},
	}
	if got := Occurrences(term, "ec1", from, to); !reflect.DeepEqual(got, want) {
		t.Fatalf("occurrences = %+v, want %+v", got, want)
	}
	if got := Occurrences(term, "ec1", time.Time{}, time.Time{}); !reflect.DeepEqual(got, want) {
		t.Fatalf("full term should have no cancelled or replaced lessons: %+v", got)
	}
	if got := Occurrences(term, "ec2", from, to); len(got) != 0 {
		t.Fatalf("other cohorts should observe the school-wide closure: %+v", got)
	}
}

func TestSchoolEventsIncludesOverlappingRangesAndCohort(t *testing.T) {
	term := Term{
		AcademicYear: 2026, Cohorts: []Cohort{{ID: "ec3", Name: "電子制御工学科 3年"}, {ID: "ec4", Name: "電子制御工学科 4年"}},
		Events: []SchoolEvent{
			{ID: "school", Name: "夏季休業", StartsOn: "2026-08-11", EndsOn: "2026-09-23"},
			{ID: "trip", Name: "見学旅行", StartsOn: "2026-09-15", EndsOn: "2026-09-18", CohortID: "ec4"},
			{ID: "visit", Name: "工場見学", StartsOn: "2026-09-18", EndsOn: "2026-09-18", CohortID: "ec3"},
		},
	}
	day := time.Date(2026, 9, 18, 0, 0, 0, 0, jst)
	want := []SchoolEvent{term.Events[0], term.Events[1]}
	if got := relevantEvents([]Publication{{Term: term}}, "ec4", day, day); !reflect.DeepEqual(got, want) {
		t.Fatalf("school events = %+v, want %+v", got, want)
	}
}

func TestTimetableCalendarEscapesFoldsAndPublishesOnlyKnownLessons(t *testing.T) {
	longName := strings.Repeat("工学", 22)
	term := Term{
		ID: "2026-first", AcademicYear: 2026, StartsOn: "2026-04-06", EndsOn: "2026-04-06",
		Cohorts: []Cohort{{ID: "ec1", Name: "電子制御工学科 1年"}, {ID: "ec2", Name: "電子制御工学科 2年"}},
		Courses: []Course{
			{ID: "math", Name: longName, SyllabusURL: "https://syllaget.crystaworld.dev/example"},
			{ID: "lab", Name: "時刻未定の実験"},
		},
		Lessons: []Lesson{
			{ID: "math", CohortID: "ec1", CourseID: "math", Weekday: 1, Period: "1-2", StartsAt: "08:40", EndsAt: "10:10", Room: "実験室,東;本館\\2階"},
			{ID: "lab", CohortID: "ec1", CourseID: "lab", Weekday: 1, Period: "9"},
		},
		Events: []SchoolEvent{
			{ID: "holiday", Name: "行事\r\nATTACH:偽のプロパティ", StartsOn: "2026-04-06", EndsOn: "2026-04-07"},
			{ID: "other", Name: "別のクラスのみ", StartsOn: "2026-04-06", EndsOn: "2026-04-06", CohortID: "ec2"},
		},
	}
	publication := Publication{Term: term, Revision: 0, UpdatedAt: time.Date(2026, 3, 1, 12, 0, 0, 0, time.UTC)}
	ics, found := buildTimetableICalendar([]Publication{publication}, "ec1")
	if !found {
		t.Fatal("published cohort was not found")
	}
	for _, line := range strings.Split(ics, "\r\n") {
		if len(line) > 75 || !utf8.ValidString(line) || strings.ContainsAny(line, "\r\n") {
			t.Errorf("invalid content line: %q", line)
		}
	}
	unfolded := strings.ReplaceAll(ics, "\r\n ", "")
	for _, line := range []string{
		"BEGIN:VCALENDAR", "END:VCALENDAR", "X-WR-CALNAME:Taskly 授業時間表 電子制御工学科 1年",
		"UID:lesson-2026-first/math/2026-04-06@taskly", "DTSTAMP:20260301T120000Z", "SEQUENCE:0",
		"DTSTART:20260405T234000Z", "DTEND:20260406T011000Z", "SUMMARY:" + longName,
		`LOCATION:実験室\,東\;本館\\2階`, "URL:https://syllaget.crystaworld.dev/example",
	} {
		if !strings.Contains(unfolded, line+"\r\n") {
			t.Errorf("calendar missing %q", line)
		}
	}
	if count := strings.Count(ics, "BEGIN:VEVENT"); count != 1 {
		t.Fatalf("calendar has %d events, want 1:\n%s", count, ics)
	}
	if strings.Contains(ics, "DTSTART;VALUE=DATE:") {
		t.Fatal("timetable must not include school-wide dates")
	}
	if occurrences := Occurrences(term, "ec1", time.Time{}, time.Time{}); len(occurrences) != 2 {
		t.Fatalf("schedule should include the undocumented period: %+v", occurrences)
	}

	events := buildSchoolEventsICalendar([]Publication{publication})
	for _, line := range []string{
		"X-WR-CALNAME:Taskly 年間行事予定", "UID:school-2026/holiday@taskly",
		"DTSTART;VALUE=DATE:20260406", "DTEND;VALUE=DATE:20260408",
		`SUMMARY:行事\nATTACH:偽のプロパティ`, "TRANSP:TRANSPARENT",
		"UID:school-2026/other/ec2@taskly",
	} {
		if !strings.Contains(events, line+"\r\n") {
			t.Errorf("school calendar missing %q", line)
		}
	}
	if count := strings.Count(events, "BEGIN:VEVENT"); count != 2 || strings.Contains(events, "DTSTART:") {
		t.Fatalf("school calendar must only include 2 all-day events:\n%s", events)
	}
}

func TestSchoolEventsCalendarCombinesTermsAndDeduplicatesCohortCopies(t *testing.T) {
	publications := []Publication{
		{
			Term: Term{
				ID: "2026-first", AcademicYear: 2026, Cohorts: []Cohort{{ID: "ec1", Name: "電子制御工学科 1年"}},
				Events: []SchoolEvent{{ID: "festival", Name: "旧日程", StartsOn: "2026-10-30", EndsOn: "2026-10-30"}},
			},
			Revision: 3, UpdatedAt: time.Date(2026, 4, 1, 12, 0, 0, 0, time.UTC),
		},
		{
			Term: Term{
				ID: "2026-second", AcademicYear: 2026, Cohorts: []Cohort{{ID: "ec2", Name: "電子制御工学科 2年"}},
				Events: []SchoolEvent{
					{ID: "festival", Name: "新日程", StartsOn: "2026-10-31", EndsOn: "2026-11-01"},
					{ID: "for-ec2", Name: "2年生のみ", StartsOn: "2026-10-31", EndsOn: "2026-10-31", CohortID: "ec2"},
					{ID: "trip-b", Name: "見学旅行", StartsOn: "2026-11-06", EndsOn: "2026-11-06", CohortID: "ec2"},
				},
			},
			Revision: 1, UpdatedAt: time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC),
		},
		{
			Term: Term{
				ID: "2026-ec2", AcademicYear: 2026, Cohorts: []Cohort{{ID: "ec2", Name: "電子制御工学科 2年"}},
				Events: []SchoolEvent{
					{ID: "festival", Name: "2年生のみ", StartsOn: "2026-11-02", EndsOn: "2026-11-02", CohortID: "ec2"},
					{ID: "trip-a", Name: "見学旅行", StartsOn: "2026-11-06", EndsOn: "2026-11-06", CohortID: "ec1"},
					{ID: "trip-c", Name: "見学旅行", StartsOn: "2026-11-13", EndsOn: "2026-11-13", CohortID: "ec1"},
				},
			},
			Revision: 2, UpdatedAt: time.Date(2026, 10, 1, 12, 0, 0, 0, time.UTC),
		},
		{
			Term: Term{
				ID: "2027-first", AcademicYear: 2027, Cohorts: []Cohort{{ID: "ec2", Name: "電子制御工学科 2年"}},
				Events: []SchoolEvent{{ID: "festival", Name: "別年度の日程", StartsOn: "2027-10-31", EndsOn: "2027-10-31"}},
			},
			Revision: 2, UpdatedAt: time.Date(2027, 4, 1, 12, 0, 0, 0, time.UTC),
		},
	}
	ics := buildSchoolEventsICalendar(publications)
	if count := strings.Count(ics, "BEGIN:VEVENT"); count != 6 {
		t.Fatalf("calendar has %d events, want 6:\n%s", count, ics)
	}
	for _, line := range []string{
		"UID:school-2026/festival@taskly", "DTSTAMP:20260901T120000Z", "DTSTART;VALUE=DATE:20261031",
		"DTEND;VALUE=DATE:20261102", "SUMMARY:新日程", "UID:school-2026/festival/ec2@taskly",
		"UID:school-2026/trip-a/ec1@taskly", "UID:school-2026/trip-c/ec1@taskly", "SUMMARY:別年度の日程",
	} {
		if !strings.Contains(ics, line+"\r\n") {
			t.Errorf("calendar missing %q", line)
		}
	}
	if strings.Contains(ics, "SUMMARY:旧日程") || strings.Contains(ics, "UID:school-2026/trip-b/ec2@taskly") {
		t.Fatal("older version or duplicate cohort event was published")
	}
	oldDate := time.Date(2026, 10, 30, 0, 0, 0, 0, jst)
	if got := relevantEvents(publications, "ec1", oldDate, oldDate); len(got) != 0 {
		t.Fatalf("replaced event still appears on its original date: %+v", got)
	}
}
