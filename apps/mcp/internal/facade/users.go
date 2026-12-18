package facade

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"time"
)

func (s server) profile(w http.ResponseWriter, r *http.Request, user identity) {
	id, valid := resourceID(r)
	if !valid || id != user.id {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}

	var profile struct {
		ID               uint64  `json:"id"`
		Email            string  `json:"email"`
		DisplayName      *string `json:"display_name"`
		IsDeleted        *int    `json:"is_deleted"`
		NotificationLang string  `json:"notification_lang"`
		IsRegistered     *int    `json:"is_registered"`
		IsAgreedPolicies *int    `json:"is_agreed_policies"`
		CreatedAt        *string `json:"created_at"`
	}
	var createdAt *time.Time
	ctx, cancel := context.WithTimeout(r.Context(), dbTimeout)
	defer cancel()
	err := s.db.QueryRowContext(ctx, profileQuery, id).Scan(&profile.ID, &profile.Email,
		&profile.DisplayName, &profile.IsDeleted, &profile.NotificationLang,
		&profile.IsRegistered, &profile.IsAgreedPolicies, &createdAt)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusNotFound, "not found")
	case err != nil:
		slog.ErrorContext(r.Context(), "MCP profile lookup failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
	default:
		if createdAt != nil {
			iso := createdAt.UTC().Format("2006-01-02T15:04:05.000Z")
			profile.CreatedAt = &iso
		}
		writeJSON(w, http.StatusOK, profile)
	}
}

func (s server) patchProfile(w http.ResponseWriter, r *http.Request, user identity) {
	id, valid := resourceID(r)
	if !valid || id != user.id {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	body, ok := readJSON(w, r)
	if !ok {
		return
	}
	var fields map[string]json.RawMessage
	if json.Unmarshal(body, &fields) != nil || fields == nil {
		writeError(w, http.StatusBadRequest, "invalid profile patch")
		return
	}
	for key, field := range fields {
		if (key != "display_name" && key != "notification_lang") || field[0] != '"' {
			writeError(w, http.StatusBadRequest, "invalid profile patch")
			return
		}
	}

	if len(fields) != 0 {
		if _, ok := s.forward(w, r, user, &url.URL{Path: "/users/me"}, body, http.StatusNoContent, "user API unavailable"); !ok {
			return
		}
	}
	writeJSON(w, http.StatusOK, healthBody{OK: true})
}
