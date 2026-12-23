package main

import (
	"context"
	"encoding/json"
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

var (
	user         = systemDLL("user32.dll")
	messageBox   = user.NewProc("MessageBoxW")
	dialogBox    = user.NewProc("DialogBoxIndirectParamW")
	endDialog    = user.NewProc("EndDialog")
	setText      = user.NewProc("SetDlgItemTextW")
	readText     = user.NewProc("GetDlgItemTextW")
	getItem      = user.NewProc("GetDlgItem")
	enableWindow = user.NewProc("EnableWindow")
	sendItem     = user.NewProc("SendDlgItemMessageW")
	setTimer     = user.NewProc("SetTimer")
	killTimer    = user.NewProc("KillTimer")
	callback     = syscall.NewCallback(dispatch)
)

const (
	wmInitDialog = 0x110
	wmCommand    = 0x111
	wmClose      = 0x10
	wmTimer      = 0x113
	emLimitText  = 0x00c5
	warning      = 0x30
	info         = 0x40
)

func notify(parent uintptr, text string, style uintptr) {
	messageBox.Call(parent, uintptr(unsafe.Pointer(wstr(text))),
		uintptr(unsafe.Pointer(wstr("省钱skill  ·  海纳"))), style)
}

func getInput(hwnd, field uintptr, limit int) string {
	// Read one extra character to reject oversized input instead of saving a truncated key.
	data := make([]uint16, limit+2)
	defer clear(data)
	n, _, _ := readText.Call(hwnd, field, uintptr(unsafe.Pointer(&data[0])), uintptr(len(data)))
	return syscall.UTF16ToString(data[:n])
}

func put(hwnd, id uintptr, s string) {
	setText.Call(hwnd, id, uintptr(unsafe.Pointer(wstr(s))))
}

// All dialog messages are handled on one locked thread. A single callback handles
// nested modals as well, without allocating a permanent Go callback per opening.
type window struct {
	id      uintptr
	onEvent func(hwnd, msg, wp uintptr) bool
}

var opening *window
var windows = make(map[uintptr]*window)

func dispatch(hwnd, msg, wp, lp uintptr) uintptr {
	if msg == wmInitDialog && opening != nil {
		opening.id = hwnd
		windows[hwnd] = opening
		instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
		if icon, _, _ := user.NewProc("LoadIconW").Call(instance, 1); icon != 0 {
			user.NewProc("SendMessageW").Call(hwnd, 0x80, 1, icon) // WM_SETICON
		}
	}
	w := windows[hwnd]
	if w == nil {
		return 0
	}
	if msg == wmClose || (msg == wmCommand && wp == cancelID) {
		endDialog.Call(hwnd, cancelID)
		return 1
	}
	if w.onEvent(hwnd, msg, wp) {
		return 1
	}
	return 0
}

func show(parent uintptr, spec dialogSpec, handler func(hwnd, msg, wp uintptr) bool) uintptr {
	data := spec.words()
	prev := opening
	w := &window{onEvent: handler}
	opening = w
	instance, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	result, _, _ := dialogBox.Call(instance, uintptr(unsafe.Pointer(&data[0])), parent, callback, 0)
	runtime.KeepAlive(data)
	delete(windows, w.id)
	opening = prev
	return result
}

type desktop struct{ owner uintptr }

func (d *desktop) enterKey(replace bool) (string, string) {
	var value string
	result := show(d.owner, keyDialog(replace), func(hwnd, msg, wp uintptr) bool {
		switch {
		case msg == wmInitDialog:
			sendItem.Call(hwnd, keyID, emLimitText, 1025, 0)
			return true
		case msg == wmCommand && wp == okID:
			s := getInput(hwnd, keyID, 1024)
			if !validKey(s) {
				notify(hwnd, messages["invalid_key"], warning)
				return true
			}
			value = s
			put(hwnd, keyID, "")
			endDialog.Call(hwnd, okID)
			return true
		}
		return false
	})
	if result == cancelID {
		return "", "cancelled"
	}
	if result != okID {
		return "", "windows_ui"
	}
	return value, ""
}
func confirm(parent uintptr, spec dialogSpec) bool {
	result := show(parent, spec, func(h, msg, wp uintptr) bool {
		if msg == wmCommand && wp == okID {
			endDialog.Call(h, okID)
			return true
		}
		return msg == wmInitDialog
	})
	return result == okID
}

func (d *desktop) confirmRemoval() bool {
	return confirm(d.owner, confirmation("移除海纳 Key", "移除本机当前账户的海纳 Key？\r\n海纳后台和其他设备不受影响。", "保留 Key", "确认移除"))
}

func showAbout(hwnd uintptr) {
	show(hwnd, aboutDialog(), func(h, msg, wp uintptr) bool {
		if msg == wmCommand && wp == okID {
			endDialog.Call(h, okID)
			return true
		}
		return msg == wmInitDialog
	})
}

func enableSearchControls(hwnd, enabled uintptr) {
	for _, id := range []uintptr{okID, dealID, queryID, changeID, removeID, checkID} {
		ctl, _, _ := getItem.Call(hwnd, id)
		enableWindow.Call(ctl, enabled)
	}
}

func (d *desktop) home(a app, saved bool) {
	defer func() { d.owner = 0 }()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan reply, 1)
	busy := false
	result := show(0, homeDialog(saved), func(h, msg, wp uintptr) bool {
		switch msg {
		case wmInitDialog:
			d.owner = h
			sendItem.Call(h, queryID, emLimitText, 145, 0)
			return true
		case wmTimer:
			if !busy || wp != 1 {
				return false
			}
			select {
			case r := <-finished:
				killTimer.Call(h, 1)
				busy = false
				enableSearchControls(h, 1)
				put(h, statusID, ready)
				put(h, resultID, describe(r))
				sendItem.Call(h, resultID, 0xb1, 0, 0) // EM_SETSEL, scroll to top
				sendItem.Call(h, resultID, 0xb7, 0, 0)
			default:
			}
			return true
		case wmCommand:
			if wp == aboutID {
				showAbout(h)
				return true
			}
			if busy {
				return false
			}
			switch wp {
			case okID, dealID:
				query := keyword(getInput(h, queryID, 144))
				if query == "" {
					notify(h, messages["query"], warning)
					return true
				}
				kind := "product"
				label := "查商品"
				if wp == dealID {
					kind, label = "deal", "查好价"
				}
				// The confirmation never contains the untrusted input or a credential.
				if !confirm(h, confirmation("确认查询", "将把商品词发给什么值得买 · 海纳。\r\n本次会使用一次查询额度，可能收费。", "暂不查询", label)) {
					return true
				}
				timer, _, _ := setTimer.Call(h, 1, 100, 0)
				if timer == 0 {
					notify(h, messages["windows_ui"], warning)
					return true
				}
				busy = true
				enableSearchControls(h, 0)
				put(h, statusID, "正在查询海纳，请稍候。关闭窗口仍可能计次。")
				put(h, resultID, "")
				go func() { finished <- a.run(ctx, []string{kind, query}) }()
				return true
			case checkID, changeID, removeID:
				action := map[uintptr]string{checkID: "check", changeID: "replace", removeID: "forget"}[wp]
				r := a.manage(action)
				switch r.Status {
				case "saved":
					put(h, resultID, welcome)
					notify(h, "海纳 Key 已保存到本机，未联网验证。", info)
				case "removed", "no_key":
					notify(h, "本机已无海纳 Key。再次打开程序可重新配置。", info)
					endDialog.Call(h, okID)
				case "readable":
					notify(h, "本机可以读取海纳 Key。未联网验证权限或余额。", info)
				case "error":
					notify(h, r.Message, warning)
				}
				return true
			}
		}
		return false
	})
	if result != okID && result != cancelID {
		notify(0, messages["windows_ui"], warning)
	}
}

func (d *desktop) launch(a app) int {
	r := a.manage("setup")
	switch r.Status {
	case "configured", "saved":
		d.home(a, r.Status == "saved")
	case "error":
		notify(0, r.Message, warning)
		return 1
	}
	return 0
}

func execute() (code int) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	gui := len(os.Args) == 1
	defer func() {
		if recover() != nil {
			if gui {
				notify(0, messages["internal"], warning)
			} else {
				_ = json.NewEncoder(os.Stdout).Encode(failure("internal"))
			}
			code = 1
		}
	}()
	d := &desktop{}
	a := app{vault: winStore{name: target}, ui: d, client: search(newClient())}
	if gui {
		return d.launch(a)
	}
	// GUI executables have no implicit console. Agents must capture the stdout pipe.
	// Do not perform a potentially billable action without a result destination.
	if _, err := os.Stdout.Stat(); err != nil {
		notify(0, "请双击程序查价。助手调用时请通过标准输出管道接收结果。未查询。", info)
		return 1
	}
	return a.command(os.Stdout, os.Args[1:])
}
func main() { os.Exit(execute()) }
