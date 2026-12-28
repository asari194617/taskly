package gqlH

import (
	"net/netip"

	"github.com/gofiber/fiber/v2"
)

const (
	graphQLRateLimit         = 150
	graphQLRateWindowSeconds = 60
)

// EXPIRE NX sets the window for a new counter without extending an existing one.
// A nonzero counter without a TTL predates this script and gets a fresh window.
const incrementRateCounter = `
local count = redis.call("INCR", KEYS[1])
if redis.call("EXPIRE", KEYS[1], ARGV[1], "NX") == 1 and count > 1 then
    redis.call("SET", KEYS[1], 1, "KEEPTTL")
    return 1
end
return count
`

func (h *Handler) rateLimited(c *fiber.Ctx, trustedProxy netip.Addr) bool {
	key := "graphql_rate:" + rateLimitClientIP(c, trustedProxy).String()
	count, err := h.rdb.Eval(c.UserContext(), incrementRateCounter, []string{key}, graphQLRateWindowSeconds).Int64()
	return err == nil && count > graphQLRateLimit
}

func rateLimitClientIP(c *fiber.Ctx, trustedProxy netip.Addr) netip.Addr {
	peer, _ := netip.AddrFromSlice(c.Context().RemoteIP())
	peer = peer.Unmap()
	if trustedProxy.IsValid() && peer == trustedProxy {
		// The trusted Nginx peer overwrites X-Real-IP with its client address.
		client, err := netip.ParseAddr(c.Get("X-Real-IP"))
		if err == nil && client.Zone() == "" {
			return client.Unmap()
		}
	}
	return peer
}
