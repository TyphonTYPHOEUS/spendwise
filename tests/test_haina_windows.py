"""Offline tests. No real Haina credentials or network are required on any OS."""
from contextlib import redirect_stderr, redirect_stdout
import ctypes as ct
import io
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import types
import unittest
from unittest.mock import Mock, patch
import uuid

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/spendwise/scripts"
sys.path.insert(0, str(SCRIPTS))
import haina


class FakeWincred:
    """Match the pointer and buffer conventions of CredReadW/CredWriteW."""
    def __init__(self, mod):
        self.mod = mod
        self.blob = None
        self.error = 1168
        self.writes = 0
        self.deletes = 0
        self.freed = 0
        self.reads = 0
        self.blocks = {}
        self.deny_write = self.deny_delete = False

    def target(self, name, kind, flags):
        if (name, kind, flags) != ("SpendWise/Haina/PersonalAPI", 1, 0):
            raise AssertionError("unexpected credential target or flags")

    def CredReadW(self, name, kind, flags, out):
        self.target(name, kind, flags)
        self.reads += 1
        if self.blob is None:
            return 0
        record = self.mod.Credential()
        record.Type = kind
        record.CredentialBlobSize = len(self.blob)
        record.CredentialBlob = (ct.c_ubyte * len(self.blob)).from_buffer_copy(self.blob)
        ptr = ct.pointer(record)
        self.blocks[ct.addressof(record)] = ptr
        ct.cast(out, ct.POINTER(self.mod.PCredential))[0] = ptr
        return 1

    def CredFree(self, ptr):
        del self.blocks[ct.addressof(ptr.contents)]
        self.freed += 1

    def CredWriteW(self, ptr, flags):
        record = ct.cast(ptr, self.mod.PCredential).contents
        self.target(record.TargetName, record.Type, flags)
        if record.Persist != 2 or record.UserName != "personal" or record.AttributeCount:
            raise AssertionError("unexpected persistence or account")
        if self.deny_write:
            return 0
        self.writes += 1
        self.blob = ct.string_at(record.CredentialBlob, record.CredentialBlobSize)
        return 1

    def CredDeleteW(self, name, kind, flags):
        self.target(name, kind, flags)
        if self.deny_delete:
            return 0
        self.deletes += 1
        self.blob = None
        return 1


class WinCredentialTests(unittest.TestCase):
    def setUp(self):
        self.win = haina._windows_module()
        self.api = FakeWincred(self.win)
        self.key = "synthetic-" + uuid.uuid4().hex + "%/+?"
        self.new = "other-" + uuid.uuid4().hex

        def start(p):
            self.addCleanup(p.stop)
            return p.start()

        start(patch.dict(os.environ))
        os.environ.pop(haina.KEY_VAR, None)
        start(patch.object(haina.sys, "platform", "win32"))
        start(patch.object(haina, "_windows_module", return_value=self.win))
        start(patch.object(self.win, "_api", return_value=self.api))
        start(patch.object(ct, "get_last_error", create=True, side_effect=lambda: self.api.error))
        self.prompt = start(patch.object(self.win, "_dialog", return_value=self.key))
        self.request = start(patch.object(haina, "request", return_value={"error_code":0, "data":{"rows":[]}}))
        start(patch.object(haina, "mac_call", side_effect=AssertionError("unexpected macOS access")))
        start(patch.object(haina.http.client,"HTTPSConnection",side_effect=AssertionError("network forbidden")))

    def tearDown(self):
        self.assertFalse(self.api.blocks, "CredFree was not called")
        self.assertNotIn(haina.KEY_VAR, os.environ)

    def run_cli(self, *args, rc=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            code = haina.main(list(args))
        self.assertNotIn(self.key, out.getvalue()+err.getvalue())
        self.assertNotIn(self.new, out.getvalue()+err.getvalue())
        self.assertEqual(err.getvalue(),"")
        self.assertEqual(code,rc)
        return json.loads(out.getvalue())

    def test_initial_setup_reuse_and_readability(self):
        self.assertEqual(self.run_cli("status")["status"], "no_key")
        self.assertEqual(self.run_cli("product","示例", rc=1)["code"],"no_key")
        self.prompt.assert_not_called()
        self.assertEqual(self.run_cli("setup"), {"status":"saved","storage":"windows_credential_manager","online_verified":False})
        self.assertEqual(self.api.blob, self.key.encode("utf-16-le"))
        self.assertEqual(self.run_cli("setup")["status"], "configured")
        self.assertEqual(self.run_cli("check")["status"], "readable")
        self.assertEqual(self.run_cli("status")["status"], "configured")
        self.prompt.assert_called_once_with("setup",False)
        self.request.assert_not_called()
        self.assertEqual(self.api.writes,1)

    def test_cancel_does_not_modify_credentials(self):
        self.prompt.return_value = None
        self.assertEqual(self.run_cli("setup")["status"], "cancelled")
        self.assertIsNone(self.api.blob)
        self.api.blob = self.key.encode("utf-16-le")
        for op in ["replace","forget"]:
            self.assertEqual(self.run_cli(op)["status"], "cancelled")
            self.assertEqual(self.api.blob, self.key.encode("utf-16-le"))
        self.assertEqual(self.api.writes+self.api.deletes,0)
        self.request.assert_not_called()

    def test_replace_then_confirmed_removal(self):
        self.run_cli("setup")
        self.prompt.return_value=self.new
        self.assertEqual(self.run_cli("replace")["status"],"saved")
        self.assertEqual(self.api.blob, self.new.encode("utf-16-le"))
        self.prompt.return_value=True
        self.assertEqual(self.run_cli("forget")["status"],"removed")
        self.assertEqual(self.run_cli("forget")["status"],"no_key")
        self.assertEqual(self.api.deletes,1)
        self.request.assert_not_called()

    def test_product_and_deal_use_existing_request_without_reprompt(self):
        self.api.blob=self.key.encode("utf-16-le")
        for op in ["product","deal"]:
            result=self.run_cli(op,"  样品    耳机  ")
            self.assertEqual(result["status"],"empty")
            self.request.assert_called_with(op, "样品 耳机", self.key)
        self.assertEqual(self.request.call_count,2)
        self.assertEqual(self.api.reads,2)
        self.assertEqual(self.api.freed,2)
        self.prompt.assert_not_called()

    def test_rejected_or_reflected_input_cannot_leak_or_trigger_retry(self):
        for args in [("status",self.key),("setup",self.key),("replace",self.key),("check",self.key),
                     ("forget",self.key),("read",),("product","https://example.invalid")]:
            self.run_cli(*args,rc=1)
        self.assertEqual(self.api.reads,0)
        self.api.blob=self.new.encode("utf-16-le")
        self.assertEqual(self.run_cli("deal",self.new,rc=1)["code"],"query")
        self.request.assert_not_called()
        self.request.return_value={"error_code":0, "data":{"rows":[{"title":self.new}]}}
        self.assertEqual(self.run_cli("product","示例",rc=1)["code"],"response")
        self.assertEqual(self.request.call_count,1)
        self.assertEqual(self.api.deletes,0)

    def test_invalid_storage_never_prompts_or_queries(self):
        for bad in [b"",b"\x00",b"\x00\xd8",b"x"*2050,"bad key".encode("utf-16-le")]:
            self.api.blob=bad
            # status tests presence only; check validates the contents.
            self.assertEqual(self.run_cli("status")["status"], "configured")
            self.assertEqual(self.run_cli("check",rc=1)["code"], "invalid_key")
            self.assertEqual(self.run_cli("deal","示例",rc=1)["code"], "invalid_key")
        self.request.assert_not_called()
        self.prompt.assert_not_called()

    def test_denied_or_noninteractive_session_is_not_missing(self):
        for code, expected in [(5,"windows_access"),(1312,"windows_session")]:
            self.api.error=code
            for args in [("status",),("product","耳机"),("setup",),("check",)]:
                self.assertEqual(self.run_cli(*args,rc=1)["code"],expected)
        self.prompt.assert_not_called()
        self.request.assert_not_called()

    def test_no_unsafe_fallback_when_ui_or_os_denies_access(self):
        self.prompt.side_effect=self.win.StoreError("windows_ui")
        self.assertEqual(self.run_cli("setup",rc=1)["code"], "windows_ui")
        self.prompt.side_effect=None
        self.api.deny_write=True
        self.assertEqual(self.run_cli("setup",rc=1)["code"],"windows_access")
        self.api.blob=self.new.encode("utf-16-le")
        self.api.deny_delete=True
        self.assertEqual(self.run_cli("forget",rc=1)["code"],"windows_access")
        self.assertTrue(self.api.blob)
        self.request.assert_not_called()

    def test_setup_cannot_overwrite_an_entry_created_during_the_prompt(self):
        def concurrent(*args):
            self.api.blob=self.new.encode("utf-16-le")
            return self.key
        self.prompt.side_effect=concurrent
        self.assertEqual(self.run_cli("setup",rc=1)["code"], "windows_changed")
        self.assertEqual(self.api.writes,0)
        self.assertEqual(self.api.blob, self.new.encode("utf-16-le"))

    def test_missing_windows_module_or_dll_has_no_secret_fallback(self):
        for obj, attr, error in [(haina, "_windows_module", "windows_install"),
                                 (self.win, "_api", "windows_access")]:
            with patch.object(obj, attr, side_effect=OSError(self.key)):
                for args in [("setup",), ("product", "样品")]:
                    self.assertEqual(self.run_cli(*args, rc=1)["code"], error)
        self.request.assert_not_called()
        self.prompt.assert_not_called()

    def test_private_environment_overrides_do_not_replace_the_saved_key(self):
        self.api.blob=self.key.encode("utf-16-le")
        with patch.dict(os.environ,{haina.KEY_VAR:self.new}):
            self.assertEqual(self.run_cli("status")["status"], "configured")
            self.run_cli("product","手机")
            self.request.assert_called_once_with("product","手机",self.new)
            self.assertEqual(self.api.reads,0)
            self.assertTrue(self.run_cli("setup")["environment_override"])
        self.assertEqual(self.api.blob,self.key.encode("utf-16-le"))
        self.prompt.assert_not_called()

class WindowsInterfaceTests(unittest.TestCase):
    def test_credential_structure_and_function_signatures(self):
        w = haina._windows_module()
        win64 = ct.sizeof(ct.c_void_p) == 8
        self.assertEqual(ct.sizeof(w.Credential), 80 if win64 else 52)
        self.assertEqual(w.Credential.CredentialBlobSize.offset,32 if win64 else 24)
        self.assertEqual(w.Credential.CredentialBlob.offset,40 if win64 else 28)
        self.assertEqual(w.Credential.Persist.offset,48 if win64 else 32)
        self.assertEqual(w.Credential.UserName.offset,72 if win64 else 48)
        with patch.object(ct, "WinDLL", create=True) as factory:
            dll = w._api()
            factory.assert_called_once_with("Advapi32.dll", use_last_error=True, winmode=0x800)
            self.assertEqual(dll.CredReadW.argtypes, [ct.c_wchar_p, ct.c_uint32, ct.c_uint32, ct.POINTER(w.PCredential)])
            self.assertEqual(dll.CredWriteW.argtypes,[w.PCredential,ct.c_uint32])
            self.assertEqual(dll.CredDeleteW.argtypes,[ct.c_wchar_p,ct.c_uint32,ct.c_uint32])
            self.assertEqual(dll.CredFree.argtypes,[ct.c_void_p])
            self.assertIsNone(dll.CredFree.restype)

    def test_exact_length_and_reject_nul_or_non_ascii(self):
        w = haina._windows_module()
        api = FakeWincred(w)
        with patch.object(w,"_api",return_value=api),patch.object(ct,"get_last_error",create=True,return_value=1168):
            store = w.Store()
            store.save("x"*1024,False)
            self.assertEqual(len(api.blob),2048)
            for value in ("x"*1025, "x\0abc", "A B", "a\n", "密钥", ""):
                with self.assertRaisesRegex(w.StoreError,"invalid_key"):
                    store.save(value,True)
            self.assertEqual(api.writes,1)
            self.assertEqual(store.read(),"x"*1024)

    def test_dialog_is_masked_and_delete_defaults_to_no(self):
        w = haina._windows_module()
        fake = types.ModuleType("tkinter")
        fake.Tk = Mock()
        fake.TclError = RuntimeError
        fake.messagebox = Mock(NO="no", WARNING="warning")
        fake.simpledialog = Mock()
        fake.simpledialog.askstring.side_effect=["invalid key", "synthetic-demo"]
        fake.messagebox.askyesno.return_value=False
        with patch.dict(sys.modules,{"tkinter":fake}):
            self.assertEqual(w._dialog("setup",False),"synthetic-demo")
            self.assertFalse(w._dialog("forget",True))
        for call in fake.simpledialog.askstring.call_args_list:
            self.assertEqual(call.kwargs["show"],"*")
            self.assertNotIn("initialvalue",call.kwargs)
        self.assertEqual(fake.messagebox.askyesno.call_args.kwargs["default"],"no")
        self.assertEqual(fake.Tk.return_value.destroy.call_count,2)

    def test_missing_tk_does_not_query_or_prompt_in_plaintext(self):
        w = haina._windows_module()
        with patch.dict(sys.modules,{"tkinter":None}),patch("builtins.input",side_effect=AssertionError("no console")):
            with self.assertRaisesRegex(w.StoreError,"windows_ui"):
                w._dialog("setup",False)

    def test_one_double_click_entrypoint(self):
        skill = SCRIPTS.parent
        self.assertEqual(list(skill.rglob("*.exe")), [skill / "SpendWise.exe"])
        self.assertEqual(list(skill.rglob("*.pyw")), [])

    def test_portable_pe_is_a_windows_x64_gui_without_a_clr(self):
        image = (SCRIPTS.parent / "SpendWise.exe").read_bytes()
        self.assertEqual(image[:2], b"MZ")
        pe = struct.unpack_from("<I", image, 0x3c)[0]
        self.assertEqual(image[pe:pe+4], b"PE\x00\x00")
        self.assertEqual(struct.unpack_from("<H", image, pe+4)[0], 0x8664)
        opt = pe+24
        self.assertEqual(struct.unpack_from("<H", image, opt)[0], 0x20b)
        self.assertEqual(struct.unpack_from("<H", image, opt+68)[0], 2)
        self.assertGreaterEqual(struct.unpack_from("<I", image, opt+108)[0], 15)
        self.assertNotEqual(struct.unpack_from("<II", image, opt+112+2*8), (0, 0))
        self.assertEqual(struct.unpack_from("<II", image, opt+112+14*8), (0, 0))


@unittest.skipUnless(sys.platform=="win32", "requires native Windows Credential Manager")
class NativeWindowsTest(unittest.TestCase):
    def test_persists_across_processes_with_a_unique_test_entry(self):
        # Each process addresses a single unique synthetic item. No real UI, key or network.
        name = "SpendWise/OfflineTest/" + uuid.uuid4().hex
        script = """
import re,sys
from unittest.mock import patch
sys.path.insert(0,sys.argv[1])
import haina
win = haina._windows_module()
if not re.fullmatch('SpendWise/OfflineTest/[0-9a-f]{32}',sys.argv[2]): raise SystemExit(3)
win.TARGET = sys.argv[2]
store = win.Store()
action = sys.argv[3]
if action == "insert":
    if store.present(): raise SystemExit(4)
    store.save("synthetic-first",False)
elif action == "replace":
    if store.read()!="synthetic-first": raise SystemExit(5)
    store.save("synthetic-next",True)
elif action == "verify":
    if store.read()!="synthetic-next": raise SystemExit(6)
    with patch.object(haina,"_windows_module",return_value=win),patch.object(haina,"request",return_value={"error_code":0,"data":{"rows":[]}}) as req:
        if haina.run(["status"])["status"]!="configured": raise SystemExit(7)
        if haina.run(["product","demo"])["status"]!="empty": raise SystemExit(8)
        if req.call_count!=1 or req.call_args.args[2]!="synthetic-next": raise SystemExit(9)
elif action == "remove":
    if store.present(): store.remove()
    if store.present(): raise SystemExit(10)
else: raise SystemExit(11)
"""
        clean = dict(os.environ)
        clean.pop(haina.KEY_VAR,None)
        def invoke(action):
            p=subprocess.run([sys.executable,"-I","-B","-c",script,str(SCRIPTS),name,action],
                             env=clean,timeout=30,capture_output=True)
            self.assertEqual(p.returncode,0,action+" did not pass")
            self.assertFalse(p.stdout or p.stderr)
        try:
            for action in ("insert","replace","verify"):
                invoke(action)
        finally:
            invoke("remove")


if __name__ == "__main__":
    unittest.main()
