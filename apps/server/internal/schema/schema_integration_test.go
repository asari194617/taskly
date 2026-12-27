package schema_test

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/academics"
	"github.com/asari194617/taskly/apps/server/internal/legal"
	"github.com/asari194617/taskly/apps/server/internal/tasklist"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	"github.com/go-sql-driver/mysql"
	gormMySQL "gorm.io/driver/mysql"
	"gorm.io/gorm"
)

// CI runs this after Atlas applies schema.sql to a disposable MySQL 8.4 database.
func TestDeclarativeSchema(t *testing.T) {
	if os.Getenv("TEST_SCHEMA_DB") != "1" {
		t.Skip("requires a disposable MySQL 8.4 database")
	}
	ctx := context.Background()
	config := mysql.NewConfig()
	config.ParseTime = true
	config.User = os.Getenv("MYSQL_USER")
	config.Passwd = os.Getenv("MYSQL_PASSWORD")
	config.Net = "tcp"
	config.Addr = os.Getenv("DB_HOST") + ":" + os.Getenv("DB_PORT")
	config.DBName = os.Getenv("MYSQL_DATABASE")
	db, err := sql.Open("mysql", config.FormatDSN())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var tables int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()`).Scan(&tables); err != nil {
		t.Fatal(err)
	}
	if tables != 40 {
		t.Fatalf("expected 40 application tables, got %d", tables)
	}

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	user, err := tx.ExecContext(ctx, `INSERT INTO users(email) VALUES ('schema-smoke@example.test')`)
	if err != nil {
		t.Fatal(err)
	}
	userID, _ := user.LastInsertId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO policy_consents(user_id, terms_version, privacy_version, security_version, display_language, accepted_at)
		VALUES (?, ?, ?, ?, 'ja', NOW(6))`, userID, legal.Version, legal.Version, legal.Version); err != nil {
		t.Fatal(err)
	}
	subject, err := tx.ExecContext(ctx, `INSERT INTO subjects(name_ja) VALUES ('Atlas schema validation')`)
	if err != nil {
		t.Fatal(err)
	}
	subjectID, _ := subject.LastInsertId()
	task, err := tx.ExecContext(ctx, `INSERT INTO tasks(added_user_id, title, subject_id, deadline) VALUES (?, 'smoke', ?, '2026-10-01')`, userID, subjectID)
	if err != nil {
		t.Fatal(err)
	}
	taskID, _ := task.LastInsertId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO tasks_users_completions(user_id, task_id) VALUES (?, ?)`, userID, taskID); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO notification_deliveries(delivery_key, channel, user_id, status) VALUES ('schema-smoke', 'email', ?, 'sending')`, userID); err != nil {
		t.Fatal(err)
	}
	electiveUser, err := tx.ExecContext(ctx, `INSERT INTO users(email) VALUES ('electives-schema@example.test')`)
	if err != nil {
		t.Fatal(err)
	}
	electiveUserID, _ := electiveUser.LastInsertId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO fifth_year_elective_plans(user_id, academic_year, revision, selection) VALUES (?,2027,1,?)`,
		electiveUserID, `{"preferences":{},"electives":["14-0121"]}`); err != nil {
		t.Fatal(err)
	}
	var course string
	if err := tx.QueryRowContext(ctx, `SELECT JSON_UNQUOTE(JSON_EXTRACT(selection,'$.electives[0]')) FROM fifth_year_elective_plans WHERE user_id=? AND academic_year=2027`,
		electiveUserID).Scan(&course); err != nil || course != "14-0121" {
		t.Fatalf("stored elective = %q, %v", course, err)
	}
	t.Run("enrolled electives", func(t *testing.T) { checkEnrolledElectives(t, tx, uint(electiveUserID), uint(userID)) })
	t.Run("academic term revisions", func(t *testing.T) { checkAcademicTerms(t, tx) })
	if _, err := tx.ExecContext(ctx, `DELETE FROM users WHERE id = ?`, electiveUserID); err != nil {
		t.Fatal(err)
	}
	var remains int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM fifth_year_elective_plans WHERE user_id = ?`,
		electiveUserID).Scan(&remains); err != nil || remains != 0 {
		t.Fatalf("plans after account erasure = %d, %v", remains, err)
	}
	if err := tx.Rollback(); err != nil {
		t.Fatal(err)
	}

	if os.Getenv("TEST_API_SMOKE") == "1" {
		user, err := db.ExecContext(ctx, `INSERT INTO users(email) VALUES ('atlas-api@example.test')`)
		if err != nil {
			t.Fatal(err)
		}
		userID, _ := user.LastInsertId()
		if _, err := db.ExecContext(ctx, `INSERT INTO policy_consents(user_id, terms_version, privacy_version, security_version, display_language, accepted_at)
			VALUES (?, ?, ?, ?, 'ja', NOW(6))`, userID, legal.Version, legal.Version, legal.Version); err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `INSERT INTO subjects(id, name_ja) VALUES (359, 'API smoke')`); err != nil {
			t.Fatal(err)
		}
		hash := sha256.Sum256([]byte("taskly-baseline-ci-key"))
		if _, err := db.ExecContext(ctx, `INSERT INTO api_keys(user_id, hashed_token) VALUES (?, ?)`, userID, hex.EncodeToString(hash[:])); err != nil {
			t.Fatal(err)
		}
	}
}

func checkAcademicTerms(t *testing.T, tx *sql.Tx) {
	t.Helper()
	ctx := context.Background()
	db, err := gorm.Open(gormMySQL.New(gormMySQL.Config{Conn: tx}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	store := academics.NewStore(db)
	term := academics.Term{
		ID: "schema-academic-front", AcademicYear: 2026, Name: "前期",
		StartsOn: "2026-04-07", EndsOn: "2026-09-23",
		Cohorts: []academics.Cohort{{ID: "ec-5", Name: "電子制御工学科5年"}},
		Courses: []academics.Course{{ID: "calculus", Name: "微分積分"}},
	}
	if _, err := store.Get(ctx, term.ID); !errors.Is(err, academics.ErrNotFound) {
		t.Fatalf("missing term: %v", err)
	}
	created, err := store.Save(ctx, term, 0)
	if err != nil || created.Revision != 1 {
		t.Fatalf("create term: revision %d, %v", created.Revision, err)
	}
	if _, err := store.Save(ctx, term, 0); !errors.Is(err, academics.ErrConflict) {
		t.Fatalf("duplicate term: %v", err)
	}
	replacement := term
	replacement.Name = "前期（更新）"
	replacement.EndsOn = "2026-09-24"
	updated, err := store.Save(ctx, replacement, created.Revision)
	if err != nil || updated.Revision != 2 {
		t.Fatalf("update term: revision %d, %v", updated.Revision, err)
	}
	if _, err := store.Save(ctx, term, created.Revision); !errors.Is(err, academics.ErrConflict) {
		t.Fatalf("stale term: %v", err)
	}
	got, err := store.Get(ctx, term.ID)
	if err != nil || got.Revision != updated.Revision || got.Term.Name != replacement.Name ||
		!got.UpdatedAt.Equal(updated.UpdatedAt) || len(got.Term.Courses) != 1 || got.Term.Courses[0].Name != "微分積分" {
		t.Fatalf("read term: %+v, %v", got, err)
	}

	second := term
	second.ID, second.Name = "schema-academic-back", "後期"
	second.StartsOn, second.EndsOn = "2026-09-25", "2027-03-31"
	if _, err := store.Save(ctx, second, 0); err != nil {
		t.Fatal(err)
	}
	publications, err := store.ListPublications(ctx, []string{term.ID, second.ID, "schema-academic-missing"})
	if err != nil || len(publications) != 2 || publications[0].Term.ID != second.ID || publications[1].Revision != updated.Revision {
		t.Fatalf("read selected publications: %+v, %v", publications, err)
	}
	summaries, err := store.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	firstIndex := slices.IndexFunc(summaries, func(summary academics.TermSummary) bool { return summary.ID == term.ID })
	secondIndex := slices.IndexFunc(summaries, func(summary academics.TermSummary) bool { return summary.ID == second.ID })
	if firstIndex < 0 || secondIndex < 0 || firstIndex <= secondIndex {
		t.Fatalf("term summaries not sorted by start date: %+v", summaries)
	}
	summary := summaries[firstIndex]
	if summary.Name != replacement.Name || summary.AcademicYear != term.AcademicYear || summary.StartsOn != term.StartsOn ||
		summary.EndsOn != replacement.EndsOn || summary.Revision != updated.Revision ||
		len(summary.Cohorts) != 1 || summary.Cohorts[0].Name != term.Cohorts[0].Name {
		t.Fatalf("term summary: %+v", summary)
	}
}

func checkEnrolledElectives(t *testing.T, tx *sql.Tx, enrolledID, otherID uint) {
	t.Helper()
	db, err := gorm.Open(gormMySQL.New(gormMySQL.Config{Conn: tx}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	deadline := utils.DateOnly(time.Now()).AddDate(0, 0, 10)
	for _, course := range []struct {
		year     int
		code     string
		elective bool
	}{
		{2026, "14-0999", true},
		{2027, "14-0095", false},
		{2027, "14-0098", true},
		{2027, "14-0099", true},
		{2027, "14-0121", true},
	} {
		result, err := tx.Exec(`INSERT INTO subjects(name_ja, academic_year, course_code, is_elective)
			VALUES (?, ?, ?, ?)`, course.code, course.year, course.code, course.elective)
		if err != nil {
			t.Fatal(err)
		}
		subjectID, err := result.LastInsertId()
		if err != nil {
			t.Fatal(err)
		}
		title := fmt.Sprintf("Elective fixture %d/%s", course.year, course.code)
		if _, err := tx.Exec(`INSERT INTO tasks(added_user_id, title, subject_id, deadline) VALUES (?, ?, ?, ?)`,
			enrolledID, title, subjectID, deadline); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := tx.Exec(`UPDATE fifth_year_elective_plans
		SET selection = '{"preferences":{"general-1":["","14-0098"]},"electives":["14-0121"]}'
		WHERE user_id = ?`, enrolledID); err != nil {
		t.Fatal(err)
	}

	all := []string{"2026/14-0999", "2027/14-0095", "2027/14-0098", "2027/14-0099", "2027/14-0121"}
	check := func(userID uint, enrolledOnly bool, want []string) {
		t.Helper()
		options := tasklist.Options{Limit: 2, Search: "Elective fixture", EnrolledElectivesOnly: enrolledOnly}
		var got []string
		for {
			tasks, cursor, err := tasklist.List(db, userID, options)
			if err != nil {
				t.Fatal(err)
			}
			for _, task := range tasks {
				got = append(got, strings.TrimPrefix(task.Title, "Elective fixture "))
			}
			if cursor == nil {
				break
			}
			options.CursorDeadline, options.CursorID = cursor.CursorDeadline, cursor.CursorID
		}
		if !slices.Equal(got, want) {
			t.Fatalf("tasks = %v, want %v", got, want)
		}
	}

	check(enrolledID, true, []string{"2026/14-0999", "2027/14-0095", "2027/14-0098", "2027/14-0121"})
	check(enrolledID, false, all)
	check(otherID, true, all)
	if _, err := tx.Exec(`UPDATE fifth_year_elective_plans
		SET selection = '{"preferences":{"general-1":["",""]},"electives":[]}'
		WHERE user_id = ?`, enrolledID); err != nil {
		t.Fatal(err)
	}
	check(enrolledID, true, all)
}
