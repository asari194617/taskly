package main

import (
	"cmp"
	"fmt"
	"slices"
	"strings"
	"time"

	dcCommon "github.com/asari194617/taskly/batches/notifications/delivery-channels/common"
)

const (
	maxEmbeds      = 10
	maxEmbedText   = 6000
	maxTitle       = 256
	maxDescription = 4096
)

type discordEmbed struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Color       int    `json:"color"`
}

type discordPayload struct {
	Content         string          `json:"content"`
	Embeds          []discordEmbed  `json:"embeds"`
	AllowedMentions discordMentions `json:"allowed_mentions"`
}

type discordMentions struct {
	Parse []string `json:"parse"`
}

func buildPayloads(slot string, at time.Time, tasks []dcCommon.Task) []discordPayload {
	slices.SortFunc(tasks, func(a, b dcCommon.Task) int {
		if order := a.Deadline.Compare(b.Deadline); order != 0 {
			return order
		}
		return cmp.Compare(a.ID, b.ID)
	})
	var payloads []discordPayload
	var embeds []discordEmbed
	textUnits := 0
	for _, task := range tasks {
		subject := strings.TrimSpace(task.SubjectName)
		if subject == "" {
			subject = "課題"
		}
		title := task.Title
		if badges := buildBadges(task); len(badges) > 0 {
			title = "[" + strings.Join(badges, "][") + "] " + title
		}
		when, deadline := whenLabel(at, task.Deadline), deadlineLabel(task, task.Deadline)
		subject = truncateEmbedText(subject, maxDescription-embedTextUnits(when)-embedTextUnits(deadline)-2)
		embed := discordEmbed{
			Title:       truncateEmbedText(title, maxTitle),
			Description: fmt.Sprintf("%s\n%s %s", when, subject, deadline),
			Color:       0x3B82F6,
		}
		units := embedTextUnits(embed.Title) + embedTextUnits(embed.Description)
		if len(embeds) == maxEmbeds || textUnits+units > maxEmbedText {
			payloads = append(payloads, discordPayload{Embeds: embeds})
			embeds = nil
			textUnits = 0
		}
		embeds = append(embeds, embed)
		textUnits += units
	}
	if len(embeds) > 0 {
		payloads = append(payloads, discordPayload{Embeds: embeds})
	}
	for i := range payloads {
		payloads[i].Content = fmt.Sprintf("期限が近い課題のお知らせ [Taskly %s %d/%d]", slot, i+1, len(payloads))
		payloads[i].AllowedMentions.Parse = []string{}
	}
	return payloads
}

// Count UTF-16 code units so astral characters fit Discord's text limits too.
func embedTextUnits(value string) int {
	units := 0
	for _, r := range value {
		units++
		if r > 0xffff {
			units++
		}
	}
	return units
}

func truncateEmbedText(value string, limit int) string {
	if embedTextUnits(value) <= limit {
		return value
	}
	units := 0
	for index, r := range value {
		units++
		if r > 0xffff {
			units++
		}
		if units >= limit {
			return value[:index] + "…"
		}
	}
	return value
}
