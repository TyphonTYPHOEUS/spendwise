package main

import (
	"crypto/rand"
	"encoding/hex"
	"os"
	"os/exec"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"unsafe"
)

func TestCredentialLayout(t *testing.T) {
	var item winCredential
	actual := [5]uintptr{unsafe.Sizeof(item), unsafe.Offsetof(item.size), unsafe.Offsetof(item.blob), unsafe.Offsetof(item.persist), unsafe.Offsetof(item.user)}
	want := [5]uintptr{80, 32, 40, 48, 72}
	if unsafe.Sizeof(uintptr(0)) == 4 {
		want = [5]uintptr{52, 24, 28, 32, 48}
	}
	if actual != want {
		t.Fatalf("unexpected Win32 layout %v", actual)
	}
}

// Cross-process system test. Never address a real user entry or contact the gateway.
func TestCredentialLifecycle(t *testing.T) {
	var nonce [16]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		t.Fatal("randomness unavailable")
	}
	name := "SpendWise/OfflineTest/" + hex.EncodeToString(nonce[:])
	store := winStore{name: name}
	if exists, code := store.present(); exists || code != "" {
		t.Fatalf("temporary entry unavailable %s", code)
	}
	defer func() {
		if code := store.remove(); code != "" {
			t.Error("cleanup", code)
		}
	}()
	if code := store.write(demo); code != "" {
		t.Fatal("insert", code)
	}
	cmd := exec.Command(os.Args[0], "-test.run=^TestReadInChild$")
	cmd.Env = append(os.Environ(), "SW_TEMP_CREDENTIAL="+name)
	if err := cmd.Run(); err != nil {
		t.Fatal("child could not read and replace temporary entry", err)
	}
	value, code := store.read()
	if code != "" || value != "other-synthetic" {
		t.Fatal("replacement not visible")
	}
	if code := store.remove(); code != "" {
		t.Fatal("delete", code)
	}
	if _, code := store.read(); code != "no_key" {
		t.Fatal("entry remained")
	}
}
func TestReadInChild(t *testing.T) {
	name := os.Getenv("SW_TEMP_CREDENTIAL")
	if name == "" {
		return
	}
	if !regexp.MustCompile("^SpendWise/OfflineTest/[0-9a-f]{32}$").MatchString(name) {
		t.Fatal("invalid test name")
	}
	store := winStore{name: name}
	value, code := store.read()
	if code != "" || value != demo {
		t.Fatal("cross-process read failed")
	}
	if code := store.write("other-synthetic"); code != "" {
		t.Fatal("replace", code)
	}
}

func TestNativeDialogTemplates(t *testing.T) {
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()
	for _, spec := range []dialogSpec{keyDialog(false), keyDialog(true), homeDialog(false), homeDialog(true), aboutDialog(), confirmation("确认查询", "测试", "取消", "同意")} {
		called := false
		result := show(0, spec, func(hwnd, msg, wp uintptr) bool {
			if msg != wmInitDialog {
				return false
			}
			called = true
			for _, ctl := range spec.items {
				if ctl.id == 0xffff {
					continue
				}
				child, _, _ := getItem.Call(hwnd, uintptr(ctl.id))
				if child == 0 {
					t.Errorf("missing control %d", ctl.id)
				}
			}
			if strings.Contains(spec.title, "海纳 Key") {
				mask, _, _ := sendItem.Call(hwnd, keyID, 0xd2, 0, 0)
				if mask == 0 {
					t.Error("password masking not enabled")
				}
				put(hwnd, keyID, demo)
				if getInput(hwnd, keyID, 1024) != demo {
					t.Error("input mismatch")
				}
				put(hwnd, keyID, "")
			}
			endDialog.Call(hwnd, okID)
			return true
		})
		if !called || result != okID {
			t.Error("native dialog failed")
		}
	}
}
