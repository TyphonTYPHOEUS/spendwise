"""Offline tests. No developer account, network or real credentials needed."""

from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import re
import socket
import ssl
import sys
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/spendwise/scripts"))
import haina


class HainaTest(unittest.TestCase):
    def setUp(self):
        self.fake = "synthetic-" + uuid.uuid4().hex
        env = patch.dict(os.environ, {haina.KEY_VAR: self.fake})
        env.start()
        self.addCleanup(env.stop)
        # Never access a real user credential or gateway on any host.
        windows = patch.object(haina, "_windows_credential", side_effect=AssertionError("unexpected Win32 access"))
        windows.start()
        self.addCleanup(windows.stop)
        helper = patch.object(haina, "build_or_find_helper", return_value=None)
        self.find_helper = helper.start()
        self.addCleanup(helper.stop)
        https = patch.object(haina.http.client, "HTTPSConnection", autospec=True)
        self.connect = https.start()
        self.addCleanup(https.stop)
        self.client = self.connect.return_value
        self.response = self.client.getresponse.return_value
        self.response.status = 200

    def invoke(self, *args, exit_code=0):
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            result = haina.main(list(args))
        self.assertNotIn(self.fake, out.getvalue() + err.getvalue())
        self.assertEqual(err.getvalue(), "")
        self.assertEqual(result, exit_code, out.getvalue())
        return json.loads(out.getvalue())

    def answer(self, rows, code=0):
        self.response.read.return_value = json.dumps(
            {"error_code": code, "data": {"rows": rows}}).encode()

    @patch.object(haina.sys, "platform", "linux")
    def test_local_only(self):
        for key, expected in [(None, "no_key"), ("bad\nkey", "invalid_key"),
                              (self.fake, "configured")]:
            if key is None:
                del os.environ[haina.KEY_VAR]
            else:
                os.environ[haina.KEY_VAR] = key
            self.assertEqual(self.invoke("status"), {"status": expected, "online_verified": False})
            if expected != "configured":
                self.assertEqual(self.invoke("product", "耳机", exit_code=1)["code"], expected)
        self.connect.assert_not_called()

    def test_bad_inputs_do_not_go_online(self):
        for q in ["", " ", "x" * 73, "a@example.test", "example.test", "a\nb", self.fake,
                  "https://shop.example/item?uid=8", "手机 138 0012 3456", "订单号 33885"]:
            self.assertEqual(self.invoke("deal", q, exit_code=1)["code"], "query")
        for args in [("status", self.fake), ("--key", self.fake), ("sync",),
                     ("product", "显示器", "--limit", "11")]:
            self.assertEqual(self.invoke(*args, exit_code=1)["code"], "usage")
        self.connect.assert_not_called()

    def mac_runner(self, state):
        del os.environ[haina.KEY_VAR]
        self.find_helper.return_value = Path("/synthetic/SpendWise-Haina")
        runner = patch.object(haina.subprocess, "run", autospec=True)
        call = runner.start()
        self.addCleanup(runner.stop)
        call.return_value.returncode = 0
        call.return_value.stdout = json.dumps(state).encode()
        platform = patch.object(haina.sys, "platform", "darwin")
        platform.start()
        self.addCleanup(platform.stop)
        return call

    def test_mac_setup_and_status_are_local(self):
        call = self.mac_runner({"state": "saved", "private": self.fake})
        for action, state in [("setup","saved"),("check","readable"),("status","configured"),
                              ("replace","cancelled"),("forget","removed")]:
            call.return_value.stdout = json.dumps({"state": state, "extra": self.fake}).encode()
            result = self.invoke(action)
            self.assertEqual(result, {"status": state, "storage": "macos_keychain", "online_verified": False})
            self.assertEqual(call.call_args.args[0], [str(self.find_helper.return_value), action])
            self.assertEqual(call.call_args.kwargs["input"], b"")
            self.assertNotIn(haina.KEY_VAR, call.call_args.kwargs["env"])
            self.assertNotIn(self.fake, repr(call.call_args))
        self.connect.assert_not_called()
        self.assertEqual(call.call_count,5)

    def test_mac_management_never_accepts_key_in_arguments(self):
        call = self.mac_runner({"state":"saved"})
        for action in ["setup", "replace", "forget", "check", "status"]:
            for tail in [(self.fake,), ("--key",self.fake), ("--limit","1")]:
                self.assertEqual(self.invoke(action,*tail,exit_code=1)["code"], "usage")
        call.assert_not_called()
        self.connect.assert_not_called()

    def test_saved_key_product_and_deal_use_one_helper_call_and_only_pass_the_query(self):
        call = self.mac_runner({"state":"result", "response":{"error_code":0, "data":{"rows":[
            {"title":"测试显示器", "price":99, "untrusted":self.fake}, {"title":"另一商品"}]}}})
        for action in ("product","deal"):
            out = self.invoke(action, "  测试  显示器  ", "--limit","1")
            self.assertEqual(out["rows"], [{"title":"测试显示器","price":"99"}])
            self.assertEqual(call.call_args.args[0], [str(self.find_helper.return_value),action])
            self.assertEqual(call.call_args.kwargs["input"], "测试 显示器".encode())
            self.assertNotIn(haina.KEY_VAR, call.call_args.kwargs["env"])
            self.assertNotIn(self.fake, repr(call.call_args))
        self.assertEqual(call.call_count,2)
        self.connect.assert_not_called()

    def test_saved_key_auth_failure_never_retries_or_forgets(self):
        call = self.mac_runner({"state":"error","code":"unauthorized","secret":self.fake})
        call.return_value.returncode=1
        out = self.invoke("product","耳机",exit_code=1)
        self.assertEqual(out["code"],"unauthorized")
        self.assertEqual(call.call_count,1)
        self.connect.assert_not_called()

    def test_saved_key_no_leak_on_helper_failure_or_timeout(self):
        call = self.mac_runner({"state":"error","code":self.fake})
        out = self.invoke("deal","鼠标",exit_code=1)
        self.assertEqual(out["code"],"keychain_access")
        call.return_value.stdout=self.fake.encode()
        self.assertEqual(self.invoke("status",exit_code=1)["code"],"keychain_access")
        call.side_effect=haina.subprocess.TimeoutExpired([self.fake],30)
        self.assertEqual(self.invoke("product","鼠标",exit_code=1)["code"],"timeout")
        self.assertEqual(call.call_count,3)
        self.connect.assert_not_called()

    def test_temporary_environment_does_not_replace_saved_key(self):
        call = self.mac_runner({"state":"configured"})
        os.environ[haina.KEY_VAR]=self.fake
        self.answer([])
        self.assertEqual(self.invoke("status")["status"],"configured")
        self.assertEqual(self.invoke("product","耳机")["status"],"empty")
        call.assert_not_called()
        self.assertTrue(self.invoke("setup")["environment_override"])
        self.assertNotIn(haina.KEY_VAR,call.call_args.kwargs["env"])
        self.assertEqual(call.call_count,1)

    def test_missing_nonmac_configuration_works_offline(self):
        del os.environ[haina.KEY_VAR]
        with patch.object(haina.sys,"platform","linux"):
            self.assertEqual(self.invoke("status")["status"],"no_key")
            self.assertEqual(self.invoke("setup",exit_code=1)["code"],"storage_unsupported")
            self.assertEqual(self.invoke("product","键盘",exit_code=1)["code"],"no_key")
        self.connect.assert_not_called()

    def test_bad_query_never_loads_secret(self):
        call = self.mac_runner({"state":"configured"})
        self.assertEqual(self.invoke("product","https://example.invalid",exit_code=1)["code"],"query")
        self.find_helper.assert_not_called()
        call.assert_not_called()
        self.connect.assert_not_called()

    def test_single_product_request_and_safe_fields(self):
        link = "https://shop.example/item?id=100&source=example"
        self.answer([{"title": "测试显示器", "url": link, "mall_name": "样例商城",
                      "shop_name": "甲店", "price": "¥999", "page_price": "1099",
                      "content": "untrusted", "price_info_180_days": [1, 2]},
                     {"title": "第二款"}])
        result = self.invoke("product", "  显示器   27英寸  USB-C", "--limit", "1")
        self.assertEqual(result["rows"], [{"title": "测试显示器", "url": link,
                         "mall_name": "样例商城", "shop_name": "甲店",
                         "price": "¥999", "page_price": "1099"}])
        self.assertEqual(result["source"], "什么值得买 · 海纳")
        self.assertIn("retrieved_at", result)
        self.connect.assert_called_once()
        self.assertEqual(self.connect.call_args.args, ("gw-openapi.zhidemai.com",))
        settings = self.connect.call_args.kwargs
        self.assertEqual(settings["timeout"], 30)
        self.assertTrue(settings["context"].check_hostname)
        self.assertEqual(settings["context"].verify_mode, ssl.CERT_REQUIRED)
        self.client.request.assert_called_once()
        call = self.client.request.call_args
        self.assertEqual(call.args, ("POST", "/product/v1"))
        self.assertEqual(call.kwargs["headers"], {"x-api-key": self.fake,
                                                   "Content-Type": "application/json"})
        payload = json.loads(call.kwargs["body"])
        self.assertTrue(re.fullmatch("[0-9a-f]{32}", payload.pop("question_id")))
        self.assertEqual(payload, {"request_from": "haina", "product_query": "显示器 27英寸 USB-C"})
        self.client.close.assert_called_once()

    def test_deal_and_no_price_inference(self):
        self.answer([{"title": "A", "price": "null", "page_price": 219, "digital_price": 199,
                      "coupon": "仅新客", "product_buy_step": "先领券", "pubdate": "样例时间",
                      "url": "https://www.smzdm.com/p/123/", "direct_link": "https://shop.example/1"},
                     {"title": "B", "url": "javascript:void(0)"}, {"title": "C",
                      "direct_link": "https://account@shop.example"}, None], code="0")
        result = self.invoke("deal", "耳机 Pro 2")
        self.assertEqual(self.client.request.call_args.args, ("POST", "/hj-search/discount/v2"))
        self.assertEqual(result["rows"][0]["coupon"], "仅新客")
        self.assertEqual(result["rows"][0]["product_buy_step"], "先领券")
        self.assertEqual(result["rows"][0]["digital_price"], "199")
        self.assertNotIn("price", result["rows"][0])
        self.assertEqual(result["rows"][1:], [{"title": "B"}, {"title": "C"}])
        self.client.request.assert_called_once()

    def test_empty_is_not_an_error(self):
        self.answer([])
        result = self.invoke("product", "样品")
        self.assertEqual((result["status"], result["rows"]), ("empty", []))

    def test_http_failures_stop_after_one_call(self):
        for status, expected in [(302, "redirect"), (401, "unauthorized"),
                                 (403, "forbidden"), (422, "invalid_request"),
                                 (429, "limited"), (504, "timeout"), (502, "remote")]:
            self.connect.reset_mock()
            self.response.status = status
            result = self.invoke("product", "样品", exit_code=1)
            self.assertEqual(result["code"], expected)
            self.connect.assert_called_once()
            self.client.request.assert_called_once()
            self.response.read.assert_not_called()
            self.client.close.assert_called_once()

    def test_unexpected_response_does_not_echo_raw_content(self):
        for raw, expected in [
            (b"not json", "response"), (b"null", "response"), (b"{}", "response"),
            (b'{"error_code":0,"data":{"rows":null}}', "response"),
            (b'{"error_code":0,"data":{"rows":[{"title":null}]}}', "response"),
            (b'{"error_code":403}', "forbidden"), (b'{"error_code":"429"}', "limited"),
            (b'{"error_code":27,"error_msg":"private-raw-data"}', "remote"),
            (b"x" * (haina.MAX_BYTES + 1), "response"),
        ]:
            self.response.read.return_value = raw
            result = self.invoke("product", "样品", exit_code=1)
            self.assertEqual(result["code"], expected)
            self.assertNotIn("private-raw-data", str(result))
        self.answer([{"title": self.fake}])
        self.assertEqual(self.invoke("deal", "样品", exit_code=1)["code"], "response")

    def test_timeouts_and_cert_errors_never_expose_secrets(self):
        for exc, expected in [(socket.timeout(self.fake), "timeout"),
                              (ssl.SSLError(self.fake), "network")]:
            self.connect.reset_mock()
            self.client.getresponse.side_effect = exc
            self.assertEqual(self.invoke("product", "样品", exit_code=1)["code"], expected)
            self.client.close.assert_called_once()
            self.client.request.assert_called_once()


if __name__ == "__main__":
    unittest.main()
