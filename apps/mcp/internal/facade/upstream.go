package facade

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"time"
)

type upstream struct {
	base   *url.URL
	client *http.Client
}

func newUpstream(baseURL string) (upstream, error) {
	base, err := url.Parse(baseURL)
	if err != nil || base.Host == "" || (base.Scheme != "http" && base.Scheme != "https") {
		return upstream{}, errors.New("invalid TASKLY_API_BASE_URL")
	}
	return upstream{base: base, client: &http.Client{
		Timeout: 10 * time.Second,
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}}, nil
}

func (u upstream) ready(ctx context.Context) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.base.ResolveReference(&url.URL{Path: "/readyz"}).String(), nil)
	if err != nil {
		return false
	}
	res, err := u.client.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	_, err = io.Copy(io.Discard, res.Body)
	return err == nil && res.StatusCode >= 200 && res.StatusCode < 300
}

func (u upstream) requestWithIdentity(ctx context.Context, user identity, method string, path *url.URL, body []byte) (int, json.RawMessage, error) {
	req, err := http.NewRequestWithContext(ctx, method, u.base.ResolveReference(path).String(), bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	if user.oauth {
		req.Header.Set("X-MCP-OAuth-Token", user.token)
	} else {
		req.Header.Set("X-MCP-Token", user.token)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := u.client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		return 0, nil, err
	}
	if len(data) > 0 && !json.Valid(data) {
		data, err = json.Marshal(errorBody{Error: string(data)})
	}
	return res.StatusCode, data, err
}
