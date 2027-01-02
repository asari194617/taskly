package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type discordField struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type discordEmbed struct {
	Title       string         `json:"title"`
	Description string         `json:"description,omitempty"`
	Color       int            `json:"color"`
	Timestamp   time.Time      `json:"timestamp"`
	Fields      []discordField `json:"fields"`
}

func reportRun(ctx context.Context, job, outcome string) {
	log.Printf("workflow=%s outcome=%s run_id=%s", job, outcome, os.Getenv("DAG_RUN_ID"))
	metrics := []string{fmt.Sprintf("taskly.dagu.runs:1|c|#workflow:%s,outcome:%s", job, outcome)}
	runGauge := fmt.Sprintf("taskly.dagu.last_run_timestamp:%d|g|#workflow:%s,outcome:%s", time.Now().Unix(), job, outcome)
	metrics = append(metrics, runGauge)
	if job == "backup_mysql" {
		metrics = append(metrics, backupMetrics(time.Now())...)
	}
	sendMetrics(ctx, metrics...)
	state := "succeeded"
	if outcome == "failure" {
		state = "failed"
	}
	postDiscord(ctx, "Dagu workflow "+state, "", []discordField{
		{"Workflow", job}, {"Run ID", env("DAG_RUN_ID", "unknown")},
	})
}

func backupMetrics(now time.Time) []string {
	dir := env("BACKUP_DIR", "/var/lib/taskly/backups")
	timestamp := int64(0)
	marker, err := os.ReadFile(filepath.Join(dir, ".last-verified"))
	if err == nil {
		snapshot := strings.TrimSpace(string(marker))
		at, err := time.Parse("backup-20060102-150405.sql.gz.age", snapshot)
		if err == nil {
			timestamp = at.Unix()
		}
	}
	return []string{
		fmt.Sprintf("taskly.backup.last_verified_timestamp:%d|g|#database:application", timestamp),
		fmt.Sprintf("taskly.backup.verified_age_seconds:%d|g|#database:application", max(now.Unix()-timestamp, 0)),
	}
}

func sendMetrics(ctx context.Context, lines ...string) {
	socket, ok := strings.CutPrefix(os.Getenv("DD_DOGSTATSD_URL"), "unix://")
	if !ok || socket == "" {
		return
	}
	dialer := net.Dialer{Timeout: time.Second}
	conn, err := dialer.DialContext(ctx, "unixgram", socket)
	if err != nil {
		log.Print("Datadog DogStatsD unavailable")
		return
	}
	defer conn.Close()
	if err := conn.SetWriteDeadline(time.Now().Add(time.Second)); err != nil {
		log.Print("could not set Datadog write timeout")
		return
	}
	for index, line := range lines {
		lines[index] = line + ",env:" + env("DD_ENV", "development") + ",service:taskly-dagu"
	}
	if _, err := fmt.Fprint(conn, strings.Join(lines, "\n")); err != nil {
		log.Print("Datadog metric submission failed")
	}
}

func postDiscord(ctx context.Context, title, description string, fields []discordField) {
	var targets []string
	if endpoint := strings.Trim(strings.TrimSpace(os.Getenv("DISCORD_WEBHOOK_URL")), "\"'"); endpoint != "" {
		targets = append(targets, endpoint)
	}
	if token := strings.TrimSpace(os.Getenv("DISCORD_WEBHOOK_TOKEN")); token != "" {
		targets = append(targets, "https://discord.com/api/webhooks/"+token)
	}
	if len(targets) == 0 {
		return
	}

	color := 0x3498db
	switch {
	case strings.Contains(strings.ToLower(title), "failed"):
		color = discordColor("DISCORD_EMBED_COLOR_FAILURE", 0xe74c3c)
	case strings.HasSuffix(title, "succeeded"), strings.HasSuffix(title, "Incremented"):
		color = discordColor("DISCORD_EMBED_COLOR_SUCCESS", 3066993)
	case strings.HasSuffix(title, "Skipped"):
		color = 0xe67e22
	case strings.HasSuffix(title, "Changed"):
		color = 0x9b59b6
	}
	for i, field := range fields {
		value := []rune(field.Value)
		if len(value) > 900 {
			value = append(value[:900], '…')
		}
		if len(value) == 0 {
			value = []rune("—")
		}
		fields[i].Value = string(value)
	}
	payload, err := json.Marshal(map[string]any{
		"embeds":           []discordEmbed{{title, description, color, time.Now().UTC(), fields}},
		"allowed_mentions": map[string][]string{"parse": {}},
	})
	if err != nil {
		log.Print("could not encode Discord status")
		return
	}

	client := &http.Client{Timeout: 5 * time.Second, CheckRedirect: noRedirect}
	for _, endpoint := range targets {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
		if err != nil {
			continue
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "taskly-dagu/1.0")
		resp, err := client.Do(req)
		if err != nil {
			// The webhook may have accepted the message before the connection failed.
			break
		}
		resp.Body.Close()
		if resp.StatusCode >= 200 && resp.StatusCode < 300 {
			return
		}
		if resp.StatusCode >= 500 {
			break
		}
	}
	log.Print("Discord status notification failed")
}

func discordColor(key string, fallback int) int {
	var color int
	if _, err := fmt.Sscanf(os.Getenv(key), "%d", &color); err != nil || color < 0 || color > 0xffffff {
		return fallback
	}
	return color
}
