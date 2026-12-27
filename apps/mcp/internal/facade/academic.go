package facade

import (
	"net/http"
	"net/url"
)

func (s server) academic(path string) func(http.ResponseWriter, *http.Request, identity) {
	return func(w http.ResponseWriter, r *http.Request, user identity) {
		w.Header().Set("Cache-Control", "no-store")
		upstream := &url.URL{Path: path, RawQuery: r.URL.RawQuery}
		data, ok := s.forward(w, r, user, upstream, nil, http.StatusOK, "academic API unavailable")
		if ok {
			writeJSON(w, http.StatusOK, data)
		}
	}
}
