// Package icalfeed issues and identifies owner-bound calendar subscriptions.
package icalfeed

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/asari194617/taskly/apps/server/internal/academics"
	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/utils"
	"gorm.io/gorm"
)

const (
	Tasks     = "tasks"
	Timetable = "timetable"
	Events    = "events"

	tokenPrefix     = "ict_"
	timetablePrefix = tokenPrefix + "t_"
	eventsPrefix    = tokenPrefix + "e_"
)

var (
	ErrInvalidScope       = errors.New("invalid iCal feed type or class")
	ErrInvalidDescription = errors.New("iCal description is too long")
)

type Scope struct {
	Kind     string
	CohortID string
}

// ScopeOf reads the scope from the stored token, never from the URL query.
// Task tokens predate the reserved prefixes and keep their existing URLs.
func ScopeOf(token string) Scope {
	if rest, found := strings.CutPrefix(token, timetablePrefix); found {
		cohort, _, _ := strings.Cut(rest, "_")
		return Scope{Kind: Timetable, CohortID: cohort}
	}
	if strings.HasPrefix(token, eventsPrefix) {
		return Scope{Kind: Events}
	}
	return Scope{Kind: Tasks}
}

func URL(key domain.IcalKey) string {
	base := strings.TrimRight(utils.Env("ICAL_BASE_URL", utils.Env("API_PUBLIC_URL", "http://localhost:8080")+"/ical"), "/")
	return fmt.Sprintf("%s/%s.ics", base, key.Token)
}

func Issue(ctx context.Context, db *gorm.DB, userID uint, scope Scope, description *string, expiry *time.Time) (domain.IcalKey, error) {
	if description != nil {
		desc := strings.TrimSpace(*description)
		if utf8.RuneCountInString(desc) > 255 {
			return domain.IcalKey{}, ErrInvalidDescription
		}
		description = nil
		if desc != "" {
			description = &desc
		}
	}

	prefix := tokenPrefix
	switch scope.Kind {
	case "", Tasks, Events:
		if scope.CohortID != "" {
			return domain.IcalKey{}, ErrInvalidScope
		}
		if scope.Kind == Events {
			prefix = eventsPrefix
		}
	case Timetable:
		found, err := academics.CohortPublished(ctx, db, scope.CohortID)
		if err != nil {
			return domain.IcalKey{}, fmt.Errorf("find iCal class: %w", err)
		}
		if !found {
			return domain.IcalKey{}, ErrInvalidScope
		}
		prefix = timetablePrefix + scope.CohortID + "_"
	default:
		return domain.IcalKey{}, ErrInvalidScope
	}

	token, err := utils.GenerateIcalToken()
	if err != nil {
		return domain.IcalKey{}, fmt.Errorf("generate iCal token: %w", err)
	}
	key := domain.IcalKey{
		UserID: userID, Token: prefix + strings.TrimPrefix(token, tokenPrefix),
		Description: description, ExpiresAt: expiry,
	}
	if err := db.WithContext(ctx).Create(&key).Error; err != nil {
		return domain.IcalKey{}, fmt.Errorf("store iCal token: %w", err)
	}
	return key, nil
}
