package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"testing"
)

type transportFunc func(*http.Request) (*http.Response, error)

func (f transportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func mockHTTP(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Status: fmt.Sprintf("%d mock", status),
		Header: http.Header{"Location": []string{"https://other.invalid/"}}, Body: io.NopCloser(strings.NewReader(body))}
}

func TestOneFixedGatewayRequest(t *testing.T) {
	v := &fakeLocal{value: demo}
	c := newClient()
	secure, ok := c.Transport.(*http.Transport)
	if !ok || secure.Proxy != nil || secure.TLSClientConfig.InsecureSkipVerify ||
		!secure.DisableKeepAlives || c.Timeout == 0 {
		t.Fatal("transport defaults")
	}
	a := app{v, v, search(c)}
	n := 0
	for _, item := range [][2]string{{"product", "/product/v1"}, {"deal", "/hj-search/discount/v2"}} {
		c.Transport = transportFunc(func(req *http.Request) (*http.Response, error) {
			n++
			if req.Method != "POST" || req.URL.String() != gateway+item[1] || req.Header.Get("x-api-key") != demo {
				t.Error("host or auth")
			}
			var payload map[string]string
			if json.NewDecoder(req.Body).Decode(&payload) != nil || len(payload) != 3 ||
				payload["request_from"] != "haina" || payload["product_query"] != "样品 256GB" ||
				!regexp.MustCompile("^[0-9a-f]{32}$").MatchString(payload["question_id"]) {
				t.Error("unexpected request")
			}
			return mockHTTP(200, `{"error_code":"0","data":{"rows":[{},{"title":"  测试  A  ","price":99,"mall_name":"商城","url":"https://example.test/item","hidden":"sensitive","coupon":"限时","direct_link":"https://example.test/go","activity":"新人","digital_price":"89","product_buy_step":"领券","pubdate":"今天"},{"title":"more"}]}}`), nil
		})
		r := invoke(t, a, "ok", item[0], "样品  256GB", "--limit", "1")
		values := r["rows"].([]any)
		if len(values) != 1 {
			t.Fatal("limit")
		}
		first := values[0].(map[string]any)
		if first["title"] != "测试 A" || first["price"] != "99" || first["hidden"] != nil ||
			first["url"] != "https://example.test/item" {
			t.Fatal("bad result filtering")
		}
		for _, f := range []string{"coupon", "activity", "digital_price", "product_buy_step", "direct_link", "pubdate"} {
			if (first[f] != nil) != (item[0] == "deal") {
				t.Fatalf("field %s", f)
			}
		}
	}
	if n != 2 || v.prompts != 0 {
		t.Fatal("duplicate request")
	}
}

func TestNoRedirectRetryOrRawErrors(t *testing.T) {
	v := &fakeLocal{value: demo}
	c := newClient()
	a := app{v, v, search(c)}
	for _, tc := range []struct {
		status     int
		body, code string
	}{
		{302, "", "redirect"}, {307, "", "redirect"}, {401, demo, "unauthorized"}, {403, "", "forbidden"},
		{408, "", "timeout"}, {422, "", "invalid_request"}, {429, "", "limited"}, {500, demo, "remote"}, {504, "", "timeout"},
		{200, `{"error_code":403}`, "forbidden"}, {200, `{"error_code":"429","data":null}`, "limited"},
		{200, `{"error_code":0,"data":{"rows":[]}}`, "empty"},
		{200, `{"error_code":0,"data":{"rows":[false,{},{"title":true}]}}`, "response"},
		{200, `{"error_code":0,"data":{"rows":null}}`, "response"},
		{200, `{"error_code":0,"data":{"rows":[]}}junk`, "response"},
		{200, `{"error_code":0,"data":{"rows":[{"title":"synthetic-Case_ABC+\u002f9=%"}]}}`, "response"},
		{200, `{"error_code":0,"data":{"rows":[{"title":"样品","url":"https://shop.test/synthetic-Case_ABC+\u002f9=%"}]}}`, "response"},
		{200, `{"error_code":0,"data":{"rows":[]},"other":"` + demo + `"}`, "response"},
		{200, "not JSON", "response"}, {200, strings.Repeat("x", maxResponse+1), "response"},
	} {
		n := 0
		c.Transport = transportFunc(func(*http.Request) (*http.Response, error) { n++; return mockHTTP(tc.status, tc.body), nil })
		invoke(t, a, tc.code, "product", "样品")
		if n != 1 {
			t.Fatal("redirect or retry", tc.status)
		}
	}
	for _, fail := range []struct {
		err  error
		code string
	}{{context.DeadlineExceeded, "timeout"}, {fmt.Errorf("diagnostic %s", demo), "network"}} {
		n := 0
		c.Transport = transportFunc(func(*http.Request) (*http.Response, error) { n++; return nil, fail.err })
		invoke(t, a, fail.code, "deal", "样品")
		if n != 1 {
			t.Fatal("retried")
		}
	}
	if v.writes+v.removes != 0 || v.value != demo {
		t.Fatal("server error changed key")
	}
}

func TestNoUnsafeLinksOrFieldInjection(t *testing.T) {
	for _, s := range []string{"https://example.test/white space", "javascript:example", "https://person:pass@test", "file://example", "http://example", "https://", "https://x\\evil", "https://x\n"} {
		if httpsLink(s) != "" {
			t.Error("unsafe link", s)
		}
	}
	for _, v := range []any{true, nil, []int{1}, "void\x00field", "null", "undefined"} {
		if field(v) != "" {
			t.Error("invalid field", v)
		}
	}
}
