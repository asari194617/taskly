package main

import (
	"database/sql"
	"os"
	"strings"
	"testing"

	dcCommon "github.com/asari194617/taskly/batches/notifications/delivery-channels/common"
)

func TestEmailComposeContractTaskDigest(t *testing.T) {
	addr := os.Getenv("EMAIL_COMPOSE_CONTRACT_ADDR")
	if addr == "" {
		t.Skip("requires a running email-compose service")
	}
	t.Setenv("EMAIL_COMPOSE_GRPC_ADDR", addr)
	t.Setenv("SMTP_TIMEOUT", "10")

	html, text, err := composeTaskDigestGRPC("en", "Taskly", []dcCommon.QueueItem{{
		WhenLabel: "Tomorrow",
		Subject:   "Contract subject",
		Title:     "Contract assignment",
		Body:      "Contract instructions",
		Meta:      sql.NullString{Valid: true, String: "Contract metadata"},
		Badges:    sql.NullString{Valid: true, String: `[{"label":"提出必須","variant":"red"}]`},
		Completed: true,
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, part := range []string{html, text} {
		for _, want := range []string{"Tomorrow", "Contract subject", "[Completed] Contract assignment", "Contract instructions", "Contract metadata", "Submission required"} {
			if !strings.Contains(part, want) {
				t.Errorf("task digest is missing %q", want)
			}
		}
	}
}
