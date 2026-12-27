package main

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const inlineRetryLimit = 10 * time.Second

type deliveryPart struct {
	// Payload is retained until confirmed so edits to the DB cannot shift later
	// parts on a retry. Confirmed parts only retain the Discord message ID.
	Payload    *discordPayload `json:"payload,omitempty"`
	MessageID  string          `json:"message_id,omitempty"`
	Unknown    bool            `json:"unknown,omitempty"`
	RetryAfter time.Time       `json:"retry_after,omitzero"`
}

func deliverSlot(directory, slot string, webhook *url.URL, client *http.Client, build func() ([]discordPayload, error)) error {
	return withDeliveryFile(directory, slot, func(path string) error {
		parts, err := loadDelivery(path)
		if errors.Is(err, os.ErrNotExist) {
			payloads, err := build()
			if err != nil {
				return err
			}
			parts = make([]deliveryPart, len(payloads))
			for i := range payloads {
				parts[i].Payload = &payloads[i]
			}
			if err := saveDelivery(path, parts); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		for i := range parts {
			if parts[i].MessageID != "" {
				continue
			}
			if err := sendPart(path, parts, i, webhook, client); err != nil {
				return fmt.Errorf("Discord delivery %s part %d/%d: %w", slot, i+1, len(parts), err)
			}
		}
		return nil
	})
}

func sendPart(path string, parts []deliveryPart, index int, webhook *url.URL, client *http.Client) error {
	part := &parts[index]
	if part.Unknown {
		return errors.New("result unknown; reconcile in Discord before retrying")
	}
	for attempt := 0; attempt < 3; attempt++ {
		wait := time.Until(part.RetryAfter)
		if wait > inlineRetryLimit {
			return fmt.Errorf("rate limited until %s", part.RetryAfter.Format(time.RFC3339))
		}
		if wait > 0 {
			time.Sleep(wait)
		}
		// If the process stops after this write, Discord might have accepted the
		// request. Only a confirmed ID or a definitive rejection clears it.
		part.Unknown = true
		if err := saveDelivery(path, parts); err != nil {
			return err
		}
		response := postDiscord(client, webhook, *part.Payload)
		switch {
		case response.messageID != "":
			*part = deliveryPart{MessageID: response.messageID}
		case response.rejected:
			part.Unknown = false
			part.RetryAfter = time.Time{}
			if response.retryAfter > 0 {
				part.RetryAfter = time.Now().Add(response.retryAfter)
			}
		default:
			return fmt.Errorf("result unknown; reconcile in Discord before retrying: %w", response.err)
		}
		if err := saveDelivery(path, parts); err != nil {
			return err
		}
		if response.retryAfter == 0 {
			return response.err
		}
	}
	return fmt.Errorf("rate limited until %s", part.RetryAfter.Format(time.RFC3339))
}

func resolveDelivery(directory string, args []string) error {
	const usage = "usage: resolve YYYY-MM-DD-am|pm PART (sent MESSAGE_ID|retry)"
	if len(args) < 3 {
		return errors.New(usage)
	}
	slot := args[0]
	separator := strings.LastIndexByte(slot, '-')
	if separator < 0 {
		return errors.New(usage)
	}
	date, period := slot[:separator], slot[separator+1:]
	if _, err := time.Parse(time.DateOnly, date); err != nil || (period != "am" && period != "pm") {
		return errors.New(usage)
	}
	number, err := strconv.Atoi(args[1])
	if err != nil || number < 1 {
		return errors.New(usage)
	}
	return withDeliveryFile(directory, slot, func(path string) error {
		parts, err := loadDelivery(path)
		if err != nil {
			return err
		}
		if number > len(parts) || !parts[number-1].Unknown {
			return fmt.Errorf("Discord delivery %s part %d does not have an unknown result", slot, number)
		}
		part := &parts[number-1]
		switch {
		case len(args) == 4 && args[2] == "sent" && validMessageID(args[3]):
			*part = deliveryPart{MessageID: args[3]}
		case len(args) == 3 && args[2] == "retry":
			part.Unknown = false
			part.RetryAfter = time.Time{}
		default:
			return errors.New(usage)
		}
		return saveDelivery(path, parts)
	})
}
