package academics

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/go-sql-driver/mysql"
	"gorm.io/gorm"
)

var (
	ErrNotFound = errors.New("academic term not found")
	ErrConflict = errors.New("academic term has changed")
)

type Store struct {
	db *gorm.DB
}

func NewStore(db *gorm.DB) *Store {
	return &Store{db: db}
}

type termRow struct {
	ID        string
	Document  string
	Revision  int
	UpdatedAt time.Time
}

func (row termRow) publication() (Publication, error) {
	publication := Publication{Revision: row.Revision, UpdatedAt: row.UpdatedAt.UTC()}
	if err := json.Unmarshal([]byte(row.Document), &publication.Term); err != nil {
		return Publication{}, fmt.Errorf("decode academic term %s: %w", row.ID, err)
	}
	return publication, nil
}

func (s *Store) List(ctx context.Context) ([]TermSummary, error) {
	var rows []struct {
		ID           string
		AcademicYear int
		Name         string
		StartsOn     time.Time
		EndsOn       time.Time
		Cohorts      string
		Revision     int
	}
	err := s.db.WithContext(ctx).Table("academic_terms").
		Select("id, academic_year, name, starts_on, ends_on, JSON_EXTRACT(document, '$.cohorts') AS cohorts, revision").
		Order("starts_on DESC, id ASC").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	terms := make([]TermSummary, 0, len(rows))
	for _, row := range rows {
		var cohorts []Cohort
		if err := json.Unmarshal([]byte(row.Cohorts), &cohorts); err != nil {
			return nil, fmt.Errorf("decode academic cohorts for %s: %w", row.ID, err)
		}
		terms = append(terms, TermSummary{
			ID: row.ID, AcademicYear: row.AcademicYear, Name: row.Name,
			StartsOn: row.StartsOn.Format(time.DateOnly), EndsOn: row.EndsOn.Format(time.DateOnly),
			Cohorts: cohorts, Revision: row.Revision,
		})
	}
	return terms, nil
}

func (s *Store) Get(ctx context.Context, id string) (Publication, error) {
	var row termRow
	result := s.db.WithContext(ctx).Table("academic_terms").Select("id, document, revision, updated_at").
		Find(&row, "id = ?", id)
	if result.Error != nil {
		return Publication{}, result.Error
	}
	if result.RowsAffected == 0 {
		return Publication{}, ErrNotFound
	}
	return row.publication()
}

// ListPublications reads the requested terms in a single query. Unknown IDs are omitted.
func (s *Store) ListPublications(ctx context.Context, ids []string) ([]Publication, error) {
	if len(ids) == 0 {
		return []Publication{}, nil
	}
	var rows []termRow
	err := s.db.WithContext(ctx).Table("academic_terms").Select("id, document, revision, updated_at").
		Where("id IN ?", ids).Order("starts_on DESC, id ASC").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	publications := make([]Publication, 0, len(rows))
	for _, row := range rows {
		publication, err := row.publication()
		if err != nil {
			return nil, err
		}
		publications = append(publications, publication)
	}
	return publications, nil
}

// Save publishes the entire document and its metadata in one statement.
// Revision zero creates a new term. Later writes must match the current revision.
func (s *Store) Save(ctx context.Context, term Term, revision int) (Publication, error) {
	if revision < 0 || revision >= math.MaxInt32 {
		return Publication{}, fmt.Errorf("%w: revision is out of range", ErrInvalid)
	}
	if err := term.Validate(); err != nil {
		return Publication{}, err
	}
	document, err := json.Marshal(term)
	if err != nil {
		return Publication{}, err
	}
	publication := Publication{
		Term: term, Revision: revision + 1, UpdatedAt: time.Now().UTC().Truncate(time.Microsecond),
	}
	db := s.db.WithContext(ctx)
	if revision == 0 {
		err = db.Exec(`INSERT INTO academic_terms
			(id, academic_year, name, starts_on, ends_on, revision, document, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, term.ID, term.AcademicYear, term.Name, term.StartsOn,
			term.EndsOn, publication.Revision, string(document), publication.UpdatedAt).Error
		var duplicate *mysql.MySQLError
		if errors.Is(err, gorm.ErrDuplicatedKey) || (errors.As(err, &duplicate) && duplicate.Number == 1062) {
			return Publication{}, ErrConflict
		}
		if err != nil {
			return Publication{}, err
		}
		return publication, nil
	}
	result := db.Exec(`UPDATE academic_terms
		SET academic_year = ?, name = ?, starts_on = ?, ends_on = ?, revision = ?, document = ?, updated_at = ?
		WHERE id = ? AND revision = ?`, term.AcademicYear, term.Name, term.StartsOn, term.EndsOn,
		publication.Revision, string(document), publication.UpdatedAt, term.ID, revision)
	if result.Error != nil {
		return Publication{}, result.Error
	}
	if result.RowsAffected == 0 {
		return Publication{}, ErrConflict
	}
	return publication, nil
}
