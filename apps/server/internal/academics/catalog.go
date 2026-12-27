package academics

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"slices"
	"sort"
	"sync"
	"time"
)

// Bundled publications provide the starting timetable on an empty installation.
//
//go:embed data
var bundledData embed.FS

var baseline = sync.OnceValues(readBaseline)

func readBaseline() (map[string]Publication, error) {
	paths, err := fs.Glob(bundledData, "data/*.json")
	if err != nil {
		return nil, err
	}
	items := make(map[string]Publication, len(paths))
	for _, path := range paths {
		body, err := bundledData.ReadFile(path)
		if err != nil {
			return nil, err
		}
		var term Term
		if err := json.Unmarshal(body, &term); err != nil {
			return nil, fmt.Errorf("decode %s: %w", path, err)
		}
		if err := term.Validate(); err != nil {
			return nil, fmt.Errorf("validate %s: %w", path, err)
		}
		if _, duplicate := items[term.ID]; duplicate {
			return nil, fmt.Errorf("duplicate bundled academic ID %s", term.ID)
		}
		stamp := time.Date(term.AcademicYear, time.April, 1, 0, 0, 0, 0, jst)
		items[term.ID] = Publication{Term: term, UpdatedAt: stamp.UTC()}
	}
	return items, nil
}

func (s *Store) listPublished(ctx context.Context) ([]TermSummary, error) {
	bundled, err := baseline()
	if err != nil {
		return nil, err
	}
	terms, err := s.List(ctx)
	if err != nil {
		return nil, err
	}
	published := make(map[string]bool, len(terms))
	for _, summary := range terms {
		published[summary.ID] = true
	}
	for id, publication := range bundled {
		if !published[id] {
			terms = append(terms, publication.Summary())
		}
	}
	sort.Slice(terms, func(i, j int) bool {
		if terms[i].StartsOn == terms[j].StartsOn {
			return terms[i].ID < terms[j].ID
		}
		return terms[i].StartsOn > terms[j].StartsOn
	})
	return terms, nil
}

func (s *Store) publishedDocuments(ctx context.Context, summaries []TermSummary) ([]Publication, error) {
	bundled, err := baseline()
	if err != nil {
		return nil, err
	}
	out := make([]Publication, 0, len(summaries))
	ids := make([]string, 0, len(summaries))
	for _, summary := range summaries {
		if summary.Revision == 0 {
			out = append(out, bundled[summary.ID])
		}
		// A bundled publication can have been updated since we read the term list.
		ids = append(ids, summary.ID)
	}
	stored, err := s.ListPublications(ctx, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]Publication, len(summaries))
	for _, publication := range out {
		byID[publication.Term.ID] = publication
	}
	for _, publication := range stored {
		byID[publication.Term.ID] = publication
	}
	out = out[:0]
	for _, summary := range summaries {
		if publication, ok := byID[summary.ID]; ok {
			out = append(out, publication)
		}
	}
	return out, nil
}

func findCohort(cohorts []Cohort, id string) (Cohort, bool) {
	i := slices.IndexFunc(cohorts, func(cohort Cohort) bool { return cohort.ID == id })
	if i < 0 {
		return Cohort{}, false
	}
	return cohorts[i], true
}

func documentsForYear(summaries []TermSummary, year int) []TermSummary {
	return slices.DeleteFunc(slices.Clone(summaries), func(summary TermSummary) bool {
		return summary.AcademicYear != year
	})
}

func courseCohorts(term Term) []Course {
	courses := append([]Course{}, term.Courses...)
	index := make(map[string]int, len(courses))
	for i := range courses {
		index[courses[i].ID] = i
		courses[i].CohortIDs = slices.Clone(courses[i].CohortIDs)
	}
	for _, lesson := range term.Lessons {
		course := &courses[index[lesson.CourseID]]
		if !slices.Contains(course.CohortIDs, lesson.CohortID) {
			course.CohortIDs = append(course.CohortIDs, lesson.CohortID)
		}
	}
	for i := range courses {
		slices.Sort(courses[i].CohortIDs)
	}
	return courses
}
