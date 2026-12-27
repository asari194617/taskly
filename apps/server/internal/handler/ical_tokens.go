package handler

import (
	"errors"
	"io"
	"time"

	"github.com/asari194617/taskly/apps/server/internal/domain"
	"github.com/asari194617/taskly/apps/server/internal/icalfeed"
	utils "github.com/asari194617/taskly/apps/server/internal/utils"
	"github.com/gofiber/fiber/v2"
)

func (h *Handler) RegisterIcalTokensRoutes(router fiber.Router) {
	// iCal token management under settings
	router.Get("/", func(c *fiber.Ctx) error {
		c.Set(fiber.HeaderCacheControl, "private, no-store")
		u := c.Locals("user").(*domain.User)
		var items []domain.IcalKey
		if err := h.db.Where("user_id = ?", u.ID).Order("id DESC").Find(&items).Error; err != nil {
			return c.Status(500).JSON(fiber.Map{"error": "db"})
		}
		out := make([]map[string]any, 0, len(items))
		for _, it := range items {
			scope := icalfeed.ScopeOf(it.Token)
			out = append(out, map[string]any{
				"id":          it.ID,
				"description": it.Description,
				"url":         icalfeed.URL(it),
				"kind":        scope.Kind,
				"cohort_id":   scope.CohortID,
				"created_at":  it.CreatedAt,
				"expires_at":  it.ExpiresAt,
			})
		}
		return c.JSON(out)
	})

	router.Post("/", func(c *fiber.Ctx) error {
		c.Set(fiber.HeaderCacheControl, "private, no-store")
		u := c.Locals("user").(*domain.User)
		var body struct {
			Description *string    `json:"description"`
			ExpiresAt   *time.Time `json:"expires_at"`
			Kind        string     `json:"kind"`
			CohortID    string     `json:"cohort_id"`
		}
		if err := utils.ParseJSONStrict(c, &body); err != nil && !errors.Is(err, io.EOF) {
			return c.Status(400).JSON(fiber.Map{"error": "invalid iCal settings"})
		}
		rec, err := icalfeed.Issue(c.UserContext(), h.db, u.ID, icalfeed.Scope{Kind: body.Kind, CohortID: body.CohortID}, body.Description, body.ExpiresAt)
		switch {
		case errors.Is(err, icalfeed.ErrInvalidDescription):
			return utils.ValidationError(c, map[string]string{"description": "too long"})
		case errors.Is(err, icalfeed.ErrInvalidScope):
			return c.Status(400).JSON(fiber.Map{"error": err.Error()})
		case err != nil:
			return err
		}
		return c.Status(201).JSON(fiber.Map{"id": rec.ID, "url": icalfeed.URL(rec)})
	})

	router.Delete("/:id", func(c *fiber.Ctx) error {
		u := c.Locals("user").(*domain.User)
		if err := h.db.Where("id = ? AND user_id = ?", c.Params("id"), u.ID).Delete(&domain.IcalKey{}).Error; err != nil {
			return c.Status(500).JSON(fiber.Map{"error": "db"})
		}
		return c.SendStatus(204)
	})
}
