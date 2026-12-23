"""Offline macOS smoke test using a unique throwaway Keychain service and a fresh helper."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import uuid


SOURCE = Path(__file__).resolve().parents[1] / "skills/spendwise/scripts/HainaKeychain.swift"


@unittest.skipUnless(sys.platform == "darwin" and shutil.which("swiftc"), "requires a Mac with Swift")
class MacKeychainTest(unittest.TestCase):
    def test_two_processes_no_network(self):
        nonce = uuid.uuid4().hex
        service = "com.spendwise.test." + nonce
        original = SOURCE.read_text()
        production = "com.spendwise.haina.personal-api"
        self.assertEqual(original.count(production), 1)
        source = original.replace(production, service).replace("省钱skill · 海纳 API", "SpendWise offline test")
        self.assertNotIn(production, source)
        source += r'''
// A separate test executable has no business request or real credential entry point.
let first = Data("synthetic-first-key".utf8)
let second = Data("synthetic-next-key".utf8)
func require(_ test: Bool) throws {
    if !test { throw Failure("test") }
}
do {
    try require(service.hasPrefix("com.spendwise.test."))
    switch CommandLine.arguments.last {
    case "add":
        try require(!present())
        try save(first, replacing: false)
    case "load":
        try require(present())
        try require(try loadKey() == first)
        try require((try execute(["check"]))["state"] as? String == "readable")
        try require((try execute(["setup"]))["state"] as? String == "configured")
        var rejected = false
        do { try save(Data("invalid key".utf8), replacing: true) } catch { rejected = true }
        try require(rejected)
        try require(try loadKey() == first)
        try save(second, replacing: true)
    case "confirm":
        let key = try loadKey()
        try require(key == second)
        for action in ["product","deal"] {
            let request = try makeRequest(action, "测试耳机", key)
            try require(request.httpMethod == "POST")
            try require(request.url?.host == "gw-openapi.zhidemai.com")
            try require(request.url?.path == (action == "product" ? "/product/v1" : "/hj-search/discount/v2"))
            try require(request.value(forHTTPHeaderField: "x-api-key") == "synthetic-next-key")
            let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: String]
            try require(body["product_query"] == "测试耳机" && body["question_id"]?.count == 32)
            try require(request.httpBody!.range(of: key) == nil)
        }
        for query in ["https://example.invalid", "订单号 123", "synthetic-next-key", ""] {
            var blocked = false
            do { _ = try makeRequest("product", query, key) } catch { blocked = true }
            try require(blocked)
        }
        for sample in [#"{"bad":"synthetic-next-key"}"#, #"{"bad":"\u0073ynthetic-next-key"}"#] {
            var blocked = false
            do { _ = try filtered(Data(sample.utf8),key) } catch { blocked = true }
            try require(blocked)
        }
        let clean = try filtered(Data(#"{"error_code":0,"data":{"rows":[]}}"#.utf8),key)
        try require(clean["error_code"] as? Int == 0)
    case "remove":
        if try present() { try removeKey() }
        try require(!present())
    default: throw Failure("test")
    }
    print("{\"ok\":true}")
} catch {
    print((error as? Failure)?.code ?? "test")
    exit(1)
}
'''
        with tempfile.TemporaryDirectory(prefix="SpendWise offline ") as tmp:
            swift = Path(tmp, "main.swift")
            swift.write_text(source)
            exe = Path(tmp, "key-test")
            subprocess.run(["/usr/bin/xcrun", "swiftc", "-swift-version", "5", "-D", "SPENDWISE_TEST",
                            str(swift), "-o", str(exe)], check=True, timeout=120)
            def invoke(action):
                call = subprocess.run([str(exe), action], capture_output=True, timeout=20)
                self.assertNotIn(b"synthetic-", call.stdout + call.stderr)
                self.assertEqual(call.returncode, 0, call.stdout.decode()[:60])
                self.assertEqual(json.loads(call.stdout), {"ok": True})
            try:
                for action in ("add", "load", "confirm"):
                    invoke(action)
            finally:
                invoke("remove")


if __name__ == "__main__":
    unittest.main()
