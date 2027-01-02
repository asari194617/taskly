package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReportPartialFailureToDiscordAndDogStatsD(t *testing.T) {
	embeds := make(chan discordEmbed, 1)
	discord := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload struct {
			Embeds []discordEmbed `json:"embeds"`
		}
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload.Embeds) != 1 {
			t.Error("workflow report did not contain a Discord embed")
		} else {
			embeds <- payload.Embeds[0]
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer discord.Close()
	dir, err := os.MkdirTemp("/tmp", "taskly-dsd-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	socket := filepath.Join(dir, "dsd.sock")
	agent, err := net.ListenUnixgram("unixgram", &net.UnixAddr{Name: socket, Net: "unixgram"})
	if err != nil {
		t.Fatal(err)
	}
	defer agent.Close()
	if err := agent.SetReadDeadline(time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DD_DOGSTATSD_URL", "unix://"+socket)
	t.Setenv("DD_ENV", "qa")
	t.Setenv("DISCORD_WEBHOOK_URL", discord.URL)
	t.Setenv("DISCORD_WEBHOOK_TOKEN", "")
	t.Setenv("DISCORD_EMBED_COLOR_FAILURE", "")
	t.Setenv("DAG_RUN_ID", "qa-run")
	t.Setenv("DAG_FAILED_STEPS", "notify_day_shift")
	if err := run(t.Context(), []string{"report", "day_shift_notify_0830", "success"}); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 2048)
	n, err := agent.Read(buf)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(buf[:n]); !strings.Contains(got, "taskly.dagu.runs:1|c|#workflow:day_shift_notify_0830,outcome:failure,env:qa,service:taskly-dagu") {
		t.Errorf("unexpected DogStatsD payload: %s", got)
	}
	var received discordEmbed
	select {
	case received = <-embeds:
	default:
		t.Fatal("Discord report was not delivered")
	}
	if received.Title != "Dagu workflow failed" || received.Color != 0xe74c3c || len(received.Fields) != 2 || received.Fields[1].Value != "qa-run" {
		t.Errorf("unexpected Discord embed: %+v", received)
	}
}

func TestVerifiedBackupAgeUsesVerifiedMarker(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("BACKUP_DIR", dir)
	now := time.Date(2026, 12, 28, 14, 0, 0, 0, time.UTC)
	if err := os.WriteFile(filepath.Join(dir, ".last-verified"), []byte("backup-20261228-030000.sql.gz.age\n"), 0600); err != nil {
		t.Fatal(err)
	}
	metrics := backupMetrics(now)
	if !strings.Contains(metrics[1], ":39600|g|") {
		t.Fatalf("expected eleven hours since verified backup, got %v", metrics)
	}
}
