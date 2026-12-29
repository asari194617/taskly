package facade

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
)

const guideURL = "https://taskly.iy0306.com/guide/mcp/"
const tasklySite = "https://taskly.iy0306.com"

func registerDiscovery(mux *http.ServeMux, resource string) {
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Robots-Tag", "noindex, nofollow")
		w.Header().Set("Link", "<"+guideURL+`>; rel="service-doc", <`+tasklySite+`/.well-known/ai-catalog.json>; rel="ai-catalog"`)
		w.Header().Add("Vary", "Accept")
		if strings.EqualFold(strings.TrimSpace(r.Header.Get("Accept")), "text/markdown") {
			w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
			_, _ = io.WriteString(w, "# Taskly MCP\n\nStreamable HTTP の MCP サーバーです。接続には Taskly の認可が必要です。\n\n[接続ガイド]("+guideURL+")\n")
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"service": "Taskly MCP", "endpoint": "/mcp", "documentation": guideURL})
	})
	if resource == "" {
		return
	}
	serverCard := map[string]any{
		"$schema":     "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
		"name":        "com.iy0306.taskly/mcp",
		"title":       "Taskly MCP",
		"version":     "1.0.0",
		"description": "Manage Taskly assignments and check class timetables and academic events.",
		"remotes":     []map[string]string{{"type": "streamable-http", "url": resource}},
	}
	mux.HandleFunc("GET /mcp/server-card", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/mcp-server-card+json")
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Cache-Control", "public, max-age=3600")
		_ = json.NewEncoder(w).Encode(serverCard)
	})
	mux.HandleFunc("GET /.well-known/mcp/server-card.json", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/mcp/server-card", http.StatusTemporaryRedirect)
	})
	for _, path := range []string{
		"/.well-known/api-catalog", "/.well-known/ai-catalog.json", "/.well-known/ard.json",
		"/.well-known/agent-card.json", "/.well-known/agent-skills/index.json",
		"/.well-known/agent-skills/taskly-mcp/SKILL.md",
	} {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, tasklySite+path, http.StatusTemporaryRedirect)
		})
	}
	mux.HandleFunc("GET /robots.txt", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		site := strings.TrimSuffix(resource, "/mcp")
		_, _ = io.WriteString(w, "User-agent: *\nAllow: /\nContent-Signal: search=no, ai-train=no, ai-input=yes\nSitemap: "+site+"/sitemap.xml\n")
	})
	mux.HandleFunc("GET /sitemap.xml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/xml; charset=utf-8")
		site := strings.TrimSuffix(resource, "/mcp")
		_, _ = io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>`+site+`/</loc></url></urlset>`)
	})
}
