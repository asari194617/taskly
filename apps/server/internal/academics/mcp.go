package academics

import (
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/electiveplan"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	"github.com/gofiber/fiber/v2"
	"golang.org/x/text/unicode/norm"
)

const defaultMCPCohort = "ec4"

type mcpCourse struct {
	Course
	TermID         string `json:"termId"`
	TermName       string `json:"termName"`
	AcademicYear   int    `json:"academicYear"`
	URL            string `json:"url"`
	AssignmentsURL string `json:"assignmentsUrl,omitempty"`
}

type mcpTimetableView struct {
	Term                TermSummary   `json:"term"`
	Cohort              Cohort        `json:"cohort"`
	From                string        `json:"from"`
	To                  string        `json:"to"`
	Occurrences         []Occurrence  `json:"occurrences"`
	Courses             []mcpCourse   `json:"courses"`
	Events              []SchoolEvent `json:"events"`
	DayRules            []DayRule     `json:"dayRules"`
	SelectedCourseCodes []string      `json:"selectedCourseCodes"`
	URL                 string        `json:"url"`
}

func (h *HTTP) mcpTimetable(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	termID, cohortID, err := mcpAcademicIDs(c)
	if err != nil {
		return httpError(err)
	}
	from, to, err := mcpDateRange(c.Query("from"), c.Query("to"), 31)
	if err != nil {
		return httpError(err)
	}
	ctx := c.UserContext()
	summaries, err := h.store.listPublished(ctx)
	if err != nil {
		return err
	}
	current := time.Now().In(jst)
	reference := current
	if !from.IsZero() {
		reference = from
	}
	summary, cohort, err := mcpTimetableSelection(summaries, termID, cohortID, dateBound(reference))
	if err != nil {
		return httpError(err)
	}
	if from.IsZero() {
		from, to, err = requestedRange("", "", summary, current)
		if err != nil {
			return httpError(err)
		}
	}
	documents, err := h.store.publishedDocuments(ctx, documentsForYear(summaries, summary.AcademicYear))
	if err != nil {
		return err
	}
	index := slices.IndexFunc(documents, func(p Publication) bool { return p.Term.ID == summary.ID })
	if index < 0 {
		return httpError(ErrNotFound)
	}
	publication := documents[index]
	term := publication.Term
	termStart, _ := parseDate(term.StartsOn)
	termEnd, _ := parseDate(term.EndsOn)
	if from.Before(termStart) {
		from = termStart
	}
	if to.After(termEnd) {
		to = termEnd
	}
	if from.After(to) {
		return httpError(invalid("the date range does not overlap the selected term"))
	}
	cohort, found := findCohort(term.Cohorts, cohort.ID)
	if !found {
		return fiber.NewError(fiber.StatusNotFound, "cohort not found in the selected term")
	}
	occurrences := Occurrences(term, cohort.ID, from, to)
	courseIDs := make(map[string]bool, len(occurrences))
	for _, occurrence := range occurrences {
		courseIDs[occurrence.CourseID] = true
	}
	courses := []mcpCourse{}
	if len(courseIDs) != 0 {
		subjects, err := loadSubjectLinks(ctx, h.db, []Publication{publication})
		if err != nil {
			return err
		}
		for _, course := range courseCohorts(term) {
			if courseIDs[course.ID] {
				courses = append(courses, newMCPCourse(term, subjects.enrich(term.AcademicYear, course), cohort.ID, dateBound(from)))
			}
		}
	}
	selected := []string{}
	if term.AcademicYear == electiveplan.AcademicYear && cohort.ID == "ec5" {
		user := c.Locals("user").(*domain.User)
		selected, err = selectedCodes(c, h.db, user.ID)
		if err != nil {
			return err
		}
	}
	return c.JSON(mcpTimetableView{
		Term: publication.Summary(), Cohort: cohort, From: dateBound(from), To: dateBound(to),
		Occurrences: occurrences, Courses: courses, Events: relevantEvents(documents, cohort.ID, from, to),
		DayRules: mcpDayRules(term.DayRules, cohort.ID, dateBound(from), dateBound(to)), SelectedCourseCodes: selected,
		URL: mcpTimetableURL(term.ID, cohort.ID, "", dateBound(from)),
	})
}

// Like the Web timetable, prefer the requested cohort, or EC4 if none was
// specified. Published summaries are ordered by newest start date first.
func mcpTimetableSelection(summaries []TermSummary, termID, cohortID, day string) (TermSummary, Cohort, error) {
	if termID != "" {
		index := slices.IndexFunc(summaries, func(term TermSummary) bool { return term.ID == termID })
		if index < 0 {
			return TermSummary{}, Cohort{}, ErrNotFound
		}
		summaries = summaries[index : index+1]
	}
	preferred := cohortID
	if preferred == "" {
		preferred = defaultMCPCohort
	}
	matching := filterMCPCohort(summaries, preferred)
	if len(matching) != 0 {
		summaries = matching
	} else if cohortID != "" {
		return TermSummary{}, Cohort{}, fiber.NewError(fiber.StatusNotFound, "cohort not published for the requested term")
	}
	term := mcpTermOnDate(summaries, day)
	if len(term.Cohorts) == 0 {
		return TermSummary{}, Cohort{}, ErrNotFound
	}
	if cohort, found := findCohort(term.Cohorts, preferred); found {
		return term, cohort, nil
	}
	return term, term.Cohorts[0], nil
}

func mcpTermOnDate(summaries []TermSummary, day string) TermSummary {
	var upcoming, past TermSummary
	for _, term := range summaries {
		switch {
		case term.StartsOn > day:
			if upcoming.ID == "" || term.StartsOn < upcoming.StartsOn {
				upcoming = term
			}
		case day <= term.EndsOn:
			return term
		case term.EndsOn > past.EndsOn:
			past = term
		}
	}
	if upcoming.ID != "" {
		return upcoming
	}
	return past
}

func mcpDayRules(rules []DayRule, cohortID, from, to string) []DayRule {
	byDate := make(map[string]DayRule)
	for _, rule := range rules {
		if rule.Date >= from && rule.Date <= to && (rule.CohortID == cohortID || (rule.CohortID == "" && byDate[rule.Date].CohortID == "")) {
			byDate[rule.Date] = rule
		}
	}
	result := make([]DayRule, 0, len(byDate))
	for _, rule := range byDate {
		result = append(result, rule)
	}
	slices.SortFunc(result, func(a, b DayRule) int { return strings.Compare(a.Date, b.Date) })
	return result
}

func (h *HTTP) mcpCourses(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	termID, cohortID, err := mcpAcademicIDs(c)
	if err != nil {
		return httpError(err)
	}
	limit, offset, err := mcpPageQuery(c)
	if err != nil {
		return httpError(err)
	}
	var subjectID uint64
	if input := c.Query("subject_id"); input != "" {
		subjectID, err = strconv.ParseUint(input, 10, strconv.IntSize)
		if err != nil || subjectID == 0 {
			return httpError(invalid("subject_id must be a positive integer"))
		}
	}
	search := strings.TrimSpace(c.Query("search"))
	if !optionalText(search, 256) {
		return httpError(invalid("search must be at most 256 characters"))
	}
	words := strings.Fields(normalizeMCPCourseText(search))
	ctx := c.UserContext()
	summaries, err := h.store.listPublished(ctx)
	if err != nil {
		return err
	}
	if termID != "" {
		index := slices.IndexFunc(summaries, func(term TermSummary) bool { return term.ID == termID })
		if index < 0 {
			return httpError(ErrNotFound)
		}
		summaries = summaries[index : index+1]
	}
	if cohortID != "" {
		summaries = filterMCPCohort(summaries, cohortID)
		if len(summaries) == 0 {
			return fiber.NewError(fiber.StatusNotFound, "cohort not published for the requested term")
		}
	}
	documents, err := h.store.publishedDocuments(ctx, summaries)
	if err != nil {
		return err
	}
	identities, err := loadSubjectLinks(ctx, h.db, documents)
	if err != nil {
		return err
	}
	items := []mcpCourse{}
	skipped := 0
	for _, publication := range documents {
		term := publication.Term
		for _, course := range courseCohorts(term) {
			if cohortID != "" && !slices.Contains(course.CohortIDs, cohortID) {
				continue
			}
			course = identities.enrich(term.AcademicYear, course)
			if (subjectID != 0 && course.SubjectID != uint(subjectID)) || !mcpCourseMatches(course, words) {
				continue
			}
			if skipped < offset {
				skipped++
				continue
			}
			if len(items) == limit {
				return c.JSON(mcpPage[mcpCourse]{Items: items, NextOffset: offset + len(items)})
			}
			items = append(items, newMCPCourse(term, course, cohortID, ""))
		}
	}
	return c.JSON(mcpPage[mcpCourse]{Items: items})
}

func mcpCourseMatches(course Course, words []string) bool {
	if len(words) == 0 {
		return true
	}
	fields := []string{course.Name, course.CourseCode}
	fields = append(fields, course.Aliases...)
	fields = append(fields, course.Instructors...)
	haystack := normalizeMCPCourseText(strings.Join(fields, " "))
	for _, word := range words {
		if !strings.Contains(haystack, word) {
			return false
		}
	}
	return true
}

func normalizeMCPCourseText(value string) string {
	return strings.ToLower(norm.NFKC.String(value))
}

func newMCPCourse(term Term, course Course, cohortID, day string) mcpCourse {
	if cohortID == "" && len(course.CohortIDs) != 0 {
		cohortID = course.CohortIDs[0]
	}
	entry := mcpCourse{
		Course: course, TermID: term.ID, TermName: term.Name, AcademicYear: term.AcademicYear,
		URL: mcpTimetableURL(term.ID, cohortID, course.ID, day),
	}
	if course.SubjectID != 0 {
		entry.AssignmentsURL = mcpWebURL("/home", url.Values{"subject_id": {strconv.FormatUint(uint64(course.SubjectID), 10)}})
	}
	return entry
}

func (h *HTTP) mcpEvents(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	cohortID := c.Query("cohort_id")
	if cohortID != "" && !validID.MatchString(cohortID) {
		return httpError(invalid("invalid cohort_id"))
	}
	limit, offset, err := mcpPageQuery(c)
	if err != nil {
		return httpError(err)
	}
	from, to, err := mcpDateRange(c.Query("from"), c.Query("to"), 366)
	if err != nil {
		return httpError(err)
	}
	if from.IsZero() {
		now := time.Now().In(jst)
		from = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, jst)
		to = from.AddDate(0, 1, -1)
	}
	ctx := c.UserContext()
	summaries, err := h.store.listPublished(ctx)
	if err != nil {
		return err
	}
	if cohortID != "" && len(filterMCPCohort(summaries, cohortID)) == 0 {
		return fiber.NewError(fiber.StatusNotFound, "cohort not published")
	}
	firstYear, lastYear := mcpFiscalYear(from), mcpFiscalYear(to)
	summaries = slices.DeleteFunc(summaries, func(summary TermSummary) bool {
		return summary.AcademicYear < firstYear || summary.AcademicYear > lastYear
	})
	documents, err := h.store.publishedDocuments(ctx, summaries)
	if err != nil {
		return err
	}
	events := mcpSchoolEvents(documents, cohortID, from, to)
	start := min(offset, len(events))
	end := start + min(limit, len(events)-start)
	page := mcpPage[SchoolEvent]{Items: events[start:end]}
	if end < len(events) {
		page.NextOffset = end
	}
	return c.JSON(struct {
		mcpPage[SchoolEvent]
		From string `json:"from"`
		To   string `json:"to"`
	}{
		mcpPage: page, From: dateBound(from), To: dateBound(to),
	})
}

func mcpSchoolEvents(documents []Publication, cohortID string, from, to time.Time) []SchoolEvent {
	var published []schoolEventPublication
	if cohortID == "" {
		published = annualSchoolEvents(documents)
	} else {
		published = publishedSchoolEvents(documents, cohortID, from, to)
	}
	events := make([]SchoolEvent, 0, len(published))
	start, end := dateBound(from), dateBound(to)
	for _, entry := range published {
		if entry.EndsOn < start || entry.StartsOn > end {
			continue
		}
		event := entry.SchoolEvent
		event.ID = entry.feedID
		if cohortID == "" {
			// An entry may represent one or more deduplicated cohort copies.
			event.CohortID = ""
		}
		events = append(events, event)
	}
	return events
}

func (h *HTTP) mcpICalSettings(c *fiber.Ctx) error {
	c.Set(fiber.HeaderCacheControl, "no-store")
	kind, cohortID := c.Query("kind"), c.Query("cohort_id")
	switch kind {
	case "tasks", "events":
		if cohortID != "" {
			return httpError(invalid("cohort_id is only available for timetable"))
		}
	case "timetable":
		if cohortID != "" {
			found, err := CohortPublished(c.UserContext(), h.db, cohortID)
			if err != nil {
				return err
			}
			if !found {
				return fiber.NewError(fiber.StatusNotFound, "cohort not published")
			}
		}
	default:
		return httpError(invalid("kind must be tasks, timetable or events"))
	}
	query := url.Values{"kind": {kind}}
	if cohortID != "" {
		query.Set("cohort", cohortID)
	}
	return c.JSON(struct {
		Kind     string `json:"kind"`
		CohortID string `json:"cohortId,omitempty"`
		URL      string `json:"url"`
	}{Kind: kind, CohortID: cohortID, URL: mcpWebURL("/settings/ical/", query)})
}

func filterMCPCohort(summaries []TermSummary, cohortID string) []TermSummary {
	return slices.DeleteFunc(slices.Clone(summaries), func(summary TermSummary) bool {
		_, found := findCohort(summary.Cohorts, cohortID)
		return !found
	})
}

func mcpAcademicIDs(c *fiber.Ctx) (termID, cohortID string, err error) {
	termID, cohortID = c.Query("term_id"), c.Query("cohort_id")
	if (termID != "" && !validID.MatchString(termID)) || (cohortID != "" && !validID.MatchString(cohortID)) {
		return "", "", invalid("invalid term_id or cohort_id")
	}
	return termID, cohortID, nil
}

func mcpDateRange(from, to string, days int) (time.Time, time.Time, error) {
	if from == "" && to == "" {
		return time.Time{}, time.Time{}, nil
	}
	from = firstNonEmpty(from, to)
	to = firstNonEmpty(to, from)
	start, startErr := parseDate(from)
	end, endErr := parseDate(to)
	if startErr != nil || endErr != nil || end.Before(start) || end.After(start.AddDate(0, 0, days-1)) {
		return time.Time{}, time.Time{}, invalid("from and to must be YYYY-MM-DD dates within %d days", days)
	}
	return start, end, nil
}

func mcpFiscalYear(date time.Time) int {
	if date.Month() < time.April {
		return date.Year() - 1
	}
	return date.Year()
}

type mcpPage[T any] struct {
	Items      []T `json:"items"`
	NextOffset int `json:"nextOffset,omitempty"`
}

func mcpPageQuery(c *fiber.Ctx) (limit, offset int, err error) {
	limit, err = strconv.Atoi(c.Query("limit", "20"))
	if err != nil || limit < 1 || limit > 50 {
		return 0, 0, invalid("limit must be between 1 and 50")
	}
	offset, err = strconv.Atoi(c.Query("offset", "0"))
	if err != nil || offset < 0 {
		return 0, 0, invalid("offset must be a non-negative integer")
	}
	return limit, offset, nil
}

func mcpTimetableURL(termID, cohortID, courseID, day string) string {
	query := url.Values{"term": {termID}}
	if cohortID != "" {
		query.Set("cohort", cohortID)
	}
	if courseID != "" {
		query.Set("course", courseID)
	}
	if day != "" {
		query.Set("week", day)
	}
	return mcpWebURL("/timetable/", query)
}

func mcpWebURL(path string, query url.Values) string {
	base, err := url.Parse(strings.TrimSpace(utils.Env("WEB_URL", "")))
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Hostname() == "" || base.User != nil {
		base = &url.URL{Scheme: "https", Host: "taskly.iy0306.com"}
	}
	return base.ResolveReference(&url.URL{Path: path, RawQuery: query.Encode()}).String()
}
