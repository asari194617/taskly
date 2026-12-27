package facade

import (
	"encoding/json"
	"math"
	"net/http"
	"net/url"
	"strconv"
)

var taskFields = map[string]string{
	"id": "ID", "added_user_id": "AddedUserID", "title": "Title",
	"subject_id": "SubjectID", "description": "Description", "type": "Type",
	"is_require_hand_in": "IsRequireHandIn", "is_self_check_required": "IsSelfCheckRequired",
	"is_completion_disabled": "IsCompletionDisabled", "deadline": "Deadline",
	"deadline_since": "DeadlineSince", "deadline_until": "DeadlineUntil",
	"created_at": "CreatedAt", "updated_at": "UpdatedAt",
	"subject_name_ja": "subject_name_ja", "subject_name_en": "subject_name_en",
	"is_completed": "is_completed", "completed_at": "completed_at",
	"image_url": "image_url", "image_keys": "image_keys", "image_urls": "image_urls",
	"is_hidden": "IsHidden",
}

const taskUnavailable = "task API unavailable"

func (s server) listTasks(w http.ResponseWriter, r *http.Request, user identity) {
	input := r.URL.Query()
	limit := 200.0
	if input.Has("limit") {
		limit = math.Min(math.Max(parseNumber(input.Get("limit")), 1), 500)
	}
	offset := math.Max(parseNumber(input.Get("offset")), 0)
	if !safeInteger(limit) || !safeInteger(offset) {
		writeError(w, http.StatusBadRequest, "invalid pagination")
		return
	}
	query := url.Values{
		"limit":  {strconv.FormatInt(int64(limit), 10)},
		"offset": {strconv.FormatInt(int64(offset), 10)},
	}
	if input.Has("subject_id") {
		subject, err := strconv.ParseUint(input.Get("subject_id"), 10, 53)
		if err != nil || subject == 0 {
			writeError(w, http.StatusBadRequest, "invalid subject_id")
			return
		}
		query.Set("subject_id", strconv.FormatUint(subject, 10))
	}
	if search := input.Get("q"); search != "" {
		query.Set("q", search)
	}
	if scope := input.Get("scope"); scope != "" {
		if scope != "own" && scope != "all" {
			writeError(w, http.StatusBadRequest, "invalid scope")
			return
		}
		query.Set("scope", scope)
	}

	data, ok := s.forward(w, r, user, &url.URL{Path: "/tasks", RawQuery: query.Encode()}, nil, http.StatusOK, taskUnavailable)
	if !ok {
		return
	}
	var result struct {
		Items []map[string]json.RawMessage
	}
	if json.Unmarshal(data, &result) != nil {
		writeError(w, http.StatusBadGateway, taskUnavailable)
		return
	}
	tasks := make([]map[string]json.RawMessage, 0, len(result.Items))
	for _, item := range result.Items {
		task := make(map[string]json.RawMessage, len(taskFields))
		for key, source := range taskFields {
			if field, found := item[source]; found {
				task[key] = field
			} else if field, found := item[key]; found {
				task[key] = field
			}
		}
		tasks = append(tasks, task)
	}
	writeJSON(w, http.StatusOK, tasks)
}

func (s server) createTask(w http.ResponseWriter, r *http.Request, user identity) {
	body, ok := readJSON(w, r)
	if !ok {
		return
	}
	data, ok := s.forward(w, r, user, &url.URL{Path: "/tasks"}, body, http.StatusCreated, taskUnavailable)
	if !ok {
		return
	}
	var created map[string]json.RawMessage
	if json.Unmarshal(data, &created) != nil {
		writeError(w, http.StatusBadGateway, taskUnavailable)
		return
	}
	id := created["id"]
	if id == nil || string(id) == "null" {
		id = created["ID"]
	}
	writeJSON(w, http.StatusCreated, struct {
		ID json.RawMessage `json:"id,omitempty"`
	}{id})
}

func (s server) modifyTask(w http.ResponseWriter, r *http.Request, user identity) {
	id, valid := resourceID(r)
	if !valid {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	var body []byte
	status := http.StatusNoContent
	if r.Method == http.MethodPatch {
		var ok bool
		body, ok = readJSON(w, r)
		if !ok {
			return
		}
		status = http.StatusOK
	}
	if _, ok := s.forward(w, r, user, &url.URL{Path: "/tasks/" + strconv.FormatUint(id, 10)}, body, status, taskUnavailable); ok {
		writeJSON(w, http.StatusOK, healthBody{OK: true})
	}
}
