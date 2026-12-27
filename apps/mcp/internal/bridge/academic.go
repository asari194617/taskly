package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (b bridge) addAcademicTools(s *mcp.Server) {
	termID := schema{"type": "string", "description": "Published term ID from academic_terms."}
	cohortID := schema{"type": "string", "description": "Class ID from academic_terms, such as ec4."}
	from := schema{"type": "string", "format": "date", "description": "First date, inclusive, in Japan time. Supplying only one date selects that day."}
	to := schema{"type": "string", "format": "date", "description": "Last date, inclusive, in Japan time. Supplying only one date selects that day."}
	limit := schema{"type": "integer", "minimum": 1, "maximum": 50, "description": "Page size (default 20)."}
	offset := schema{"type": "integer", "minimum": 0, "description": "Use the previous page's nextOffset to continue."}

	b.addAcademicTool(s, "academic_terms", "List published academic terms, their dates and class IDs for timetable and course searches.",
		"/academic/terms", map[string]schema{})
	b.addAcademicTool(s, "academic_timetable", "Get scheduled lessons with rooms, timetable changes, and related course, syllabus, and assignment subject IDs. Defaults to electronic control engineering year 4 (ec4) and the current term and week in Japan. A date range can cover up to 31 days.",
		"/academic/mcp/timetable", map[string]schema{"term_id": termID, "cohort_id": cohortID, "from": from, "to": to})
	b.addAcademicTool(s, "academic_search_courses", "Search courses and linked syllabi in the published academic catalog by name, alias, code, instructor, or exact Taskly subject ID. Use a result's subject ID with tasks_list to find related assignments.",
		"/academic/mcp/courses", map[string]schema{
			"term_id": termID, "cohort_id": cohortID, "limit": limit, "offset": offset,
			"search":     {"type": "string", "description": "Course name, alias, code, or instructor."},
			"subject_id": {"type": "integer", "minimum": 1, "maximum": maxSafeInteger, "description": "Exact Taskly subject ID from tasks_list."},
		})
	b.addAcademicTool(s, "academic_events", "List school events. Defaults to the current month in Japan and includes the whole school; use a class ID to see events applicable to that class. A date range can cover up to 366 days.",
		"/academic/mcp/events", map[string]schema{"cohort_id": cohortID, "from": from, "to": to, "limit": limit, "offset": offset})
	b.addAcademicTool(s, "ical_settings", "Get the authenticated Taskly settings link to issue or manage your subscriptions for tasks, a class timetable, or school events.",
		"/academic/mcp/ical-settings", map[string]schema{
			"kind":      {"type": "string", "enum": []string{"tasks", "timetable", "events"}},
			"cohort_id": {"type": "string", "description": "Optional class ID for a timetable subscription."},
		}, "kind")
}

func (b bridge) addAcademicTool(s *mcp.Server, name, description, path string, properties map[string]schema, required ...string) {
	input := schema{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) != 0 {
		input["required"] = required
	}
	b.addTool(s, name, description, input, true, func(ctx context.Context, args json.RawMessage) (string, error) {
		var values map[string]json.RawMessage
		if err := json.Unmarshal(args, &values); err != nil {
			return "", errors.New("invalid academic arguments")
		}
		query := url.Values{}
		for key, raw := range values {
			property := properties[key]
			if property == nil {
				return "", fmt.Errorf("unexpected argument %q", key)
			}
			if property["type"] == "integer" {
				number, err := strconv.ParseUint(string(raw), 10, 64)
				if err != nil || number > maxSafeInteger {
					return "", fmt.Errorf("invalid %s", key)
				}
				query.Set(key, strconv.FormatUint(number, 10))
				continue
			}
			var value *string
			if json.Unmarshal(raw, &value) != nil || value == nil {
				return "", fmt.Errorf("invalid %s", key)
			}
			query.Set(key, *value)
		}
		for _, key := range required {
			if query.Get(key) == "" {
				return "", fmt.Errorf("missing %s", key)
			}
		}
		return b.get(ctx, path, query)
	})
}
