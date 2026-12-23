package main

import (
	"path/filepath"
	"runtime"
	"syscall"
	"unsafe"
)

var kernel = syscall.NewLazyDLL("kernel32.dll")

// Resolve the Win32 API libraries relative to the OS, never the download directory.
func systemDLL(name string) *syscall.LazyDLL {
	var buf [32768]uint16
	n, _, _ := kernel.NewProc("GetSystemDirectoryW").Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if n == 0 || n >= uintptr(len(buf)) {
		panic("Windows system directory unavailable")
	}
	return syscall.NewLazyDLL(filepath.Join(syscall.UTF16ToString(buf[:n]), name))
}

var (
	advapi     = systemDLL("advapi32.dll")
	credRead   = advapi.NewProc("CredReadW")
	credWrite  = advapi.NewProc("CredWriteW")
	credDelete = advapi.NewProc("CredDeleteW")
	credFree   = advapi.NewProc("CredFree")
)

const (
	generic      = 1
	persistLocal = 2
	notFound     = syscall.Errno(1168)
	noSession    = syscall.Errno(1312)
)

type winCredential struct {
	flags, kind    uint32
	name, comment  *uint16
	last           [2]uint32
	size           uint32
	blob           *byte
	persist, count uint32
	attributes     uintptr
	alias, user    *uint16
}

type winStore struct{ name string }

func wstr(s string) *uint16 {
	p, err := syscall.UTF16PtrFromString(s)
	if err != nil {
		return nil
	}
	return p
}

func accessError(err error) string {
	if err == noSession {
		return "windows_session"
	}
	return "windows_access"
}

func (s winStore) lookup(presenceOnly bool) (string, string) {
	var p *winCredential
	ok, _, err := credRead.Call(uintptr(unsafe.Pointer(wstr(s.name))), generic, 0, uintptr(unsafe.Pointer(&p)))
	if ok == 0 {
		if err == notFound {
			return "", "no_key"
		}
		return "", accessError(err)
	}
	if p == nil {
		return "", "windows_access"
	}
	defer credFree.Call(uintptr(unsafe.Pointer(p)))
	if presenceOnly {
		return "", ""
	}
	if p.blob == nil || p.size < 2 || p.size > 2048 || p.size%2 != 0 {
		return "", "invalid_key"
	}
	return parseBlob(unsafe.Slice(p.blob, int(p.size)))
}

func (s winStore) present() (bool, string) {
	_, code := s.lookup(true)
	if code == "no_key" {
		return false, ""
	}
	return code == "", code
}
func (s winStore) read() (string, string) { return s.lookup(false) }

func (s winStore) write(key string) string {
	if !validKey(key) {
		return "invalid_key"
	}
	blob := keyBlob(key)
	defer clear(blob)
	item := winCredential{kind: generic, name: wstr(s.name), comment: wstr("省钱skill · 什么值得买海纳 API"),
		user: wstr("personal"), persist: persistLocal, size: uint32(len(blob)), blob: &blob[0]}
	ok, _, err := credWrite.Call(uintptr(unsafe.Pointer(&item)), 0)
	runtime.KeepAlive(&item)
	if ok == 0 {
		return accessError(err)
	}
	return ""
}
func (s winStore) remove() string {
	ok, _, err := credDelete.Call(uintptr(unsafe.Pointer(wstr(s.name))), generic, 0)
	if ok == 0 && err != notFound {
		return accessError(err)
	}
	return ""
}
