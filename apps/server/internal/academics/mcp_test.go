package academics

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/electiveplan"
	"github.com/gofiber/fiber/v2"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestMCPAcademicRoutes(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	for _, query := range []string{
		`CREATE TABLE academic_terms (
			id TEXT PRIMARY KEY, academic_year INTEGER, name TEXT, starts_on DATE,
			ends_on DATE, revision INTEGER, document TEXT, updated_at DATETIME
		)`,
		`CREATE TABLE subjects (id INTEGER PRIMARY KEY, academic_year INTEGER, course_code TEXT, is_elective BOOLEAN)`,
		`INSERT INTO subjects VALUES (19, 2026, '14-0112', TRUE), (27, 2027, '14-0112', TRUE)`,
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.AutoMigrate(&electiveplan.Record{}); err != nil {
		t.Fatal(err)
	}
	if _, err := electiveplan.Save(db, 13, 0, `{"electives":["14-0112"],"preferences":{}}`); err != nil {
		t.Fatal(err)
	}
	term := Term{
		ID: "2027-mcp-test", AcademicYear: 2027, Name: "MCP test term", StartsOn: "2027-04-01", EndsOn: "2027-05-31",
		Cohorts: []Cohort{{ID: "ec4", Name: "EC4"}, {ID: "ec5", Name: "EC5"}},
		Courses: []Course{
			{ID: "mcp-network", Name: "MCP Network", CourseCode: "14-0112", SyllabusURL: "https://syllaget.crystaworld.dev/schools/16/2027/14/0112"},
			{ID: "mcp-cancelled", Name: "Cancelled"},
		},
		Lessons: []Lesson{
			{ID: "mcp-lesson", CourseID: "mcp-network", CohortID: "ec5", Weekday: 1, Period: "1", StartsAt: "08:50", EndsAt: "09:40"},
			{ID: "mcp-cancelled", CourseID: "mcp-cancelled", CohortID: "ec5", Weekday: 1, Period: "2", StartsAt: "09:50", EndsAt: "10:40"},
		},
		DayRules: []DayRule{
			{Date: "2027-04-06", Weekday: 0, Reason: "Closed for other cohorts"},
			{Date: "2027-04-06", CohortID: "ec5", Weekday: 1, Reason: "Monday schedule"},
		},
		Overrides: []LessonOverride{
			{LessonID: "mcp-lesson", Date: "2027-04-06", Room: "Room B", Reason: "Moved rooms"},
			{LessonID: "mcp-cancelled", Date: "2027-04-06", Cancelled: true},
		},
		Events: []SchoolEvent{
			{ID: "school-start", Name: "School start", StartsOn: "2027-04-05", EndsOn: "2027-04-06"},
			{ID: "orientation-4", Name: "Orientation", StartsOn: "2027-04-06", EndsOn: "2027-04-06", CohortID: "ec4"},
			{ID: "orientation-5", Name: "Orientation", StartsOn: "2027-04-06", EndsOn: "2027-04-06", CohortID: "ec5"},
			{ID: "ec4-session", Name: "EC4 session", StartsOn: "2027-04-07", EndsOn: "2027-04-07", CohortID: "ec4"},
		},
	}
	if _, err := NewStore(db).Save(t.Context(), term, 0); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WEB_URL", "https://taskly.example.test/")
	app := fiber.New()
	auth := func(c *fiber.Ctx) error {
		switch c.Get("X-Test-User") {
		case "viewer":
			c.Locals("user", &domain.User{ID: 13})
		case "other":
			c.Locals("user", &domain.User{ID: 14})
		default:
			return fiber.ErrUnauthorized
		}
		return c.Next()
	}
	RegisterRoutes(app, db, auth, auth, auth)
	get := func(t *testing.T, path, user string, wantStatus int, output any) {
		t.Helper()
		request := httptest.NewRequest("GET", "/academic/mcp/"+path, nil)
		request.Header.Set("X-Test-User", user)
		response, err := app.Test(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		if response.StatusCode != wantStatus {
			t.Fatalf("GET %s = %d, want %d", path, response.StatusCode, wantStatus)
		}
		if output != nil {
			if err := json.NewDecoder(response.Body).Decode(output); err != nil {
				t.Fatal(err)
			}
		}
	}

	t.Run("timetable resolves occurrences and only the viewer's plan", func(t *testing.T) {
		path := "timetable?cohort_id=ec5&from=2027-04-06"
		var schedule mcpTimetableView
		get(t, path, "viewer", 200, &schedule)
		if schedule.Term.ID != term.ID || schedule.Cohort.ID != "ec5" || schedule.From != "2027-04-06" || schedule.To != schedule.From {
			t.Fatalf("unexpected selected term, cohort or dates: %+v", schedule)
		}
		if len(schedule.Occurrences) != 1 || schedule.Occurrences[0].Room != "Room B" || !schedule.Occurrences[0].Changed {
			t.Fatalf("occurrences ignored schedule changes: %+v", schedule.Occurrences)
		}
		if len(schedule.Courses) != 1 || schedule.Courses[0].SubjectID != 27 || schedule.Courses[0].SyllabusURL == "" {
			t.Fatalf("wrong linked courses: %+v", schedule.Courses)
		}
		if len(schedule.DayRules) != 1 || schedule.DayRules[0].Weekday != 1 || len(schedule.Events) != 2 {
			t.Fatalf("wrong applicable rules/events: %+v %+v", schedule.DayRules, schedule.Events)
		}
		if len(schedule.SelectedCourseCodes) != 1 || schedule.SelectedCourseCodes[0] != "14-0112" {
			t.Fatalf("viewer plan missing: %+v", schedule.SelectedCourseCodes)
		}
		get(t, path, "other", 200, &schedule)
		if len(schedule.SelectedCourseCodes) != 0 {
			t.Fatal("other user's plan leaked")
		}
		get(t, "timetable?term_id=2027-mcp-test&from=2027-03-30&to=2027-04-06", "viewer", 200, &schedule)
		if schedule.From != "2027-04-01" || schedule.To != "2027-04-06" {
			t.Fatalf("coverage should be limited to the term: %v–%v", schedule.From, schedule.To)
		}
		get(t, path, "", 401, nil)
		get(t, "timetable?from=2027-04-01&to=2027-05-02", "viewer", 400, nil)
	})

	t.Run("course search normalizes text and links only the applicable year", func(t *testing.T) {
		var page mcpPage[mcpCourse]
		get(t, "courses?search=１４－０１１２+ＭＣＰ&subject_id=27", "viewer", 200, &page)
		if len(page.Items) != 1 || page.Items[0].TermID != term.ID || page.Items[0].SubjectID != 27 ||
			page.Items[0].AssignmentsURL != "https://taskly.example.test/home?subject_id=27" ||
			page.Items[0].URL != "https://taskly.example.test/timetable/?cohort=ec5&course=mcp-network&term=2027-mcp-test" {
			t.Fatalf("wrong normalized matches: %+v", page.Items)
		}
		get(t, "courses?term_id=2026-undergrad-second&subject_id=27", "viewer", 200, &page)
		if len(page.Items) != 0 {
			t.Fatalf("cross-year subject link: %+v", page.Items)
		}
		get(t, "courses?term_id=2027-mcp-test&limit=1", "viewer", 200, &page)
		if len(page.Items) != 1 || page.NextOffset != 1 {
			t.Fatalf("wrong first page: %+v", page)
		}
		firstID := page.Items[0].ID
		page = mcpPage[mcpCourse]{}
		get(t, "courses?term_id=2027-mcp-test&limit=1&offset=1", "viewer", 200, &page)
		if len(page.Items) != 1 || page.NextOffset != 0 || page.Items[0].ID == firstID {
			t.Fatalf("wrong next page: %+v", page)
		}
		get(t, "courses?limit=51", "viewer", 400, nil)
	})

	t.Run("school events deduplicate cohorts and include overlapping dates", func(t *testing.T) {
		var school struct {
			mcpPage[SchoolEvent]
			From string
			To   string
		}
		get(t, "events?from=2027-04-06", "viewer", 200, &school)
		if school.From != "2027-04-06" || school.To != school.From || len(school.Items) != 2 {
			t.Fatalf("wrong event scope or deduplication: %+v", school)
		}
		get(t, "events?cohort_id=ec5&from=2027-04-06&to=2027-04-07", "viewer", 200, &school)
		if len(school.Items) != 2 || school.Items[0].Name != "School start" || school.Items[1].CohortID != "ec5" {
			t.Fatalf("wrong scoped school events: %+v", school.Items)
		}
		get(t, "events?cohort_id=unknown", "viewer", 404, nil)
	})

	t.Run("iCal settings links contain no subscription token", func(t *testing.T) {
		var settings map[string]string
		get(t, "ical-settings?kind=timetable&cohort_id=ec5", "viewer", 200, &settings)
		if settings["url"] != "https://taskly.example.test/settings/ical/?cohort=ec5&kind=timetable" || len(settings) != 3 {
			t.Fatalf("wrong iCal settings link: %+v", settings)
		}
		get(t, "ical-settings?kind=events&cohort_id=ec5", "viewer", 400, nil)
		get(t, "ical-settings?kind=tasks", "", 401, nil)
	})
}

func TestMCPTimetableDefaultsUsePublishedEC4AtTheRequestedDate(t *testing.T) {
	provided, err := baseline()
	if err != nil {
		t.Fatal(err)
	}
	summaries := []TermSummary{
		provided["2026-advanced-4"].Summary(),
		provided["2026-undergrad-second"].Summary(),
		provided["2026-undergrad-first"].Summary(),
	}
	term, cohort, err := mcpTimetableSelection(summaries, "", "", "2026-12-22")
	if err != nil || cohort.ID != "ec4" || term.ID != "2026-undergrad-second" {
		t.Fatalf("term = %v, cohort = %v, error = %v", term.ID, cohort.ID, err)
	}
}
