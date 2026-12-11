package electiveplan

import (
	"errors"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestSaveAndLoadIsolateAccountsAndRevisions(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{TranslateError: true})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&Record{}); err != nil {
		t.Fatal(err)
	}
	initial := `{"preferences":{"general-1":["14-0098","14-0099"]},"electives":["14-0113"]}`
	if revision, err := Save(db, 7, 0, initial); err != nil || revision != 1 {
		t.Fatalf("create plan = %d, %v", revision, err)
	}
	if _, err := Save(db, 7, 0, initial); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate create = %v", err)
	}
	if got, err := Load(db, 7); err != nil || got.Selection != initial || got.Revision != 1 {
		t.Fatalf("account 7 = %#v, %v", got, err)
	}
	if got, err := Load(db, 8); err != nil || got.Revision != 0 || got.Selection == initial {
		t.Fatalf("account 8 = %#v, %v", got, err)
	}
	updated := `{"preferences":{"general-2":["14-0109"]},"electives":[]}`
	if revision, err := Save(db, 7, 1, updated); err != nil || revision != 2 {
		t.Fatalf("update = %d, %v", revision, err)
	}
	if _, err := Save(db, 7, 1, initial); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale revision = %v", err)
	}
	if got, err := Load(db, 7); err != nil || got.Selection != updated || got.Revision != 2 {
		t.Fatalf("after stale write = %#v, %v", got, err)
	}
}

func TestRejectInvalidChoices(t *testing.T) {
	for _, input := range []string{
		`{"preferences":{"general-1":["14-0109"]},"electives":[]}`,
		`{"preferences":{"general-1":["14-0098","14-0098"]},"electives":[]}`,
		`{"preferences":{"general-3":["14-0101","14-0107"]},"electives":[]}`,
		`{"preferences":{},"electives":["14-0113","15-0100"]}`,
		`{"preferences":{},"electives":["14-0098"]}`,
		`{"preferences":{},"electives":["14-0121","14-0121"]}`,
		`{"preferences":{},"electives":["14-0210"]}`,
		`{"preferences":{},"electives":[],"user_id":8}`,
	} {
		if _, err := parse(input); !errors.Is(err, ErrInvalid) {
			t.Errorf("parse(%s) = %v", input, err)
		}
	}
}
