package main

import (
	"fmt"
	"strings"
	"time"
	"unicode/utf16"
)

// Standard DLGTEMPLATE and DLGITEMTEMPLATE structures. Positions are font-relative
// dialog units. UTF-16 strings include the terminator. Each control starts on a DWORD.
type control struct {
	id, class  uint16
	x, y, w, h uint16
	style      uint32
	label      string
}
type dialogSpec struct {
	title string
	w, h  uint16
	items []control
}

const (
	button   = 0x80
	edit     = 0x81
	label    = 0x82
	tabStop  = 0x10000
	border   = 0x800000
	masked   = 0x20
	input    = tabStop | border | 0x80                                // ES_AUTOHSCROLL
	output   = tabStop | border | 0x200000 | 0x0800 | 0x0040 | 0x0004 // scrollable, read-only, multiline
	okID     = 1
	cancelID = 2
	keyID    = 101
	queryID  = 102
	dealID   = 103
	resultID = 104
	statusID = 105
	checkID  = 106
	changeID = 107
	removeID = 108
	aboutID  = 109
)

func (d dialogSpec) words() []uint16 {
	const style uint32 = 0x80000000 | 0x00c00000 | 0x00080000 | 0x80 | 0x40 | 0x800 // popup, caption, system menu, modal, setfont, center
	words := []uint16{uint16(style & 65535), uint16(style >> 16), 0, 0, uint16(len(d.items)), 0, 0, d.w, d.h, 0, 0}
	text := func(s string) {
		words = append(words, utf16.Encode([]rune(s))...)
		words = append(words, 0)
	}
	text(d.title)
	words = append(words, 9)
	text("Microsoft YaHei UI")
	for _, item := range d.items {
		if len(words)%2 != 0 {
			words = append(words, 0)
		}
		flags := uint32(0x50000000) | item.style // WS_CHILD | WS_VISIBLE
		words = append(words, uint16(flags), uint16(flags>>16), 0, 0, item.x, item.y, item.w, item.h, item.id, 0xffff, item.class)
		text(item.label)
		words = append(words, 0)
	}
	return words
}

func keyDialog(replace bool) dialogSpec {
	title, action := "保存海纳 Key", "保存并继续"
	notice := "保存后，同一账户下次可直接使用。"
	if replace {
		title, action, notice = "更换海纳 Key", "确认更换", "确认后替换原 Key，取消会保留原值。"
	}
	return dialogSpec{"省钱skill  ·  " + title, 304, 129, []control{
		{0xffff, label, 13, 11, 278, 13, 0, "什么值得买 · 海纳个人 API Key"},
		{keyID, edit, 13, 28, 278, 17, input | masked, ""},
		{0xffff, label, 13, 52, 278, 13, 0, "只存入本机 Windows 凭据管理器。请勿输入系统密码。"},
		{0xffff, label, 13, 67, 278, 13, 0, notice},
		{0xffff, label, 13, 96, 143, 15, 0, "设置时不联网，不消耗额度。"},
		{okID, button, 157, 94, 72, 21, tabStop | 1, action},
		{cancelID, button, 235, 94, 56, 21, tabStop, "取消"},
	}}
}

const ready = "每次确认查询会消耗一次海纳额度，可能收费。"
const welcome = "可以开始查价了。\r\n\r\n查商品  ·  查找不同店铺的候选报价。\r\n查好价  ·  查看优惠、领取步骤和适用条件。\r\n\r\n只输入商品词，不要填写链接、订单号或个人信息。\r\n查询结果可选中复制。页面价和实际到手价可能不同。"

func homeDialog(saved bool) dialogSpec {
	heading := "已配置海纳 Key    ·    输入品牌、型号和规格"
	if saved {
		heading = "海纳 Key 已保存    ·    输入品牌、型号和规格"
	}
	return dialogSpec{"省钱skill  ·  什么值得买海纳", 358, 247, []control{
		{0xffff, label, 12, 10, 334, 13, 0, heading},
		{queryID, edit, 12, 28, 201, 18, input, ""},
		{okID, button, 219, 27, 61, 20, tabStop | 1, "查商品"},
		{dealID, button, 286, 27, 60, 20, tabStop, "查好价"},
		{statusID, label, 12, 53, 334, 13, 0, ready},
		{resultID, edit, 12, 71, 334, 135, output, welcome},
		{checkID, button, 12, 216, 56, 20, tabStop, "检查 Key"},
		{changeID, button, 73, 216, 56, 20, tabStop, "更换 Key"},
		{removeID, button, 134, 216, 56, 20, tabStop, "移除 Key"},
		{aboutID, button, 243, 216, 49, 20, tabStop, "关于"},
		{cancelID, button, 297, 216, 49, 20, tabStop, "关闭"},
	}}
}

func aboutDialog() dialogSpec {
	return dialogSpec{"关于省钱skill", 339, 194, []control{
		{0xffff, label, 12, 10, 315, 13, 0, "SpendWise  " + release + "    ·    Windows 便携版"},
		{resultID, edit, 12, 28, 315, 124, output, "本机凭据存入当前账户的 Windows 凭据管理器。\r\n商品和好价由什么值得买 · 海纳提供。\r\n\r\nGo 许可协议\r\n" + strings.ReplaceAll(goLicense, "\n", "\r\n")},
		{okID, button, 269, 162, 58, 20, tabStop | 1, "确定"},
	}}
}

func describe(r reply) string {
	if r.Status == "error" {
		return r.Message
	}
	if r.Status == "empty" {
		return source + "\r\n\r\n这次没有找到候选商品。可以再试一个更简短的型号。"
	}
	if r.searchResult == nil {
		return ""
	}
	var b strings.Builder
	at, _ := time.Parse(time.RFC3339, r.Retrieved)
	fmt.Fprintf(&b, "%s    ·    %s\r\n以下为候选报价，实际价格需核对规格、运费和优惠资格。\r\n", r.Source, at.Local().Format("2006-01-02 15:04"))
	for i, row := range r.Rows {
		fmt.Fprintf(&b, "\r\n%d.  %s\r\n", i+1, row["title"])
		var shop []string
		for _, name := range []string{"mall_name", "shop_name", "brand_name"} {
			if v := row[name]; v != "" {
				shop = append(shop, v)
			}
		}
		if len(shop) > 0 {
			b.WriteString(strings.Join(shop, "  ·  ") + "\r\n")
		}
		for _, f := range [][2]string{{"page_price", "页面价"}, {"price", "报价"}, {"digital_price", "优惠价"}, {"coupon", "优惠券"}, {"activity", "活动"}, {"product_buy_step", "购买步骤"}, {"pubdate", "发布时间"}, {"url", "商品链接"}, {"direct_link", "直达链接"}} {
			if v := row[f[0]]; v != "" {
				fmt.Fprintf(&b, "%s   %s\r\n", f[1], v)
			}
		}
	}
	return b.String()
}

// Put the non-destructive choice first in the tab order and make it the default.
func confirmation(title, body, cancel, accept string) dialogSpec {
	return dialogSpec{"省钱skill  ·  " + title, 286, 87, []control{
		{0xffff, label, 13, 11, 260, 34, 0, body},
		{cancelID, button, 126, 54, 70, 21, tabStop | 1, cancel},
		{okID, button, 203, 54, 70, 21, tabStop, accept},
	}}
}
