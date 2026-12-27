package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	dcCommon "github.com/asari194617/taskly/batches/notifications/delivery-channels/common"
)

const testSlot = "2026-12-27-am"

var testTime = time.Date(2026, 12, 27, 7, 0, 0, 0, time.FixedZone("JST", 9*3600))

func sampleTasks(count int) []dcCommon.Task {
	tasks := make([]dcCommon.Task, 0, count)
	for id := count; id > 0; id-- {
		tasks = append(tasks, dcCommon.Task{
			ID: uint(id), Title: fmt.Sprintf("課題%02d", id), SubjectName: "数学",
			Deadline: testTime, DeadlineUntil: "AFTER_SCHOOL",
		})
	}
	return tasks
}

func TestDiscordDeliveryLimits(t *testing.T) {
	for _, tc := range []struct {
		count int
		sizes []int
	}{{0, nil}, {10, []int{10}}, {11, []int{10, 1}}, {21, []int{10, 10, 1}}} {
		t.Run(fmt.Sprint(tc.count), func(t *testing.T) {
			var mu sync.Mutex
			var sizes []int
			var titles []string
			run := testDelivery(t, func(w http.ResponseWriter, r *http.Request) {
				payload := readPayload(t, r)
				mu.Lock()
				defer mu.Unlock()
				sizes = append(sizes, len(payload.Embeds))
				for _, embed := range payload.Embeds {
					titles = append(titles, embed.Title)
				}
				want := fmt.Sprintf("[Taskly %s %d/%d]", testSlot, len(sizes), len(tc.sizes))
				if !strings.HasSuffix(payload.Content, want) || payload.AllowedMentions.Parse == nil {
					t.Errorf("unexpected webhook payload: %+v", payload)
				}
				confirm(w, len(sizes))
			}, 0)
			if err := run(fromTasks(tc.count)); err != nil {
				t.Fatal(err)
			}
			if err := run(noRebuild); err != nil {
				t.Fatal(err)
			}
			mu.Lock()
			defer mu.Unlock()
			if !reflect.DeepEqual(sizes, tc.sizes) {
				t.Fatalf("got embed counts %v, want %v", sizes, tc.sizes)
			}
			for i, title := range titles {
				if title != fmt.Sprintf("課題%02d", i+1) {
					t.Fatalf("unstable order: %v", titles)
				}
			}
		})
	}
}

func TestDiscordLongJapanese(t *testing.T) {
	tasks := sampleTasks(3)
	for i := range tasks {
		tasks[i].Title = strings.Repeat("課📚", 320)
		tasks[i].SubjectName = strings.Repeat("国語", 3000)
	}
	var mu sync.Mutex
	requests := 0
	run := testDelivery(t, func(w http.ResponseWriter, r *http.Request) {
		payload := readPayload(t, r)
		mu.Lock()
		defer mu.Unlock()
		requests++
		if len(payload.Embeds) != 1 {
			t.Errorf("got %d embeds, want 1 after text split", len(payload.Embeds))
		}
		total := 0
		for _, embed := range payload.Embeds {
			title, desc := embedTextUnits(embed.Title), embedTextUnits(embed.Description)
			total += title + desc
			if title > maxTitle || desc > maxDescription || !utf8.ValidString(embed.Title+embed.Description) {
				t.Errorf("invalid text limits: title=%d description=%d", title, desc)
			}
			if !strings.HasSuffix(embed.Title, "…") || !strings.HasSuffix(embed.Description, deadlineLabel(tasks[0], tasks[0].Deadline)) {
				t.Error("truncation did not preserve the deadline")
			}
		}
		if total > maxEmbedText {
			t.Errorf("aggregate text exceeds %d: %d", maxEmbedText, total)
		}
		confirm(w, requests)
	}, 0)
	if err := run(func() ([]discordPayload, error) { return buildPayloads(testSlot, testTime, tasks), nil }); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if requests != 3 {
		t.Fatalf("got %d requests, want 3", requests)
	}
}

func TestDiscordPartialFailure(t *testing.T) {
	var mu sync.Mutex
	var posts []string
	run := testDelivery(t, func(w http.ResponseWriter, r *http.Request) {
		payload := readPayload(t, r)
		mu.Lock()
		defer mu.Unlock()
		posts = append(posts, payload.Content)
		if len(posts) == 2 {
			http.Error(w, "rejected", http.StatusBadRequest)
			return
		}
		confirm(w, len(posts))
	}, 0)
	if err := run(fromTasks(21)); err == nil || !strings.Contains(err.Error(), "part 2/3") {
		t.Fatalf("expected part 2 failure, got %v", err)
	}
	if err := run(noRebuild); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(posts) != 4 || posts[1] != posts[2] || !strings.HasSuffix(posts[3], "3/3]") {
		t.Fatalf("unexpected attempts: %v", posts)
	}
}

func TestDiscordRateLimit(t *testing.T) {
	var mu sync.Mutex
	var at []time.Time
	run := testDelivery(t, func(w http.ResponseWriter, r *http.Request) {
		readPayload(t, r)
		mu.Lock()
		defer mu.Unlock()
		at = append(at, time.Now())
		if len(at) == 1 {
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprint(w, `{"retry_after":0.03}`)
			return
		}
		confirm(w, len(at))
	}, 0)
	if err := run(fromTasks(1)); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(at) != 2 || at[1].Sub(at[0]) < 30*time.Millisecond {
		t.Fatalf("Retry-After was not observed: %v", at)
	}
}

func TestDiscordRateLimitSurvivesRestart(t *testing.T) {
	var mu sync.Mutex
	posts := 0
	run := testDelivery(t, func(w http.ResponseWriter, r *http.Request) {
		readPayload(t, r)
		mu.Lock()
		defer mu.Unlock()
		posts++
		w.Header().Set("Retry-After", "600")
		w.WriteHeader(http.StatusTooManyRequests)
	}, 0)
	for _, build := range []func() ([]discordPayload, error){fromTasks(1), noRebuild} {
		if err := run(build); err == nil || !strings.Contains(err.Error(), "rate limited until") {
			t.Fatalf("expected persisted rate limit, got %v", err)
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if posts != 1 {
		t.Fatalf("got %d requests during Retry-After, want 1", posts)
	}
}

func TestDiscordLostResponse(t *testing.T) {
	for _, resolution := range []string{"sent", "retry"} {
		t.Run(resolution, func(t *testing.T) {
			var mu sync.Mutex
			var posts []string
			release := make(chan struct{})
			onAttempt := func(w http.ResponseWriter, r *http.Request) {
				payload := readPayload(t, r)
				mu.Lock()
				posts = append(posts, payload.Content)
				count := len(posts)
				mu.Unlock()
				if count == 2 {
					<-release
					return
				}
				confirm(w, count)
			}
			directory := t.TempDir()
			run := testDeliveryIn(t, directory, onAttempt, 100*time.Millisecond)
			err := run(fromTasks(21))
			close(release)
			if err == nil || !strings.Contains(err.Error(), "part 2/3: result unknown") {
				t.Fatalf("expected unknown result, got %v", err)
			}
			if err := run(noRebuild); err == nil || !strings.Contains(err.Error(), "result unknown") {
				t.Fatalf("an automatic retry must stop, got %v", err)
			}
			args := []string{testSlot, "2", resolution}
			if resolution == "sent" {
				args = append(args, "123456789")
			}
			if err := resolveDelivery(directory, args); err != nil {
				t.Fatal(err)
			}
			if err := run(noRebuild); err != nil {
				t.Fatal(err)
			}
			mu.Lock()
			defer mu.Unlock()
			want := 3
			if resolution == "retry" {
				want = 4
			}
			if len(posts) != want || !strings.HasSuffix(posts[want-1], "3/3]") {
				t.Fatalf("unexpected attempts: %v", posts)
			}
		})
	}
}

func fromTasks(count int) func() ([]discordPayload, error) {
	return func() ([]discordPayload, error) {
		return buildPayloads(testSlot, testTime, sampleTasks(count)), nil
	}
}

func noRebuild() ([]discordPayload, error) {
	return nil, errors.New("retry rebuilt the payload")
}

func testDelivery(t *testing.T, handler http.HandlerFunc, timeout time.Duration) func(func() ([]discordPayload, error)) error {
	t.Helper()
	return testDeliveryIn(t, t.TempDir(), handler, timeout)
}

func testDeliveryIn(t *testing.T, directory string, handler http.HandlerFunc, timeout time.Duration) func(func() ([]discordPayload, error)) error {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	target, err := discordWebhook(server.URL + "?thread_id=123")
	if err != nil {
		t.Fatal(err)
	}
	client := server.Client()
	client.Timeout = timeout
	return func(build func() ([]discordPayload, error)) error {
		return deliverSlot(directory, testSlot, target, client, build)
	}
}

func readPayload(t *testing.T, r *http.Request) discordPayload {
	t.Helper()
	if r.Method != http.MethodPost || r.URL.Query().Get("wait") != "true" || r.URL.Query().Get("thread_id") != "123" {
		t.Errorf("unexpected webhook request: %s %s", r.Method, r.URL)
	}
	var payload discordPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		t.Errorf("invalid payload: %v", err)
	}
	return payload
}

func confirm(w http.ResponseWriter, id int) {
	fmt.Fprintf(w, `{"id":"%d"}`, id)
}
