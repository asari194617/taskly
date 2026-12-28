package gqlH

import (
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/gofiber/fiber/v2"
	"github.com/redis/go-redis/v9"
)

func TestGraphQLRateLimitRecoversAndSeparatesProxiedClients(t *testing.T) {
	const (
		proxyIP  = "192.0.2.1"
		clientIP = "198.51.100.1"
		otherIP  = "2001:db8::1"
		key      = "graphql_rate:" + clientIP
	)
	t.Setenv("GRAPHQL_TRUSTED_PROXY_IP", proxyIP)
	t.Setenv("NODE_ENV", "development")
	store := miniredis.RunT(t)
	rdb := redis.NewClient(&redis.Options{Addr: store.Addr()})
	t.Cleanup(func() { _ = rdb.Close() })

	app := fiber.New()
	app.Use(func(c *fiber.Ctx) error {
		// App.Test has no network peer. Supply it out of band from the request.
		c.Context().SetRemoteAddr(&net.TCPAddr{IP: net.ParseIP(proxyIP)})
		return c.Next()
	})
	NewHandler(nil, rdb, nil).RegisterGraphQL(app.Group("/graphql"))

	request := func(ip string, want int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/graphql", strings.NewReader(`{"query":"{ __typename }"}`))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Real-IP", ip)
		resp, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Fatalf("GraphQL status for %s = %d, want %d", ip, resp.StatusCode, want)
		}
	}

	ctx := context.Background()
	if err := rdb.Set(ctx, key, graphQLRateLimit+1, 0).Err(); err != nil {
		t.Fatal(err)
	}
	request(clientIP, http.StatusOK)
	if got, err := rdb.Get(ctx, key).Int(); err != nil || got != 1 {
		t.Fatalf("repaired rate counter = %d, error = %v", got, err)
	}
	if got := store.TTL(key); got != time.Minute {
		t.Fatalf("repaired rate counter TTL = %v, want 1m", got)
	}

	if err := rdb.Set(ctx, key, graphQLRateLimit-1, redis.KeepTTL).Err(); err != nil {
		t.Fatal(err)
	}
	store.FastForward(20 * time.Second)
	request(clientIP, http.StatusOK)
	request(clientIP, http.StatusTooManyRequests)
	request(otherIP, http.StatusOK)
	if got := store.TTL(key); got != 40*time.Second {
		t.Fatalf("active rate counter TTL = %v, want 40s", got)
	}
	store.FastForward(40 * time.Second)
	request(clientIP, http.StatusOK)
}

func TestGraphQLRateLimitIgnoresUntrustedOrMalformedForwarding(t *testing.T) {
	const proxyIP = "192.0.2.1"
	for _, tt := range []struct {
		name   string
		peer   string
		header string
		proxy  netip.Addr
	}{
		{"untrusted peer", "192.0.2.2", "198.51.100.1", netip.MustParseAddr(proxyIP)},
		{"invalid forwarded address", proxyIP, "198.51.100.1, 192.0.2.2", netip.MustParseAddr(proxyIP)},
		{"missing forwarded address", proxyIP, "", netip.MustParseAddr(proxyIP)},
		{"proxy trust disabled", proxyIP, "198.51.100.1", netip.Addr{}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			app := fiber.New()
			app.Get("/", func(c *fiber.Ctx) error {
				c.Context().SetRemoteAddr(&net.TCPAddr{IP: net.ParseIP(tt.peer)})
				return c.SendString(rateLimitClientIP(c, tt.proxy).String())
			})
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("X-Real-IP", tt.header)
			resp, err := app.Test(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if got, err := io.ReadAll(resp.Body); err != nil || string(got) != tt.peer {
				t.Fatalf("client IP = %q, want %s, error = %v", got, tt.peer, err)
			}
		})
	}
}
