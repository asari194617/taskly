package academics

import (
	"context"
	"slices"

	"gorm.io/gorm"
)

// CohortPublished reports whether the cohort appears in any published timetable.
func CohortPublished(ctx context.Context, db *gorm.DB, cohortID string) (bool, error) {
	if !validID.MatchString(cohortID) {
		return false, nil
	}
	terms, err := NewStore(db).listPublished(ctx)
	if err != nil {
		return false, err
	}
	return slices.ContainsFunc(terms, func(term TermSummary) bool {
		_, found := findCohort(term.Cohorts, cohortID)
		return found
	}), nil
}

// BuildTimetableFeed returns only the published lessons for a single cohort.
func BuildTimetableFeed(ctx context.Context, db *gorm.DB, cohortID string) (string, error) {
	if !validID.MatchString(cohortID) {
		return "", ErrNotFound
	}
	store := NewStore(db)
	terms, err := store.listPublished(ctx)
	if err != nil {
		return "", err
	}
	terms = slices.DeleteFunc(terms, func(term TermSummary) bool {
		_, found := findCohort(term.Cohorts, cohortID)
		return !found
	})
	documents, err := store.publishedDocuments(ctx, terms)
	if err != nil {
		return "", err
	}
	body, found := buildTimetableICalendar(documents, cohortID)
	if !found {
		return "", ErrNotFound
	}
	return body, nil
}

// BuildSchoolEventsFeed returns the school-wide calendar of published events.
func BuildSchoolEventsFeed(ctx context.Context, db *gorm.DB) (string, error) {
	store := NewStore(db)
	terms, err := store.listPublished(ctx)
	if err != nil {
		return "", err
	}
	documents, err := store.publishedDocuments(ctx, terms)
	if err != nil {
		return "", err
	}
	return buildSchoolEventsICalendar(documents), nil
}
