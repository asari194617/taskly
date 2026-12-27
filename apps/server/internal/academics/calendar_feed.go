package academics

import (
	"context"
	"slices"

	"gorm.io/gorm"
)

// timetableFeedCohort follows the 2026 Ec4 students through graduation.
func timetableFeedCohort(academicYear int, legacyCohortID string) string {
	if legacyCohortID != "" {
		return legacyCohortID
	}
	switch academicYear {
	case 2026:
		return "ec4"
	case 2027:
		return "ec5"
	default:
		return ""
	}
}

// BuildTimetableFeed follows Taskly's students unless an older URL pinned a class.
func BuildTimetableFeed(ctx context.Context, db *gorm.DB, legacyCohortID string) (string, error) {
	if legacyCohortID != "" && !validID.MatchString(legacyCohortID) {
		return "", ErrNotFound
	}
	store := NewStore(db)
	terms, err := store.listPublished(ctx)
	if err != nil {
		return "", err
	}
	terms = slices.DeleteFunc(terms, func(term TermSummary) bool {
		_, found := findCohort(term.Cohorts, timetableFeedCohort(term.AcademicYear, legacyCohortID))
		return !found
	})
	documents, err := store.publishedDocuments(ctx, terms)
	if err != nil {
		return "", err
	}
	body, found := buildTimetableICalendar(documents, legacyCohortID)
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
