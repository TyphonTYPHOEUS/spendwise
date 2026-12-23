package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

const demo = "synthetic-Case_ABC+/9=%"

type fakeLocal struct {
	value, input, deny                       string
	prompts, reads, writes, removes, lookups int
	confirm                                  bool
	during                                   func()
}

func (v *fakeLocal) present() (bool, string) { v.lookups++; return v.value != "", v.deny }
func (v *fakeLocal) read() (string, string) {
	v.reads++
	if v.deny != "" {
		return "", v.deny
	}
	if v.value == "" {
		return "", "no_key"
	}
	return v.value, ""
}
func (v *fakeLocal) write(key string) string { v.writes++; v.value = key; return "" }
func (v *fakeLocal) remove() string          { v.removes++; v.value = ""; return "" }
func (v *fakeLocal) enterKey(replace bool) (string, string) {
	v.prompts++
	if v.during != nil {
		v.during()
	}
	if v.input == "" {
		return "", "cancelled"
	}
	return v.input, ""
}
func (v *fakeLocal) confirmRemoval() bool { return v.confirm }

func offline(v *fakeLocal) app {
	return app{vault: v, ui: v, client: func(context.Context, string, string, string, int) reply { panic("unexpected query") }}
}
func invoke(t *testing.T, a app, want string, args ...string) map[string]any {
	t.Helper()
	var out bytes.Buffer
	rc := a.command(&out, args)
	if strings.Contains(out.String(), demo) || strings.Contains(out.String(), "other-synthetic") {
		t.Fatal("secret appeared in output")
	}
	var r map[string]any
	if json.Unmarshal(out.Bytes(), &r) != nil {
		t.Fatal("not JSON")
	}
	if r["status"] == "error" {
		if r["code"] != want || rc != 1 {
			t.Errorf("error %v, expected %s", r["code"], want)
		}
	} else if rc != 0 || r["status"] != want {
		t.Errorf("status %v, expected %s", r["status"], want)
	}
	return r
}
func TestSetupReuse(t *testing.T) {
	v := &fakeLocal{input: demo}
	a := offline(v)
	invoke(t, a, "no_key", "status")
	invoke(t, a, "no_key", "check")
	invoke(t, a, "no_key", "product", "测试仪")
	if v.prompts != 0 {
		t.Fatal("unexpected prompt")
	}
	got := invoke(t, a, "saved", "setup")
	if got["storage"] != storage || got["online_verified"] != false {
		t.Error("storage")
	}
	invoke(t, offline(v), "configured", "setup")
	invoke(t, a, "configured", "status")
	invoke(t, a, "readable", "check")
	if v.prompts != 1 || v.writes != 1 {
		t.Fatal("repeated setup")
	}
}
func TestReplaceAndRemove(t *testing.T) {
	v := &fakeLocal{}
	a := offline(v)
	invoke(t, a, "cancelled", "setup")
	v.value = demo
	invoke(t, a, "cancelled", "replace")
	invoke(t, a, "cancelled", "forget")
	if v.value != demo || v.writes+v.removes != 0 {
		t.Fatal("changed on cancel")
	}
	v.input = "other-synthetic"
	invoke(t, a, "saved", "replace")
	if v.value != v.input || v.writes != 1 {
		t.Fatal("replacement")
	}
	v.confirm = true
	invoke(t, a, "removed", "forget")
	invoke(t, a, "no_key", "forget")
	if v.value != "" || v.removes != 1 {
		t.Fatal("removal")
	}
}
func TestChangedWhilePrompting(t *testing.T) {
	v := &fakeLocal{input: demo}
	v.during = func() { v.value = "other-synthetic" }
	invoke(t, offline(v), "windows_changed", "setup")
	if v.writes != 0 {
		t.Fatal("overwrote new entry")
	}
}
func TestDeniedNoFallback(t *testing.T) {
	for _, code := range []string{"windows_access", "windows_session", demo} {
		v := &fakeLocal{input: demo, deny: code}
		if code == demo {
			code = "internal"
		}
		for _, op := range []string{"status", "check", "setup", "replace", "forget"} {
			invoke(t, offline(v), code, op)
		}
		invoke(t, offline(v), code, "deal", "示例")
		if v.prompts+v.removes+v.writes != 0 {
			t.Fatal("unexpected fallback")
		}
	}
}
func TestLegacyBlobs(t *testing.T) {
	for size := 1; size <= 1024; size++ {
		s := strings.Repeat("?", size)
		b := keyBlob(s)
		got, code := parseBlob(b)
		if len(b) != size*2 || code != "" || got != s {
			t.Fatal("length", size)
		}
	}
	if !bytes.Equal(keyBlob("aZ0+/"), []byte{'a', 0, 'Z', 0, '0', 0, '+', 0, '/', 0}) {
		t.Fatal("not UTF16-LE")
	}
	for _, b := range [][]byte{nil, {0}, {'a', 0, 0, 0}, {0, 0xd8}, {' ', 0}, keyBlob(strings.Repeat("a", 1025))} {
		if _, code := parseBlob(b); code != "invalid_key" {
			t.Fatal("invalid credential accepted")
		}
	}
	for _, s := range []string{"", "x\n", "a b", "密钥", strings.Repeat("x", 1025), "a\x00b"} {
		if validKey(s) {
			t.Fatal("invalid key accepted")
		}
	}
}
func TestValidationBeforeRead(t *testing.T) {
	v := &fakeLocal{value: demo}
	a := offline(v)
	for _, args := range [][]string{nil, {"setup", demo}, {"replace", demo}, {"check", demo}, {"status", demo}, {"forget", demo}, {"export"}, {"read"}, {"deal", "测试", "--limit", "0"}, {"product", "测试", "--limit", "11"}, {"--key", demo}} {
		invoke(t, a, "usage", args...)
	}
	for _, s := range []string{"", " ", strings.Repeat("测", 73), "www.example.com", "https://invalid.test", "a@b", "//x", "手机号", "订单号 1", "1-38 00 12 34 56", "桌子\n灯", "---", "shop.example", "键盘; dir"} {
		invoke(t, a, "query", "deal", s)
	}
	if v.reads+v.lookups+v.prompts != 0 {
		t.Fatal("loaded credential for invalid request")
	}
	v.value = "other-synthetic"
	invoke(t, a, "query", "product", v.value)
}
func TestBothSearchActionsReuseKey(t *testing.T) {
	v := &fakeLocal{value: demo}
	a := offline(v)
	n := 0
	for _, kind := range []string{"product", "deal"} {
		a.client = func(_ context.Context, k, q, key string, limit int) reply {
			n++
			if kind != k || q != "测试 27英寸 4K" || key != demo || limit != 2 {
				t.Error("query fields")
			}
			return reply{Status: "empty", searchResult: &searchResult{source, k, time.Now().Format(time.RFC3339), []map[string]string{}}}
		}
		r := invoke(t, a, "empty", kind, " 测试  27英寸 4K ", "--limit", "2")
		if r["source"] != source || r["kind"] != kind {
			t.Fatal("missing fields")
		}
	}
	if n != 2 || v.prompts != 0 || v.reads != 2 {
		t.Fatal("unexpected requests")
	}
}
