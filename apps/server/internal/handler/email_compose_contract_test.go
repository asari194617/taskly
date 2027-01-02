package handler

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"
)

func TestEmailComposeContractLogin(t *testing.T) {
	addr := os.Getenv("EMAIL_COMPOSE_CONTRACT_ADDR")
	if addr == "" {
		t.Skip("requires a running email-compose service")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	const email, code = "login-contract@example.test", "172843"
	subject, html, text, err := composeLoginCodeGRPC(ctx, addr, "en", email, code, "Taskly")
	if err != nil {
		t.Fatal(err)
	}
	if subject != "Your login code" {
		t.Fatalf("unexpected subject %q", subject)
	}
	for _, part := range []string{html, text} {
		for _, want := range []string{code, email, "5 minutes"} {
			if !strings.Contains(part, want) {
				t.Errorf("login email is missing %q", want)
			}
		}
	}
}
