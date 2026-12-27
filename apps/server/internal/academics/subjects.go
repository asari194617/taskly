package academics

import (
	"context"

	"gorm.io/gorm"
)

type subjectRef struct {
	ID           uint
	AcademicYear *int
	CourseCode   *string
	IsElective   bool
}

type catalogCode struct {
	year int
	code string
}

type subjectLinks struct {
	byID   map[uint]subjectRef
	byCode map[catalogCode]subjectRef
}

func loadSubjectLinks(ctx context.Context, db *gorm.DB, documents []Publication) (subjectLinks, error) {
	years := make(map[int]bool)
	explicit := make(map[uint]bool)
	for _, publication := range documents {
		for _, course := range publication.Term.Courses {
			if course.SubjectID != 0 {
				explicit[course.SubjectID] = true
			}
			if course.CourseCode != "" {
				years[publication.Term.AcademicYear] = true
			}
		}
	}
	links := subjectLinks{byID: make(map[uint]subjectRef), byCode: make(map[catalogCode]subjectRef)}
	if len(years) == 0 && len(explicit) == 0 {
		return links, nil
	}
	yearIDs := make([]int, 0, len(years))
	for year := range years {
		yearIDs = append(yearIDs, year)
	}
	subjectIDs := make([]uint, 0, len(explicit))
	for id := range explicit {
		subjectIDs = append(subjectIDs, id)
	}
	var subjects []subjectRef
	err := db.WithContext(ctx).Table("subjects").Select("id, academic_year, course_code, is_elective").
		Where("(academic_year IN ? AND course_code IS NOT NULL) OR id IN ?", yearIDs, subjectIDs).
		Scan(&subjects).Error
	if err != nil {
		return links, err
	}
	for _, subject := range subjects {
		links.byID[subject.ID] = subject
		if subject.AcademicYear != nil && subject.CourseCode != nil {
			links.byCode[catalogCode{*subject.AcademicYear, *subject.CourseCode}] = subject
		}
	}
	return links, nil
}

func (links subjectLinks) resolve(year int, course Course) subjectRef {
	if course.SubjectID == 0 {
		return links.byCode[catalogCode{year, course.CourseCode}]
	}
	subject := links.byID[course.SubjectID]
	if (subject.AcademicYear != nil && *subject.AcademicYear != year) ||
		(subject.CourseCode != nil && course.CourseCode != "" && *subject.CourseCode != course.CourseCode) {
		return subjectRef{}
	}
	return subject
}

func (links subjectLinks) enrich(year int, course Course) Course {
	subject := links.resolve(year, course)
	course.SubjectID = subject.ID
	course.Elective = course.Elective || subject.IsElective
	if course.CourseCode == "" && subject.CourseCode != nil {
		course.CourseCode = *subject.CourseCode
	}
	return course
}
