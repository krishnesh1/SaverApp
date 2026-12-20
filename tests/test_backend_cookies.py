import base64
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "backend"))
import main  # noqa: E402


class BackendCookieConfigTests(unittest.TestCase):
    def setUp(self):
        self._saved_env = {
            k: os.environ.get(k)
            for k in ("YTDLP_COOKIES", "YTDLP_COOKIES_B64", "YTDLP_COOKIES_FILE")
        }
        for k in self._saved_env:
            os.environ.pop(k, None)

    def tearDown(self):
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v

    def test_no_cookies_configured_by_default(self):
        self.assertIsNone(main.load_cookies_text())
        self.assertEqual(main.health(), {"status": "ok", "cookies_configured": False})
        with main.ydl_session({"skip_download": True}) as opts:
            self.assertNotIn("cookiefile", opts)
            self.assertTrue(opts["skip_download"])

    def test_raw_env_cookies_creates_and_cleans_up_temp_cookiefile(self):
        os.environ["YTDLP_COOKIES"] = (
            "# Netscape HTTP Cookie File\\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST\t1"
        )
        self.assertEqual(main.health(), {"status": "ok", "cookies_configured": True})
        cookie_path = None
        with main.ydl_session({"skip_download": True}) as opts:
            cookie_path = opts["cookiefile"]
            self.assertTrue(os.path.isfile(cookie_path))
            with open(cookie_path, "r", encoding="utf-8") as f:
                content = f.read()
            self.assertIn("# Netscape HTTP Cookie File\n.youtube.com", content)
        self.assertIsNotNone(cookie_path)
        self.assertFalse(os.path.exists(cookie_path))

    def test_b64_and_file_cookies(self):
        os.environ["YTDLP_COOKIES_B64"] = base64.b64encode(b"# Netscape\n").decode("ascii")
        self.assertEqual(main.load_cookies_text(), "# Netscape\n")
        os.environ.pop("YTDLP_COOKIES_B64")

        with tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8") as tf:
            tf.write("# From file\n")
            temp_path = tf.name
        try:
            os.environ["YTDLP_COOKIES_FILE"] = temp_path
            self.assertEqual(main.load_cookies_text(), "# From file\n")
        finally:
            os.remove(temp_path)


if __name__ == "__main__":
    unittest.main()
