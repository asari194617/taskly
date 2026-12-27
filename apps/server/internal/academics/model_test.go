package academics

import (
	"errors"
	"slices"
	"testing"
	"time"
)

func TestBundledAcademicTerms(t *testing.T) {
	terms, err := baseline()
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{
		"2026-undergrad-first", "2026-undergrad-second",
		"2026-advanced-1", "2026-advanced-2", "2026-advanced-3", "2026-advanced-4",
	} {
		publication, ok := terms[id]
		if !ok || len(publication.Term.Cohorts) == 0 || len(publication.Term.Lessons) == 0 {
			t.Errorf("missing bundled timetable: %s", id)
		}
	}
	first := terms["2026-undergrad-first"].Term
	termStart, _ := parseDate("2026-04-07")
	shiftDay, _ := parseDate("2026-07-21")
	if got := Occurrences(first, "year1-1", termStart, termStart); len(got) != 0 {
		t.Error("first-year classes should not begin on April 7")
	}
	shifted := Occurrences(first, "ec5", shiftDay, shiftDay)
	if !slices.ContainsFunc(shifted, func(item Occurrence) bool {
		return item.Changed && item.Reason == "月曜授業"
	}) {
		t.Error("July 21 should follow the Monday timetable")
	}
}

func TestValidateTermRejectsInvalidReplacements(t *testing.T) {
	for _, tc := range []struct {
		name string
		edit func(*Term)
	}{
		{"partial time", func(term *Term) { term.Lessons[0].EndsAt = "" }},
		{"bad course link", func(term *Term) { term.Courses[0].SyllabusURL = "https://syllaget.crystaworld.dev@elsewhere.test/" }},
		{"inconsistent scope", func(term *Term) { term.Lessons[0].CohortID = "unknown" }},
		{"duplicate day rule", func(term *Term) {
			rule := DayRule{Date: "2026-05-04", CohortID: "ec5", Weekday: 5}
			term.DayRules = []DayRule{rule, rule}
		}},
		{"override on closed day", func(term *Term) {
			term.DayRules = []DayRule{{Date: "2026-05-04", Weekday: 0}}
			term.Overrides = []LessonOverride{{LessonID: "slot", Date: "2026-05-04", Cancelled: true}}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			term := Term{
				ID: "2026-first", AcademicYear: 2026, Name: "前期",
				StartsOn: "2026-04-01", EndsOn: "2026-09-24",
				Cohorts: []Cohort{{ID: "ec5", Name: "電子制御工学科 5年"}},
				Courses: []Course{{ID: "math", Name: "応用数学"}},
				Lessons: []Lesson{{ID: "slot", CohortID: "ec5", CourseID: "math", Weekday: 1, Period: "1–2", StartsAt: "08:50", EndsAt: "10:20"}},
			}
			if err := term.Validate(); err != nil {
				t.Fatal(err)
			}
			tc.edit(&term)
			if err := term.Validate(); !errors.Is(err, ErrInvalid) {
				t.Fatalf("Validate() = %v, want ErrInvalid", err)
			}
		})
	}
}

func TestRequestedRangeUsesTokyoWeekAndLimitsYear(t *testing.T) {
	term := TermSummary{StartsOn: "2026-04-01", EndsOn: "2026-09-24"}
	now := time.Date(2026, 4, 5, 15, 30, 0, 0, time.UTC)
	from, to, err := requestedRange("", "", term, now)
	if err != nil || dateBound(from) != "2026-04-06" || dateBound(to) != "2026-04-12" {
		t.Fatalf("unexpected Tokyo week: %v–%v: %v", from, to, err)
	}
	if _, _, err := requestedRange("2027-04-01", "2028-03-31", term, now); err != nil {
		t.Fatalf("a leap fiscal year should fit: %v", err)
	}
	if _, _, err := requestedRange("2027-04-01", "2028-04-01", term, now); !errors.Is(err, ErrInvalid) {
		t.Fatalf("oversized range should fail: %v", err)
	}
}
