"""SpendWise's one Windows generic credential. No exports, enumeration or network."""
import ctypes as ct
import re


TARGET = "SpendWise/Haina/PersonalAPI"
CRED_TYPE_GENERIC = 1
CRED_PERSIST_LOCAL_MACHINE = 2  # Same Windows account on this computer, across logons.
ERROR_NOT_FOUND = 1168
ERROR_NO_SUCH_LOGON_SESSION = 1312
DWORD = ct.c_uint32
LPBYTE = ct.POINTER(ct.c_ubyte)


class Credential(ct.Structure):
    """CREDENTIALW from wincred.h, with native pointer alignment."""
    _fields_ = [
        ("Flags", DWORD), ("Type", DWORD),
        ("TargetName", ct.c_wchar_p), ("Comment", ct.c_wchar_p),
        ("LastWritten", DWORD * 2), ("CredentialBlobSize", DWORD),
        ("CredentialBlob", LPBYTE), ("Persist", DWORD), ("AttributeCount", DWORD),
        ("Attributes", ct.c_void_p), ("TargetAlias", ct.c_wchar_p), ("UserName", ct.c_wchar_p)
    ]


PCredential = ct.POINTER(Credential)


class StoreError(Exception):
    """Only fixed error codes may cross the credential boundary."""


def _api():
    # Restrict DLL resolution to the Windows system directory.
    api = ct.WinDLL("Advapi32.dll", use_last_error=True, winmode=0x800)
    api.CredReadW.argtypes = [ct.c_wchar_p, DWORD, DWORD, ct.POINTER(PCredential)]
    api.CredWriteW.argtypes = [PCredential, DWORD]
    api.CredDeleteW.argtypes = [ct.c_wchar_p, DWORD, DWORD]
    for fn in (api.CredReadW, api.CredWriteW, api.CredDeleteW):
        fn.restype = ct.c_int32
    api.CredFree.argtypes = [ct.c_void_p]
    api.CredFree.restype = None
    return api


def _failure(code):
    if code == ERROR_NO_SUCH_LOGON_SESSION:
        raise StoreError("windows_session")
    raise StoreError("windows_access")


def _validate(value):
    if not value or not re.fullmatch(r"[!-~]{1,1024}", value):
        raise StoreError("invalid_key")
    return value


class Store:
    def __init__(self):
        self.api = _api()

    def _lookup(self, presence_only):
        ptr = PCredential()
        if not self.api.CredReadW(TARGET, CRED_TYPE_GENERIC, 0, ct.byref(ptr)):
            error = ct.get_last_error()
            if error == ERROR_NOT_FOUND:
                return None
            _failure(error)
        if not ptr:
            raise StoreError("windows_access")
        try:
            if presence_only:
                return True
            record = ptr.contents
            n = record.CredentialBlobSize
            if not record.CredentialBlob or n < 2 or n > 2048 or n % 2:
                raise StoreError("invalid_key")
            # CredentialBlob is length-delimited. Never read beyond the supplied size.
            try:
                value = ct.string_at(record.CredentialBlob, n).decode("utf-16-le")
            except UnicodeError:
                raise StoreError("invalid_key") from None
            return _validate(value)
        finally:
            self.api.CredFree(ptr)

    def present(self):
        return bool(self._lookup(True))

    def read(self):
        value = self._lookup(False)
        if value is None:
            raise StoreError("no_key")
        return value

    def save(self, value, replacing):
        raw = bytearray(_validate(value), "utf-16-le")
        try:
            # Do not overwrite an entry created while the setup window was open.
            if not replacing and self.present():
                raise StoreError("windows_changed")
            cred = Credential()
            cred.Type = CRED_TYPE_GENERIC
            cred.TargetName = TARGET
            cred.UserName = "personal"
            cred.Comment = "省钱skill · 什么值得买海纳 API"
            cred.Persist = CRED_PERSIST_LOCAL_MACHINE
            cred.CredentialBlobSize = len(raw)
            cred.CredentialBlob = (ct.c_ubyte * len(raw)).from_buffer(raw)
            if not self.api.CredWriteW(ct.byref(cred), 0):
                _failure(ct.get_last_error())
        finally:
            raw[:] = b"\0" * len(raw)
        if self.read() != value:
            raise StoreError("windows_access")

    def remove(self):
        if not self.api.CredDeleteW(TARGET, CRED_TYPE_GENERIC, 0):
            error = ct.get_last_error()
            if error != ERROR_NOT_FOUND:
                _failure(error)
        if self.present():
            raise StoreError("windows_access")


def _dialog(action, exists):
    # Never fall back to an echoing console prompt or ask for a Windows sign-in password.
    try:
        import tkinter as tk
        from tkinter import messagebox, simpledialog
    except (ImportError, OSError):
        raise StoreError("windows_ui") from None
    try:
        root = tk.Tk()
        root.withdraw()
        try:
            if action == "forget":
                return messagebox.askyesno(
                    "省钱skill · 移除海纳 Key",
                    "只移除当前 Windows 账户在这台电脑保存的海纳 Key？\n海纳后台和其他设备不受影响。",
                    default=messagebox.NO, icon=messagebox.WARNING, parent=root)
            title = "省钱skill · " + ("替换海纳 Key" if exists else "保存海纳 Key")
            message = ("请粘贴什么值得买海纳的个人 API Key。请勿输入 Windows 密码。\n"
                       "只保存在本机当前账户的 Windows 凭据管理器。\n"
                       "本次只做本地检查，不联网、不消耗查询额度。")
            if exists:
                message += "\n确认后会替换原来的 Key，取消则保留。"
            while True:
                value = simpledialog.askstring(title, message, show="*", parent=root)
                if value is None:
                    return None
                try:
                    return _validate(value)
                except StoreError:
                    messagebox.showwarning(title, "请检查是否有空格、换行或多余字符。", parent=root)
        finally:
            root.destroy()
    except (tk.TclError, OSError):
        raise StoreError("windows_ui") from None


def manage(store, action):
    if action == "check":
        store.read()
        return "readable"
    if action not in ("setup", "replace", "forget", "status"):
        raise StoreError("usage")
    exists = store.present()
    if action == "status" or (action == "setup" and exists):
        return "configured" if exists else "no_key"
    if action == "forget":
        if not exists:
            return "no_key"
        if not _dialog(action, True):
            return "cancelled"
        store.remove()
        return "removed"
    value = _dialog(action, exists)
    if value is None:
        return "cancelled"
    store.save(value, replacing=exists)
    return "saved"
