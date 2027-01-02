package main

import (
	"os"
	"strings"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

func TestEmailComposeContractDayShift(t *testing.T) {
	addr := os.Getenv("EMAIL_COMPOSE_CONTRACT_ADDR")
	if addr == "" {
		t.Skip("requires a running email-compose service")
	}
	t.Setenv("EMAIL_COMPOSE_GRPC_MAX_ATTEMPTS", "1")
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	message, err := composeDayShift(t.Context(), conn, "en",
		[]string{"Alice", "Bob"},
		[]string{"Assembly", "Cleanup"})
	if err != nil {
		t.Fatal(err)
	}
	if message.subject != "Today's day shift" {
		t.Fatalf("unexpected subject %q", message.subject)
	}
	for _, part := range []string{message.html, message.text} {
		for _, want := range []string{"Alice", "Bob", "Assembly", "Cleanup"} {
			if !strings.Contains(part, want) {
				t.Errorf("day shift email is missing %q", want)
			}
		}
	}
}
