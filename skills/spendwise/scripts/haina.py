"""One Haina search, or local credential management. No plaintext key files."""

import argparse
import hashlib
import importlib.util
from pathlib import Path
import subprocess
import tempfile
from datetime import datetime, timezone
import http.client
import json
import math
import os
import re
import socket
import ssl
import sys
from urllib.parse import urlsplit
import uuid


KEY_VAR = "SPENDWISE_HAINA_API_KEY"
HOST = "gw-openapi.zhidemai.com"
PATHS = {"product": "/product/v1", "deal": "/hj-search/discount/v2"}
SOURCE = "什么值得买 · 海纳"
MAX_BYTES = 4 * 1024 * 1024
MESSAGES = {
    "usage": "请使用 status、setup、check、replace、forget，或 product / deal 加简短商品词。禁止在命令行填密钥。",
    "no_key": "未配置个人海纳 Key。Windows 或 Mac 可用 setup 在本机隐藏输入一次，也可直接比较已有报价。",
    "keychain_install": "请检查本机辅助程序和 Xcode 命令行工具，通过 setup 修复。未发起业务查询。",
    "keychain_access": "无法完成钥匙串操作。请检查本机钥匙串访问权限，不要自动重复查价。",
    "storage_unsupported": "本机保存功能支持 Windows 和 macOS。其他系统可使用客户端的密钥管理功能。",
    "windows_install": "请检查是否完整安装了省钱skill 和标准 Python，未查询。",
    "windows_session": "请在本人已登录的 Windows 桌面会话运行，不要在远程服务或 WSL 中填写 Key。",
    "windows_access": "无法访问 Windows 凭据管理器。请检查当前账户和系统策略，不要重复发起查询。",
    "windows_ui": "请在本人 Windows 桌面使用带 Tcl/Tk 的 Python 打开隐藏输入框。未改用明文输入。",
    "windows_changed": "凭据在配置期间发生变化。未覆盖，请重新检查本机状态。",
    "cancelled": "已取消本机操作。",
    "invalid_key": "请在本机检查 Key 是否完整且无空格或换行。",
    "query": "请只填简短品类、型号和规格，去掉链接、个人信息和整段需求。",
    "unauthorized": "鉴权未通过，请在本机确认海纳 Key 是否有效。",
    "forbidden": "请核对该 Key 的 API 能力开通状态与账号状态。MCP 权限单独开通。",
    "invalid_request": "海纳未接受参数，请核对当前官方 API 文档。",
    "limited": "可能触发限流或额度用完，请先查看海纳使用统计和余额。",
    "timeout": "请求超时，可能已经计次。请勿自动重试。",
    "network": "未能完成安全连接，请检查网络与系统证书。",
    "redirect": "网关返回重定向，已停止，不会向其他地址发送 Key。",
    "remote": "海纳暂未返回可用结果，请检查能力状态和使用统计。",
    "response": "响应格式异常，无法从中核实商品或价格。",
}
HTTP_ERRORS = {401: "unauthorized", 403: "forbidden", 422: "invalid_request",
               429: "limited", 408: "timeout", 504: "timeout"}
APP_ERRORS = {str(code): error for code, error in HTTP_ERRORS.items()}


class QueryError(Exception):
    """Only internal error codes ever reach the user."""


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse would otherwise echo unrecognized arguments.
        raise QueryError("usage")


def key_state(key):
    if not key:
        return "no_key"
    if not re.fullmatch(r"[!-~]{1,1024}", key):
        return "invalid_key"
    return "configured"


def keyword(value, key):
    # A guardrail, not an anonymizer. The caller must use product terms only.
    if not value or len(value) > 72:
        raise QueryError("query")
    if not re.fullmatch(r"[\w .+()（）【】/×-]+", value):
        raise QueryError("query")
    if re.search(r"//|\bwww\.|\w+\.[a-z]{2,}\b|(?:\d[ -]?){11}|收件人|手机号|订单号|家庭住址", value, re.I):
        raise QueryError("query")
    value = " ".join(value.split())
    if (key and key in value) or not re.search(r"\w", value):
        raise QueryError("query")
    return value


def request(kind, query, key):
    payload = {"product_query": query, "request_from": "haina",
               "question_id": uuid.uuid4().hex}
    conn = http.client.HTTPSConnection(HOST, timeout=30, context=ssl.create_default_context())
    try:
        conn.request("POST", PATHS[kind], body=json.dumps(payload).encode("utf-8"),
                     headers={"Content-Type": "application/json", "x-api-key": key})
        response = conn.getresponse()
        if 300 <= response.status < 400:
            raise QueryError("redirect")
        if response.status != 200:
            raise QueryError(HTTP_ERRORS.get(response.status, "remote"))
        raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES or key.encode("ascii") in raw:
            raise QueryError("response")
        return json.loads(raw.decode("utf-8"))
    finally:
        conn.close()


def text_field(value):
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    if isinstance(value, float) and not math.isfinite(value):
        return None
    value = " ".join(str(value).split())
    if not value or value.lower() in {"null", "none", "undefined"}:
        return None
    return value if len(value) <= 500 else value[:499] + "…"


def https_link(value):
    # Never fetch a result URL. Keep the provider's full link or omit it.
    if not isinstance(value, str) or len(value) > 4096 or re.search(r'[\s\x00-\x1f\x7f<>"\\]', value):
        return None
    try:
        parsed = urlsplit(value)
        if parsed.scheme == "https" and parsed.hostname and parsed.username is None:
            return value
    except ValueError:
        pass
    return None


def results(data, kind, limit):
    if not isinstance(data, dict) or "error_code" not in data:
        raise QueryError("response")
    code = str(data["error_code"])
    if code != "0":
        raise QueryError(APP_ERRORS.get(code, "remote"))
    body = data.get("data")
    rows = body.get("rows") if isinstance(body, dict) else None
    if not isinstance(rows, list):
        raise QueryError("response")
    fields = ("title", "mall_name", "shop_name", "brand_name", "page_price", "price")
    if kind == "deal":
        fields += ("digital_price", "coupon", "activity", "product_buy_step", "pubdate")
    items = []
    for row in rows:
        if not isinstance(row, dict) or not text_field(row.get("title")):
            continue
        item = {field: text_field(row.get(field)) for field in fields}
        item["url"] = https_link(row.get("url"))
        if kind == "deal":
            item["direct_link"] = https_link(row.get("direct_link"))
        items.append({k: v for k, v in item.items() if v is not None})
        if len(items) == limit:
            break
    if rows and not items:
        raise QueryError("response")
    return {"status": "ok" if items else "empty", "source": SOURCE, "kind": kind,
            "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "rows": items}


LOCAL_ACTIONS = ("setup", "replace", "check", "forget")
MAC_ROOT = Path.home() / "Library" / "Application Support" / "SpendWise"
MAC_SOURCE = Path(__file__).resolve().with_name("HainaKeychain.swift")


def build_or_find_helper(install=False):
    """Build only on explicit setup. Keep one stable identity across app restarts."""
    if sys.platform != "darwin":
        if install:
            raise QueryError("storage_unsupported")
        return None
    binary = MAC_ROOT / "SpendWise-Haina"
    receipt = MAC_ROOT / "haina-build.json"
    if MAC_ROOT.is_symlink() or binary.is_symlink() or receipt.is_symlink():
        raise QueryError("keychain_install")
    if not install and not binary.exists() and not receipt.exists():
        return None
    try:
        src_digest = hashlib.sha256(MAC_SOURCE.read_bytes()).hexdigest()
        if MAC_ROOT.exists():
            st = MAC_ROOT.stat()
            if st.st_uid != os.getuid() or st.st_mode & 0o022:
                raise QueryError("keychain_install")
        if binary.exists() and receipt.exists():
            info = json.loads(receipt.read_bytes())
            if (isinstance(info, dict) and info.get("source") == src_digest
                    and info.get("binary") == hashlib.sha256(binary.read_bytes()).hexdigest()
                    and os.access(binary, os.X_OK) and binary.stat().st_uid == os.getuid()
                    and not binary.stat().st_mode & 0o022):
                return binary
        if not install:
            raise QueryError("keychain_install")
        MAC_ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=MAC_ROOT) as tmp:
            obj = Path(tmp) / binary.name
            stamp = Path(tmp) / receipt.name
            subprocess.run(["/usr/bin/xcrun", "swiftc", "-swift-version", "5",
                            str(MAC_SOURCE), "-o", str(obj)],
                           env=mac_env(), capture_output=True, timeout=150, check=True)
            subprocess.run(["/usr/bin/codesign", "--verify", "--strict", str(obj)],
                           env=mac_env(), capture_output=True, timeout=15, check=True)
            obj.chmod(0o700)
            stamp.write_text(json.dumps({"source": src_digest,
                                        "binary": hashlib.sha256(obj.read_bytes()).hexdigest()}))
            stamp.chmod(0o600)
            os.replace(obj, binary)
            os.replace(stamp, receipt)
        return binary
    except (OSError, ValueError, subprocess.SubprocessError):
        raise QueryError("keychain_install") from None


def mac_env():
    return {"HOME": str(Path.home()), "LANG": "en_US.UTF-8", "PATH": "/usr/bin:/bin",
            "TMPDIR": tempfile.gettempdir()}


def mac_call(action, word=""):
    if action in LOCAL_ACTIONS and sys.platform != "darwin":
        raise QueryError("storage_unsupported")
    helper = build_or_find_helper(install=action in ("setup", "replace"))
    if not helper:
        if action in PATHS:
            raise QueryError("no_key")
        return {"status": "no_key", "online_verified": False}
    if action not in (*LOCAL_ACTIONS, *PATHS, "status"):
        raise QueryError("usage")
    try:
        proc = subprocess.run([str(helper), action], input=word.encode("utf-8"), env=mac_env(),
                              capture_output=True, timeout=900 if action in ("setup", "replace", "forget") else 70)
        reply = json.loads(proc.stdout)
    except subprocess.TimeoutExpired:
        raise QueryError("timeout" if action in PATHS else "cancelled") from None
    except (OSError, ValueError, subprocess.SubprocessError):
        raise QueryError("keychain_access") from None
    if not isinstance(reply, dict):
        raise QueryError("keychain_access")
    state = reply.get("state")
    if state == "error" or proc.returncode:
        code = reply.get("code")
        raise QueryError(code if isinstance(code, str) and code in MESSAGES else "keychain_access")
    if action in PATHS:
        if state != "result":
            raise QueryError("response")
        return reply.get("response")
    if state not in ("configured", "no_key", "saved", "readable", "cancelled", "removed"):
        raise QueryError("keychain_access")
    status = {"status": state, "storage": "macos_keychain", "online_verified": False}
    if action in LOCAL_ACTIONS and os.environ.get(KEY_VAR):
        status["environment_override"] = True
    return status


def _windows_module():
    # -I excludes the script directory from sys.path. Load this exact sibling only.
    spec = importlib.util.spec_from_file_location(
        "_spendwise_haina_windows", Path(__file__).resolve().with_name("haina_windows.py"))
    if spec is None or spec.loader is None:
        raise QueryError("windows_install")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _windows_credential(action):
    try:
        win = _windows_module()
    except (OSError, ImportError, SyntaxError):
        raise QueryError("windows_install") from None
    try:
        store = win.Store()
        if action in PATHS:
            # Only the authenticated request path uses this branch. Never returned by the CLI.
            return store.read()
        state = win.manage(store, action)
    except win.StoreError as exc:
        code = str(exc)
        raise QueryError(code if code in MESSAGES else "windows_access") from None
    except (OSError, AttributeError, ValueError):
        raise QueryError("windows_access") from None
    if state not in ("configured", "no_key", "saved", "readable", "cancelled", "removed"):
        raise QueryError("windows_access")
    result = {"status": state, "storage": "windows_credential_manager", "online_verified": False}
    if action in LOCAL_ACTIONS and os.environ.get(KEY_VAR):
        result["environment_override"] = True
    return result


def run(args):
    parser = Parser(description="省钱skill · 海纳个人查询。支持 Windows 凭据管理器、macOS 钥匙串或私密环境变量。", allow_abbrev=False)
    parser.add_argument("action", choices=["status", *LOCAL_ACTIONS, *PATHS])
    parser.add_argument("keyword", nargs="?")
    parser.add_argument("--limit", type=int, choices=range(1, 11), default=5)
    opt = parser.parse_args(args)
    key = os.environ.get(KEY_VAR, "")
    state = key_state(key)
    if opt.action not in PATHS:
        if opt.keyword is not None or len(args) != 1:
            raise QueryError("usage")
        if opt.action == "status" and key:
            return {"status": state, "online_verified": False}
        if sys.platform == "win32":
            return _windows_credential(opt.action)
        return mac_call(opt.action)
    if state == "invalid_key":
        raise QueryError(state)
    query = keyword(opt.keyword, key)
    if not key and sys.platform == "win32":
        key = _windows_credential(opt.action)
        if key_state(key) != "configured":
            raise QueryError("invalid_key")
        query = keyword(query, key)
    data = request(opt.action, query, key) if key else mac_call(opt.action, query)
    result = results(data, opt.action, opt.limit)
    if key and key in json.dumps(result, ensure_ascii=False):
        raise QueryError("response")
    return result


def main(args):
    try:
        result = run(args)
    except QueryError as exc:
        error = str(exc)
    except (socket.timeout, TimeoutError):
        error = "timeout"
    except (OSError, http.client.HTTPException):
        error = "network"
    except (ValueError, RecursionError):
        error = "response"
    else:
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        return 0
    print(json.dumps({"status": "error", "code": error, "message": MESSAGES[error]},
                     ensure_ascii=False))
    return 1


if __name__ == "__main__":
    if sys.platform == "win32" and sys.stdout is not None and not sys.stdout.isatty():
        sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
