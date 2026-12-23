package main

import (
	"strings"
	"testing"
	"unicode/utf16"
)

func TestDialogWords(t *testing.T) {
	for _, d := range []dialogSpec{keyDialog(false), keyDialog(true), homeDialog(true), homeDialog(false), aboutDialog(), confirmation("确认查询", "测试", "取消", "同意")} {
		words := d.words()
		cursor := 11
		readString := func() string {
			start := cursor
			for words[cursor] != 0 {
				cursor++
			}
			cursor++
			return string(utf16.Decode(words[start : cursor-1]))
		}
		if words[4] != uint16(len(d.items)) || readString() != d.title {
			t.Fatal("bad header")
		}
		cursor++
		if readString() != "Microsoft YaHei UI" {
			t.Fatal("missing font")
		}
		for _, c := range d.items {
			if cursor%2 != 0 {
				cursor++
			}
			if words[cursor+8] != c.id || words[cursor+9] != 0xffff || words[cursor+10] != c.class {
				t.Fatal("invalid control layout")
			}
			if c.x+c.w > d.w || c.y+c.h > d.h {
				t.Fatal("control outside dialog")
			}
			if c.id == keyID && (words[cursor]&masked == 0 || c.label != "") {
				t.Fatal("key must be blank and masked")
			}
			if c.id == resultID && words[cursor]&0x0800 == 0 {
				t.Fatal("results must be read-only")
			}
			cursor += 11
			if readString() != c.label || words[cursor] != 0 {
				t.Fatal("unexpected text")
			}
			cursor++
		}
		if cursor != len(words) {
			t.Fatal("trailing template data")
		}
	}
}

func TestDesktopResults(t *testing.T) {
	r := reply{Status: "ok", searchResult: &searchResult{source, "deal", "2026-12-01T12:00:00Z", []map[string]string{
		{"title": "测试商品", "page_price": "1100", "digital_price": "990", "activity": "会员专享", "url": "https://example.test/", "coupon": "限时领取", "product_buy_step": "用户自行领取", "untrusted": "private"},
	}}}
	s := describe(r)
	for _, value := range []string{source, "测试商品", "页面价", "1100", "优惠价", "990", "会员专享", "https://example.test/", "限时领取", "用户自行领取"} {
		if !strings.Contains(s, value) {
			t.Errorf("missing %s", value)
		}
	}
	if strings.Contains(s, "private") || !strings.Contains(describe(reply{Status: "empty"}), "没有找到") ||
		describe(failure("limited")) != messages["limited"] {
		t.Fatal("unexpected display")
	}
}
