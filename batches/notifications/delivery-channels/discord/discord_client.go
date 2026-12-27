package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

const defaultRetryAfter = 5 * time.Minute

type discordResponse struct {
	messageID  string
	rejected   bool
	retryAfter time.Duration
	err        error
}

func discordWebhook(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil, errors.New("invalid DISCORD_WEBHOOK_URL")
	}
	query := u.Query()
	query.Set("wait", "true")
	u.RawQuery = query.Encode()
	return u, nil
}

func postDiscord(client *http.Client, webhook *url.URL, payload discordPayload) discordResponse {
	body, err := json.Marshal(payload)
	if err != nil {
		return discordResponse{rejected: true, err: err}
	}
	req, err := http.NewRequest(http.MethodPost, webhook.String(), bytes.NewReader(body))
	if err != nil {
		return discordResponse{rejected: true, err: errors.New("could not build Discord webhook request")}
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		// net/http errors can contain the webhook token in the URL.
		return discordResponse{err: errors.New("Discord webhook response unavailable")}
	}
	defer resp.Body.Close()
	decoder := json.NewDecoder(io.LimitReader(resp.Body, 64<<10))
	switch {
	case resp.StatusCode == http.StatusTooManyRequests:
		var body struct {
			RetryAfter float64 `json:"retry_after"`
		}
		_ = decoder.Decode(&body)
		header, _ := strconv.ParseFloat(resp.Header.Get("Retry-After"), 64)
		seconds := math.Max(body.RetryAfter, header)
		retryAfter := defaultRetryAfter
		if seconds > 0 && seconds < float64(math.MaxInt64)/float64(time.Second) {
			retryAfter = time.Duration(math.Ceil(seconds * float64(time.Second)))
		}
		return discordResponse{
			rejected: true, retryAfter: retryAfter, err: errors.New("Discord webhook HTTP 429"),
		}
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		var message struct {
			ID string `json:"id"`
		}
		if decoder.Decode(&message) == nil && validMessageID(message.ID) {
			return discordResponse{messageID: message.ID}
		}
		return discordResponse{err: errors.New("Discord webhook response missing message ID")}
	default:
		return discordResponse{
			rejected: resp.StatusCode >= 400 && resp.StatusCode < 500 && resp.StatusCode != http.StatusRequestTimeout,
			err:      fmt.Errorf("Discord webhook HTTP %d", resp.StatusCode),
		}
	}
}

func validMessageID(s string) bool {
	id, err := strconv.ParseUint(s, 10, 64)
	return err == nil && id > 0
}
