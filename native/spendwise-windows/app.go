//go:generate go run github.com/tc-hib/go-winres@v0.3.3 make --arch amd64

// SpendWise is a portable Windows client. Only explicit searches use the network.
package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"io"
	"strconv"
	"strings"
)

const (
	release = "0.7.1"
	target  = "SpendWise/Haina/PersonalAPI"
	storage = "windows_credential_manager"
	source  = "什么值得买 · 海纳"
)

//go:embed LICENSE-Go.txt
var goLicense string

// Never pass OS errors, input strings, or raw responses to the UI or agent.
var messages = map[string]string{
	"usage":           "请使用 status、check、setup、replace、forget，或 product / deal 和简短商品词。请勿在命令行输入 Key。",
	"no_key":          "本机还没有保存海纳 Key。请双击 SpendWise.exe 在隐藏输入框里配置。",
	"invalid_key":     "请检查海纳 Key 是否完整，去掉空格、换行或多余字符。可选择更换 Key。",
	"windows_session": "请在本人的 Windows 桌面使用，当前登录会话无法使用凭据管理器。",
	"windows_access":  "无法完成本机凭据操作。请检查账户和系统策略，必要时先检查本机状态。",
	"windows_changed": "设置期间凭据已发生变化，本次未覆盖。请先检查当前状态。",
	"windows_ui":      "无法打开设置窗口，请在本人的 Windows 桌面重试。",
	"query":           "请只填写简短的品类、品牌、型号和规格，最多 72 个字符。请去掉链接和个人信息。",
	"unauthorized":    "鉴权未通过，请在本机核对海纳 Key 是否有效。",
	"forbidden":       "请在海纳工作台核对账号和 API 检索权限。MCP 权限单独开通。",
	"invalid_request": "海纳未接受本次请求，请检查接口参数。",
	"limited":         "可能触发限流或额度不足，请查看海纳使用统计和余额。",
	"timeout":         "查询超时，可能已经计次。未自动重试。",
	"network":         "未能完成安全连接，请检查网络和系统证书。未自动重试。",
	"redirect":        "海纳网关返回重定向，已停止查询。",
	"remote":          "海纳暂未返回可用结果，请检查账号状态和检索权限。",
	"response":        "响应格式异常，无法核实商品或价格。",
	"internal":        "未能完成操作，请检查程序和本机设置。",
}

// Distinct local and online replies keep the CLI compatible with haina.py.
type reply struct {
	Status   string `json:"status"`
	Storage  string `json:"storage,omitempty"`
	Verified *bool  `json:"online_verified,omitempty"`
	Code     string `json:"code,omitempty"`
	Message  string `json:"message,omitempty"`
	*searchResult
}

func local(state string) reply {
	return reply{Status: state, Storage: storage, Verified: new(bool)}
}
func failure(code string) reply {
	if messages[code] == "" {
		code = "internal"
	}
	return reply{Status: "error", Code: code, Message: messages[code]}
}

type credentials interface {
	present() (bool, string)
	read() (string, string)
	write(key string) string
	remove() string
}

type prompt interface {
	enterKey(replace bool) (value, code string)
	confirmRemoval() bool
}

type app struct {
	vault  credentials
	ui     prompt
	client searcher
}
type searcher func(context.Context, string, string, string, int) reply

func validKey(value string) bool {
	if len(value) == 0 || len(value) > 1024 {
		return false
	}
	for i := 0; i < len(value); i++ {
		if value[i] < '!' || value[i] > '~' {
			return false
		}
	}
	return true
}

func (a app) manage(action string) reply {
	if action == "check" {
		key, code := a.vault.read()
		if code != "" {
			return failure(code)
		}
		if !validKey(key) {
			return failure("invalid_key")
		}
		return local("readable")
	}
	exists, code := a.vault.present()
	if code != "" {
		return failure(code)
	}
	switch action {
	case "status":
		if exists {
			return local("configured")
		}
		return local("no_key")
	case "forget":
		if !exists {
			return local("no_key")
		}
		if !a.ui.confirmRemoval() {
			return local("cancelled")
		}
		if code = a.vault.remove(); code != "" {
			return failure(code)
		}
		present, code := a.vault.present()
		if code != "" || present {
			return failure("windows_access")
		}
		return local("removed")
	case "setup", "replace":
		if exists && action == "setup" {
			return local("configured")
		}
		key, code := a.ui.enterKey(exists)
		if code == "cancelled" {
			return local("cancelled")
		}
		if code != "" {
			return failure(code)
		}
		if !validKey(key) {
			return failure("invalid_key")
		}
		// Do not silently replace a record created while the setup dialog was open.
		present, code := a.vault.present()
		if code != "" {
			return failure(code)
		}
		if present != exists {
			return failure("windows_changed")
		}
		if code = a.vault.write(key); code != "" {
			return failure(code)
		}
		stored, code := a.vault.read()
		if code != "" || stored != key {
			return failure("windows_access")
		}
		return local("saved")
	}
	return failure("usage")
}

func (a app) run(ctx context.Context, args []string) reply {
	if len(args) == 1 {
		switch args[0] {
		case "status", "check", "setup", "replace", "forget":
			return a.manage(args[0])
		}
	}
	if (len(args) != 2 && len(args) != 4) || (args[0] != "product" && args[0] != "deal") {
		return failure("usage")
	}
	limit := 5
	if len(args) == 4 {
		n, err := strconv.Atoi(args[3])
		if args[2] != "--limit" || err != nil || n < 1 || n > 10 {
			return failure("usage")
		}
		limit = n
	}
	query := keyword(args[1])
	if query == "" {
		return failure("query")
	}
	key, code := a.vault.read()
	if code != "" {
		return failure(code)
	}
	if !validKey(key) {
		return failure("invalid_key")
	}
	if strings.Contains(query, key) {
		return failure("query")
	}
	return a.client(ctx, args[0], query, key, limit)
}

func (a app) command(out io.Writer, args []string) int {
	if len(args) == 1 && args[0] == "--license" {
		if _, err := io.WriteString(out, goLicense); err != nil {
			return 1
		}
		return 0
	}
	r := a.run(context.Background(), args)
	if err := json.NewEncoder(out).Encode(r); err != nil || r.Status == "error" {
		return 1
	}
	return 0
}

// v0.5.0 used printable ASCII stored as a bounded UTF-16LE blob, without a terminator.
func keyBlob(key string) []byte {
	buf := make([]byte, 2*len(key))
	for i := 0; i < len(key); i++ {
		buf[2*i] = key[i]
	}
	return buf
}

func parseBlob(blob []byte) (string, string) {
	if len(blob) < 2 || len(blob) > 2048 || len(blob)%2 != 0 {
		return "", "invalid_key"
	}
	buf := make([]byte, len(blob)/2)
	defer clear(buf)
	for i := range buf {
		if blob[i*2+1] != 0 || blob[i*2] < '!' || blob[i*2] > '~' {
			return "", "invalid_key"
		}
		buf[i] = blob[i*2]
	}
	return string(buf), ""
}
