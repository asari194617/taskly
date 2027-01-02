package main

import (
	"os"
	"strings"
	"testing"
)

func TestEmailComposeContractModeration(t *testing.T) {
	addr := os.Getenv("EMAIL_COMPOSE_CONTRACT_ADDR")
	if addr == "" {
		t.Skip("requires a running email-compose service")
	}
	t.Setenv("EMAIL_COMPOSE_GRPC_ADDR", addr)
	t.Setenv("ADMIN_REVIEW_URL", "https://example.test/moderation")

	message := composeModerationEmail("en", 7, 3, []map[string]any{{
		"id": 42, "title": "Contract highlight", "category": "Contract category", "severity": "high",
	}})
	if message == nil || message.Subject != "Moderation alert" {
		t.Fatalf("unexpected moderation email: %+v", message)
	}
	for _, part := range []string{message.HTML, message.Text} {
		for _, want := range []string{"Flagged: 7 item(s). Auto-hidden: 3.", "Contract highlight", "Contract category", "high", "https://example.test/moderation"} {
			if !strings.Contains(part, want) {
				t.Errorf("moderation email is missing %q", want)
			}
		}
	}
}
