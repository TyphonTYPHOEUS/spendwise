package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const gateway = "https://gw-openapi.zhidemai.com"
const maxResponse = 4 * 1024 * 1024

type searchResult struct {
	Source    string              `json:"source"`
	Kind      string              `json:"kind"`
	Retrieved string              `json:"retrieved_at"`
	Rows      []map[string]string `json:"rows"`
}

var allowedWords = regexp.MustCompile(`^[\p{L}\p{N}_ .+()（）【】/×-]+$`)
var hasWord = regexp.MustCompile(`[\p{L}\p{N}_]`)
var private = regexp.MustCompile(`(?i)//|www\.|[\p{L}\p{N}_]+\.[a-z]{2,}\b|([\p{Nd}][ -]*){11}|收件人|手机号|订单号|家庭住址`)

func keyword(input string) string {
	if utf8.RuneCountInString(input) > 72 || !hasWord.MatchString(input) ||
		!allowedWords.MatchString(input) || private.MatchString(input) {
		return ""
	}
	return strings.Join(strings.Fields(input), " ")
}

func newClient() *http.Client {
	// No proxy from environment, redirects, shared keepalive connections or retries.
	return &http.Client{
		Timeout: 30 * time.Second,
		Transport: &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12},
			DisableKeepAlives: true, DisableCompression: true, MaxResponseHeaderBytes: 128 << 10},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func apiError(status string) reply {
	switch status {
	case "401":
		return failure("unauthorized")
	case "403":
		return failure("forbidden")
	case "408", "504":
		return failure("timeout")
	case "422":
		return failure("invalid_request")
	case "429":
		return failure("limited")
	}
	return failure("remote")
}

func search(client *http.Client) searcher {
	return func(ctx context.Context, kind, query, key string, limit int) reply {
		path := "/product/v1"
		if kind == "deal" {
			path = "/hj-search/discount/v2"
		} else if kind != "product" {
			return failure("usage")
		}
		var id [16]byte
		if _, err := rand.Read(id[:]); err != nil {
			return failure("internal")
		}
		id[6] = (id[6] & 0x0f) | 0x40
		id[8] = (id[8] & 0x3f) | 0x80
		data, err := json.Marshal(map[string]string{"product_query": query, "request_from": "haina", "question_id": hex.EncodeToString(id[:])})
		if err != nil {
			return failure("internal")
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, gateway+path, bytes.NewReader(data))
		if err != nil {
			return failure("network")
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("x-api-key", key)
		res, err := client.Do(req)
		if err != nil {
			return netFailure(err)
		}
		defer res.Body.Close()
		if res.StatusCode >= 300 && res.StatusCode < 400 {
			return failure("redirect")
		}
		if res.StatusCode != 200 {
			return apiError(strconv.Itoa(res.StatusCode))
		}
		raw, err := io.ReadAll(io.LimitReader(res.Body, maxResponse+1))
		if err != nil {
			return netFailure(err)
		}
		if len(raw) > maxResponse || !utf8.Valid(raw) || bytes.Contains(raw, []byte(key)) {
			return failure("response")
		}
		return decodeResults(kind, raw, limit, key)
	}
}

func netFailure(err error) reply {
	if errors.Is(err, context.DeadlineExceeded) {
		return failure("timeout")
	}
	return failure("network")
}

// Keep only public shopping fields. No arbitrary attributes or links are executed.
func scalar(v any) string {
	switch t := v.(type) {
	case json.Number:
		return t.String()
	case string:
		return t
	default:
		return ""
	}
}
func field(v any) string {
	s := strings.Join(strings.Fields(scalar(v)), " ")
	if s == "" || strings.EqualFold(s, "null") || strings.EqualFold(s, "undefined") || strings.IndexFunc(s, unicode.IsControl) >= 0 {
		return ""
	}
	if utf8.RuneCountInString(s) > 500 {
		return string([]rune(s)[:499]) + "…"
	}
	return s
}
func httpsLink(v any) string {
	s, ok := v.(string)
	if !ok || len(s) > 4096 || !strings.HasPrefix(s, "https://") ||
		strings.ContainsAny(s, "<>\"\\") || strings.IndexFunc(s, unicode.IsSpace) >= 0 {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return ""
	}
	return s
}

func decodeResults(kind string, raw []byte, limit int, key string) reply {
	var response struct {
		Code any             `json:"error_code"`
		Data json.RawMessage `json:"data"`
	}
	if !json.Valid(raw) {
		return failure("response")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	if d.Decode(&response) != nil || response.Code == nil {
		return failure("response")
	}
	if code := scalar(response.Code); code != "0" {
		return apiError(code)
	}
	var data struct {
		Rows []any `json:"rows"`
	}
	d = json.NewDecoder(bytes.NewReader(response.Data))
	d.UseNumber()
	if d.Decode(&data) != nil || data.Rows == nil {
		return failure("response")
	}
	fields := []string{"title", "mall_name", "shop_name", "brand_name", "page_price", "price"}
	if kind == "deal" {
		fields = append(fields, "digital_price", "coupon", "activity", "product_buy_step", "pubdate")
	}
	items := make([]map[string]string, 0, limit)
	for _, entry := range data.Rows {
		row, ok := entry.(map[string]any)
		if !ok {
			continue
		}
		item := make(map[string]string)
		for _, k := range fields {
			value := scalar(row[k])
			if strings.Contains(value, key) {
				return failure("response")
			}
			if s := field(value); s != "" {
				item[k] = s
			}
		}
		if item["title"] == "" {
			continue
		}
		if strings.Contains(scalar(row["url"]), key) || (kind == "deal" && strings.Contains(scalar(row["direct_link"]), key)) {
			return failure("response")
		}
		if u := httpsLink(row["url"]); u != "" {
			item["url"] = u
		}
		if kind == "deal" {
			if u := httpsLink(row["direct_link"]); u != "" {
				item["direct_link"] = u
			}
		}
		for _, value := range item {
			if strings.Contains(value, key) {
				return failure("response")
			}
		}
		items = append(items, item)
		if len(items) == limit {
			break
		}
	}
	state := "ok"
	if len(items) == 0 {
		if len(data.Rows) != 0 {
			return failure("response")
		}
		state = "empty"
	}
	return reply{Status: state, searchResult: &searchResult{Source: source, Kind: kind,
		Retrieved: time.Now().UTC().Format(time.RFC3339), Rows: items}}
}
