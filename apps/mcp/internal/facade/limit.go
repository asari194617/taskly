package facade

import (
	"net"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const requestsPerMinute = 300

type peerWindow struct {
	count int
	until time.Time
}

type peerLimiter struct {
	mu      sync.Mutex
	peers   map[string]peerWindow
	sweepAt time.Time
}

func (l *peerLimiter) take(peer string, now time.Time) (remaining int, until time.Time, allowed bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if !now.Before(l.sweepAt) {
		for ip, window := range l.peers {
			if !now.Before(window.until) {
				delete(l.peers, ip)
			}
		}
		l.sweepAt = now.Add(time.Minute)
	}

	window := l.peers[peer]
	if !now.Before(window.until) {
		window = peerWindow{until: now.Add(time.Minute)}
	}
	if window.count == requestsPerMinute {
		return 0, window.until, false
	}
	window.count++
	l.peers[peer] = window
	return requestsPerMinute - window.count, window.until, true
}

func (l *peerLimiter) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if (r.Method == http.MethodGet || r.Method == http.MethodHead) && r.URL.EscapedPath() == "/healthz" {
			next.ServeHTTP(w, r)
			return
		}
		peer, _, err := net.SplitHostPort(r.RemoteAddr)
		if err != nil {
			peer = r.RemoteAddr
		}
		now := time.Now()
		remaining, until, allowed := l.take(peer, now)
		reset := strconv.FormatInt(int64((until.Sub(now)+time.Second-1)/time.Second), 10)
		w.Header().Set("X-RateLimit-Limit", strconv.Itoa(requestsPerMinute))
		w.Header().Set("X-RateLimit-Remaining", strconv.Itoa(remaining))
		w.Header().Set("X-RateLimit-Reset", reset)
		if !allowed {
			w.Header().Set("Retry-After", reset)
			writeError(w, http.StatusTooManyRequests, "rate limit exceeded")
			return
		}
		next.ServeHTTP(w, r)
	})
}
