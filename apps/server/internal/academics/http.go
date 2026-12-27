package academics

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"slices"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/electiveplan"
	"github.com/gofiber/fiber/v2"
	"gorm.io/gorm"
)

type HTTP struct {
	db    *gorm.DB
	store *Store
}

func RegisterRoutes(app fiber.Router, db *gorm.DB, auth, adminOnly, audit fiber.Handler) {
	h := &HTTP{db: db, store: NewStore(db)}
	app.Get("/academic/calendar/:cohort.ics", h.calendar)
	app.Get("/academic/terms", auth, h.terms)
	app.Get("/academic/terms/:id", auth, h.timetable)
	app.Get("/academic/links", auth, h.links)
	admin := app.Group("/admin/academic", auth, adminOnly, audit)
	admin.Get("/terms", h.terms)
	admin.Get("/terms/:id", h.editTerm)
	admin.Put("/terms/:id", h.saveTerm)
}

func (h *HTTP) terms(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	terms, err := h.list(c.UserContext())
	if err != nil {
		return err
	}
	return c.JSON(terms)
}

func (h *HTTP) editTerm(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	id := c.Params("id")
	ctx := c.UserContext()
	publication, err := h.store.Get(ctx, id)
	if errors.Is(err, ErrNotFound) {
		bundled, loadErr := baseline()
		if loadErr != nil {
			return loadErr
		}
		if entry, exists := bundled[id]; exists {
			return c.JSON(entry)
		}
	}
	if err != nil {
		return httpError(err)
	}
	return c.JSON(publication)
}

func (h *HTTP) saveTerm(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	var payload struct {
		Term     Term `json:"term"`
		Revision int  `json:"revision"`
	}
	body := c.Body()
	if len(body) > 2*1024*1024 {
		return fiber.NewError(fiber.StatusRequestEntityTooLarge, "時間表のデータは2MBまでです")
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&payload); err != nil {
		return fiber.NewError(fiber.StatusBadRequest, "時間表JSONを読み取れません: "+err.Error())
	}
	if decoder.Decode(new(any)) != io.EOF {
		return fiber.NewError(fiber.StatusBadRequest, "時間表JSONは1件ずつ送信してください")
	}
	term := payload.Term
	if term.ID != c.Params("id") {
		return fiber.NewError(fiber.StatusBadRequest, "URLと学期のIDが一致しません")
	}
	if err := term.Validate(); err != nil {
		return httpError(err)
	}
	ctx := c.UserContext()
	identities, err := loadSubjectLinks(ctx, h.db, []Publication{{Term: term}})
	if err != nil {
		return err
	}
	for _, course := range term.Courses {
		if course.SubjectID != 0 && identities.resolve(term.AcademicYear, course).ID == 0 {
			return httpError(invalid("課題の教科ID・年度・科目コードを確認してください (%q)", course.ID))
		}
	}
	term.Courses = append([]Course{}, term.Courses...)
	term.Lessons = append([]Lesson{}, term.Lessons...)
	term.Events = append([]SchoolEvent{}, term.Events...)
	term.DayRules = append([]DayRule{}, term.DayRules...)
	term.Overrides = append([]LessonOverride{}, term.Overrides...)
	term.Sources = append([]Source{}, term.Sources...)
	publication, err := h.store.Save(ctx, term, payload.Revision)
	if err != nil {
		return httpError(err)
	}
	return c.JSON(publication)
}

type timetable struct {
	Term                TermSummary   `json:"term"`
	Cohort              Cohort        `json:"cohort"`
	Courses             []Course      `json:"courses"`
	Lessons             []Lesson      `json:"lessons"`
	Occurrences         []Occurrence  `json:"occurrences"`
	Events              []SchoolEvent `json:"events"`
	Sources             []Source      `json:"sources"`
	Notes               []string      `json:"notes"`
	SelectedCourseCodes []string      `json:"selectedCourseCodes"`
}

func (h *HTTP) timetable(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	ctx := c.UserContext()
	summaries, err := h.list(ctx)
	if err != nil {
		return err
	}
	id := c.Params("id")
	index := slices.IndexFunc(summaries, func(summary TermSummary) bool { return summary.ID == id })
	if index < 0 {
		return httpError(ErrNotFound)
	}
	summary := summaries[index]
	from, to, err := requestedRange(c.Query("from"), c.Query("to"), summary, time.Now())
	if err != nil {
		return httpError(err)
	}
	documents, err := h.publications(ctx, documentsForYear(summaries, summary.AcademicYear))
	if err != nil {
		return err
	}
	index = slices.IndexFunc(documents, func(publication Publication) bool { return publication.Term.ID == id })
	if index < 0 {
		return httpError(ErrNotFound)
	}
	publication := documents[index]
	term := publication.Term
	cohortID := c.Query("cohort", term.Cohorts[0].ID)
	cohort, found := findCohort(term.Cohorts, cohortID)
	if !found {
		return fiber.NewError(fiber.StatusNotFound, "この学期に対象クラスがありません")
	}
	identities, err := loadSubjectLinks(ctx, h.db, []Publication{publication})
	if err != nil {
		return err
	}
	courses := courseCohorts(term)
	for i := range courses {
		courses[i] = identities.enrich(term.AcademicYear, courses[i])
	}
	lessons := make([]Lesson, 0)
	for _, lesson := range term.Lessons {
		if lesson.CohortID == cohortID {
			lessons = append(lessons, lesson)
		}
	}
	selected := []string{}
	if term.AcademicYear == electiveplan.AcademicYear && cohortID == "ec5" {
		user := c.Locals("user").(*domain.User)
		selected, err = selectedCodes(c, h.db, user.ID)
		if err != nil {
			return err
		}
	}
	return c.JSON(timetable{
		Term: publication.Summary(), Cohort: cohort, Courses: courses, Lessons: lessons,
		Occurrences: Occurrences(term, cohortID, from, to), Events: relevantEvents(documents, cohortID, from, to),
		Sources: append([]Source{}, term.Sources...), Notes: append([]string{}, term.Notes...),
		SelectedCourseCodes: selected,
	})
}

func relevantEvents(documents []Publication, cohortID string, from, to time.Time) []SchoolEvent {
	published := publishedSchoolEvents(documents, cohortID, from, to)
	events := make([]SchoolEvent, 0, len(published))
	for _, entry := range published {
		events = append(events, entry.SchoolEvent)
	}
	return events
}

func requestedRange(from, to string, term TermSummary, now time.Time) (time.Time, time.Time, error) {
	if from == "" && to == "" {
		start, _ := parseDate(term.StartsOn)
		end, _ := parseDate(term.EndsOn)
		now = now.In(jst)
		day, _ := parseDate(now.Format(time.DateOnly))
		if day.Before(start) {
			day = start
		}
		if day.After(end) {
			day = end
		}
		monday := day.AddDate(0, 0, 1-weekdayOf(day))
		return monday, monday.AddDate(0, 0, 6), nil
	}
	start, startErr := parseDate(from)
	end, endErr := parseDate(to)
	if startErr != nil || endErr != nil || end.Before(start) || end.After(start.AddDate(0, 0, 365)) {
		return time.Time{}, time.Time{}, invalid("from と to は日付を指定してください（最長366日）")
	}
	return start, end, nil
}

func selectedCodes(c *fiber.Ctx, db *gorm.DB, userID uint) ([]string, error) {
	record, err := electiveplan.Load(db.WithContext(c.UserContext()), userID)
	if err != nil {
		return nil, err
	}
	var selection struct {
		Electives   []string            `json:"electives"`
		Preferences map[string][]string `json:"preferences"`
	}
	if err := json.Unmarshal([]byte(record.Selection), &selection); err != nil {
		return nil, err
	}
	codes := append([]string{}, selection.Electives...)
	for _, preferences := range selection.Preferences {
		for _, code := range preferences {
			if code != "" {
				codes = append(codes, code)
			}
		}
	}
	slices.Sort(codes)
	return slices.Compact(codes), nil
}

type catalogLink struct {
	AcademicYear int    `json:"academicYear"`
	CourseCode   string `json:"courseCode"`
}

type destination struct {
	TermID       string `json:"termId"`
	CourseID     string `json:"courseId"`
	CohortID     string `json:"cohortId,omitempty"`
	SubjectID    uint   `json:"subjectId,omitempty"`
	CourseCode   string `json:"courseCode,omitempty"`
	AcademicYear int    `json:"academicYear"`
}

func (h *HTTP) links(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	ctx := c.UserContext()
	summaries, err := h.list(ctx)
	if err != nil {
		return err
	}
	documents, err := h.publications(ctx, summaries)
	if err != nil {
		return err
	}
	identities, err := loadSubjectLinks(ctx, h.db, documents)
	if err != nil {
		return err
	}
	subjects := []uint{}
	catalog := []catalogLink{}
	destinations := []destination{}
	seenSubjects := map[uint]bool{}
	seenCodes := map[catalogLink]bool{}
	for _, publication := range documents {
		term := publication.Term
		for _, course := range courseCohorts(term) {
			course = identities.enrich(term.AcademicYear, course)
			if course.SubjectID == 0 && course.CourseCode == "" {
				continue
			}
			if course.SubjectID != 0 && !seenSubjects[course.SubjectID] {
				subjects = append(subjects, course.SubjectID)
				seenSubjects[course.SubjectID] = true
			}
			link := catalogLink{AcademicYear: term.AcademicYear, CourseCode: course.CourseCode}
			if course.CourseCode != "" && !seenCodes[link] {
				catalog = append(catalog, link)
				seenCodes[link] = true
			}
			item := destination{
				TermID: term.ID, CourseID: course.ID, SubjectID: course.SubjectID,
				CourseCode: course.CourseCode, AcademicYear: term.AcademicYear,
			}
			if len(course.CohortIDs) > 0 {
				item.CohortID = course.CohortIDs[0]
			}
			destinations = append(destinations, item)
		}
	}
	return c.JSON(fiber.Map{"subjects": subjects, "courses": catalog, "destinations": destinations})
}

func (h *HTTP) calendar(c *fiber.Ctx) error {
	cohortID := c.Params("cohort")
	if !validID.MatchString(cohortID) {
		return fiber.ErrNotFound
	}
	ctx := c.UserContext()
	summaries, err := h.list(ctx)
	if err != nil {
		return err
	}
	years := make(map[int]bool)
	for _, summary := range summaries {
		if _, found := findCohort(summary.Cohorts, cohortID); found {
			years[summary.AcademicYear] = true
		}
	}
	if len(years) == 0 {
		return fiber.ErrNotFound
	}
	summaries = slices.DeleteFunc(summaries, func(summary TermSummary) bool { return !years[summary.AcademicYear] })
	documents, err := h.publications(ctx, summaries)
	if err != nil {
		return err
	}
	c.Set(fiber.HeaderContentType, "text/calendar; charset=utf-8")
	c.Set(fiber.HeaderCacheControl, "public, max-age=300")
	return c.SendString(BuildICalendar(documents, cohortID))
}

func httpError(err error) error {
	switch {
	case errors.Is(err, ErrInvalid):
		return fiber.NewError(fiber.StatusBadRequest, err.Error())
	case errors.Is(err, ErrNotFound):
		return fiber.NewError(fiber.StatusNotFound, "時間表の学期が見つかりません")
	case errors.Is(err, ErrConflict):
		return fiber.NewError(fiber.StatusConflict, "この学期は更新されています。再読み込みして変更内容を確認してください")
	default:
		return err
	}
}
