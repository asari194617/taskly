package emailcompose

import (
	"strings"
	"testing"
)

func TestMethodUsesCanonicalSchema(t *testing.T) {
	for _, name := range []string{"ComposeTaskDigest", "ComposeDayShift", "ComposeModerationAlert"} {
		t.Run(name, func(t *testing.T) {
			method, err := Method(name)
			if err != nil {
				t.Fatal(err)
			}
			if want := "emailcompose.EmailComposer." + name; method.GetFullyQualifiedName() != want {
				t.Fatalf("method = %s, want %s", method.GetFullyQualifiedName(), want)
			}
			if got := method.GetOutputType().GetFullyQualifiedName(); got != "emailcompose.ComposeResponse" {
				t.Fatalf("unexpected response type %s", got)
			}
		})
	}
	if _, err := Method("UnknownMethod"); err == nil || !strings.Contains(err.Error(), "UnknownMethod") {
		t.Fatalf("unknown RPC did not produce a useful error: %v", err)
	}
}
