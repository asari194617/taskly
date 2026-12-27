package bridge

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type bridge struct {
	base    string
	token   string
	client  *http.Client
	handler http.Handler
	oauth   bool
}

type schema map[string]any

const maxSafeInteger = 1<<53 - 1

func object(properties schema) schema {
	return schema{"type": "object", "properties": properties}
}

// New exposes the Taskly HTTP facade as MCP tools over the caller's transport.
func New(baseURL, token string) (*mcp.Server, error) {
	base, err := url.Parse(baseURL)
	if err != nil || base.Host == "" || (base.Scheme != "http" && base.Scheme != "https") ||
		base.RawQuery != "" || base.ForceQuery || base.Fragment != "" {
		return nil, errors.New("invalid TASKLY_MCP_BASE_URL")
	}
	b := bridge{
		base: strings.TrimRight(base.String(), "/"), token: token,
		client: &http.Client{
			Timeout: 30 * time.Second,
			CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
	return b.server("taskly-mcp-stdio", "1.0.0"), nil
}

// NewRemote exposes the same tools using an in-process authenticated facade.
func NewRemote(handler http.Handler, oauth bool) *mcp.Server {
	return (bridge{base: "http://taskly.internal", handler: handler, oauth: oauth}).server("taskly-mcp", "2.0.0")
}

func (b bridge) server(name, version string) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: name, Version: version}, nil)
	integer := schema{"type": "integer"}
	text := schema{"type": "string"}
	boolean := schema{"type": "boolean"}
	task := object(schema{
		"title": text, "subject_id": integer, "description": text, "type": text,
		"is_require_hand_in": boolean, "is_self_check_required": boolean,
		"is_completion_disabled": boolean, "deadline": text, "deadline_since": text,
		"deadline_until": text,
	})
	profile := object(schema{
		"display_name":      text,
		"notification_lang": schema{"type": "string", "enum": []string{"ja", "en"}},
	})
	profile["additionalProperties"] = false
	id := object(schema{"id": integer})

	b.addTool(s, "tasks_list", "List tasks with subject names, details, attachments, and your completion status. Use scope=all to include visible tasks created by other users, including your assignments; scope=own (default) lists tasks you created.", object(schema{
		"limit":      schema{"type": "integer", "minimum": 1, "maximum": 500},
		"offset":     schema{"type": "integer", "minimum": 0},
		"search":     text,
		"scope":      schema{"type": "string", "enum": []string{"own", "all"}, "description": "all: visible tasks including other creators; own: tasks you created (default)"},
		"subject_id": schema{"type": "integer", "minimum": 1, "maximum": maxSafeInteger, "description": "Filter by the exact Taskly subject ID returned by academic_search_courses or academic_timetable."},
	}), true, b.listTasks)
	b.addTool(s, "tasks_create", "Create a new task", task, false, b.createTask)
	b.addTool(s, "tasks_update", "Patch update a task", object(schema{"id": integer, "patch": task}),
		false, b.byID(http.MethodPatch, "/tasks/"))
	b.addTool(s, "tasks_delete", "Delete a task by id", id, false, b.byID(http.MethodDelete, "/tasks/"))
	b.addTool(s, "user_get", "Get a user by id", id, true, b.byID(http.MethodGet, "/users/"))
	b.addTool(s, "user_update", "Update your display name or notification language",
		object(schema{"id": integer, "patch": profile}), false, b.byID(http.MethodPatch, "/users/"))
	b.addAcademicTools(s)
	return s
}

func (b bridge) addTool(s *mcp.Server, name, description string, input schema, readOnly bool,
	run func(context.Context, json.RawMessage) (string, error)) {
	tool := &mcp.Tool{
		Name: name, Description: description, InputSchema: input,
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: readOnly},
	}
	if b.oauth {
		tool.Meta = mcp.Meta{"securitySchemes": []map[string]any{{"type": "oauth2", "scopes": []string{"taskly:mcp"}}}}
	}
	s.AddTool(tool,
		func(ctx context.Context, request *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			args := request.Params.Arguments
			if len(args) == 0 || string(args) == "null" {
				args = json.RawMessage("{}")
			}
			text, err := run(ctx, args)
			result := &mcp.CallToolResult{}
			if err != nil {
				result.SetError(err)
			} else {
				result.Content = []mcp.Content{&mcp.TextContent{Text: text}}
			}
			return result, nil
		})
}

func (b bridge) listTasks(ctx context.Context, args json.RawMessage) (string, error) {
	var input struct {
		Limit     json.Number
		Offset    json.Number
		Search    string
		Scope     string
		SubjectID *uint64 `json:"subject_id"`
	}
	if err := json.Unmarshal(args, &input); err != nil {
		return "", errors.New("invalid task list arguments")
	}
	query := url.Values{}
	if input.Limit != "" && input.Limit != "0" {
		query.Set("limit", input.Limit.String())
	}
	if input.Offset != "" && input.Offset != "0" {
		query.Set("offset", input.Offset.String())
	}
	if input.Search != "" {
		query.Set("q", input.Search)
	}
	if input.Scope != "" {
		if input.Scope != "own" && input.Scope != "all" {
			return "", errors.New("invalid scope")
		}
		query.Set("scope", input.Scope)
	}
	if input.SubjectID != nil {
		if *input.SubjectID == 0 || *input.SubjectID > maxSafeInteger {
			return "", errors.New("invalid subject_id")
		}
		query.Set("subject_id", strconv.FormatUint(*input.SubjectID, 10))
	}
	return b.get(ctx, "/tasks", query)
}

func (b bridge) createTask(ctx context.Context, args json.RawMessage) (string, error) {
	return b.request(ctx, http.MethodPost, "/tasks", args)
}

func (b bridge) byID(method, prefix string) func(context.Context, json.RawMessage) (string, error) {
	return func(ctx context.Context, args json.RawMessage) (string, error) {
		var input struct {
			ID    json.Number
			Patch json.RawMessage
		}
		if err := json.Unmarshal(args, &input); err != nil {
			return "", errors.New("invalid tool arguments")
		}
		id, err := input.ID.Float64()
		if err != nil || id < 1 || id > maxSafeInteger || id != float64(uint64(id)) {
			return "", errors.New("invalid id")
		}
		var body []byte
		if method == http.MethodPatch {
			body = input.Patch
			if len(body) == 0 || string(body) == "null" {
				body = []byte("{}")
			}
		}
		return b.request(ctx, method, prefix+input.ID.String(), body)
	}
}

func (b bridge) get(ctx context.Context, path string, query url.Values) (string, error) {
	if len(query) != 0 {
		path += "?" + query.Encode()
	}
	return b.request(ctx, http.MethodGet, path, nil)
}

func (b bridge) request(ctx context.Context, method, path string, body []byte) (string, error) {
	req, err := http.NewRequestWithContext(ctx, method, b.base+path, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-MCP-Token", b.token)
	var res *http.Response
	if b.handler != nil {
		recorder := httptest.NewRecorder()
		b.handler.ServeHTTP(recorder, req)
		res = recorder.Result()
	} else {
		res, err = b.client.Do(req)
		if err != nil {
			return "", err
		}
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		return "", err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", fmt.Errorf("HTTP %s: %s", res.Status, data)
	}
	if strings.Contains(res.Header.Get("Content-Type"), "application/json") {
		var compact bytes.Buffer
		if err := json.Compact(&compact, data); err != nil {
			return "", err
		}
		return compact.String(), nil
	}
	return string(data), nil
}
