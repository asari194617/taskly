package server

import (
	"strings"

	"github.com/gofiber/fiber/v2"
)

const (
	apiOrigin = "https://api.taskly.iy0306.com"
	apiDocs   = "https://cdn.taskly.iy0306.com/docs/api/"
	tasklyWeb = "https://taskly.iy0306.com"
)

func registerAgentDiscovery(app *fiber.App) {
	app.Get("/", func(c *fiber.Ctx) error {
		c.Set(fiber.HeaderLink, "<"+apiDocs+`openapi.yaml>; rel="service-desc", <`+tasklyWeb+`/.well-known/api-catalog>; rel="api-catalog"`)
		c.Set("X-Robots-Tag", "noindex, nofollow")
		c.Set(fiber.HeaderCacheControl, "no-store")
		c.Vary(fiber.HeaderAccept)
		if strings.EqualFold(strings.TrimSpace(c.Get(fiber.HeaderAccept)), "text/markdown") {
			c.Set(fiber.HeaderContentType, "text/markdown; charset=utf-8")
			return c.SendString("# Taskly REST API\n\n課題を取得・操作するための API です。公開 REST API の利用には、Taskly の設定から発行した API キーが必要です。\n\n[API リファレンス](" + apiDocs + "index.html)\n")
		}
		return c.JSON(fiber.Map{"service": "Taskly REST API", "documentation": apiDocs + "index.html", "openapi": apiDocs + "openapi.yaml"})
	})
	app.Get("/robots.txt", func(c *fiber.Ctx) error {
		c.Set(fiber.HeaderContentType, "text/plain; charset=utf-8")
		return c.SendString("User-agent: *\nAllow: /\nContent-Signal: search=no, ai-train=no, ai-input=yes\nSitemap: " + apiOrigin + "/sitemap.xml\n")
	})
	app.Get("/sitemap.xml", func(c *fiber.Ctx) error {
		c.Set(fiber.HeaderContentType, "application/xml; charset=utf-8")
		return c.SendString(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>` + apiOrigin + `/</loc></url></urlset>`)
	})
	for _, path := range []string{
		"/.well-known/api-catalog", "/.well-known/ai-catalog.json", "/.well-known/ard.json",
		"/.well-known/agent-card.json", "/.well-known/agent-skills/index.json",
		"/.well-known/agent-skills/taskly-mcp/SKILL.md",
	} {
		app.Get(path, func(c *fiber.Ctx) error {
			return c.Redirect(tasklyWeb+path, fiber.StatusTemporaryRedirect)
		})
	}
}
