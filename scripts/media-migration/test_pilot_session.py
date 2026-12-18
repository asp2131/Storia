"""Only synthetic credentials. Never contact either provider."""
import base64
import hashlib
import hmac
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

issuer = runpy.run_path(str(Path(__file__).with_name("pilot_session.py")))
issue = issuer["issue"]


class PilotSessionTests(unittest.TestCase):
    def test_migration_sessions(self):
        with tempfile.TemporaryDirectory() as root:
            with patch("tempfile.mkdtemp", return_value=root), \
                 patch("getpass.getpass", side_effect=["a"*32, "example-only"]), \
                 patch.dict(issuer["migration_sessions"].__globals__, {
                     "verify_token": lambda *_: ("b"*32, "c"*64)
                 }), patch("builtins.print"):
                issuer["migration_sessions"]()
            outputs = sorted(Path(root).glob("*.json"))
            self.assertEqual([p.stem for p in outputs], ["loratone-media", "loratone-private"])
            for path in outputs:
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                cfg = json.loads(path.read_text())
                self.assertNotIn("c"*64, path.read_text())
                self.assertNotIn("example-only", path.read_text())
                jwt = base64.b64decode(cfg["sessionToken"])[4:]
                claims = json.loads(base64.urlsafe_b64decode(jwt.split(b".")[1] + b"=="))
                self.assertEqual(claims["bucket"], path.stem)
                self.assertEqual(claims["exp"] - claims["iat"], 1800)
                self.assertEqual(claims["paths"]["objectPaths"], [])
                self.assertEqual(set(claims["actions"]), {"GetObject", "HeadObject", "PutObject"})
                prefixes = claims["paths"]["prefixPaths"]
                if path.stem == "loratone-private":
                    self.assertEqual(prefixes, ["storia-storage/user-narrations/", "storia-storage/pdfs/"])
                else:
                    self.assertIn("storia-storage/books/", prefixes)
                    self.assertFalse("storia-storage/user-narrations/example".startswith(tuple(prefixes)))

    def test_no_arbitrary_bucket(self):
        with self.assertRaises(ValueError):
            issue("a"*32, "b"*32, "c"*64, bucket="unrelated")

    @patch("http.client.HTTPSConnection")
    def test_token_only(self, connection):
        account = "e"*32
        token = "dummy-cloudflare-token-example"
        response = connection.return_value.getresponse.return_value
        response.status = 200
        response.read.return_value = json.dumps({"result": {"status": "active", "id": "d"*32}}).encode()
        for kind, owner in [("user", "user"), ("account", "accounts/" + account)]:
            access, secret = issuer["verify_token"](account, kind, token)
            connection.assert_called_with("api.cloudflare.com", timeout=15)
            connection.return_value.request.assert_called_with(
                "GET", f"/client/v4/{owner}/tokens/verify", headers={"Authorization": "Bearer " + token})
            self.assertEqual(access, "d"*32)
            self.assertEqual(secret, hashlib.sha256(token.encode()).hexdigest())
            self.assertNotIn(token, json.dumps(issue(account, access, secret)))
        response.status = 302
        with self.assertRaises(ValueError):
            issuer["verify_token"](account, "user", token)

    def test_restrictions_and_signature(self):
        parent = "ab" * 32
        with patch("time.time", return_value=12345):
            cfg = issue("a"*32, "b"*32, parent)
        token = base64.b64decode(cfg["sessionToken"], validate=True)
        self.assertTrue(token.startswith(b"jwt/"))
        jwt = token[4:]
        head, body, sig = jwt.split(b".")
        self.assertEqual(json.loads(base64.urlsafe_b64decode(head + b"=="))["alg"], "HS256")
        expected = hmac.new(parent.encode(), head + b"." + body, hashlib.sha256).digest()
        self.assertEqual(expected, base64.urlsafe_b64decode(sig + b"=="))
        claims = json.loads(base64.urlsafe_b64decode(body + b"=="))
        self.assertEqual(claims["exp"] - claims["iat"], 1800)
        self.assertEqual(claims["exp"], cfg["expires"])
        self.assertEqual(claims["aud"], "a"*32 + ".r2.cloudflarestorage.com")
        self.assertEqual(claims["iss"], cfg["accessKeyId"])
        self.assertEqual(claims["sub"], "a"*32)
        self.assertEqual(claims["bucket"], "loratone-media-pilot")
        self.assertNotIn("scope", claims)
        self.assertEqual(set(claims["actions"]), {"GetObject", "PutObject", "HeadObject"})
        self.assertEqual(claims["paths"], {"prefixPaths": [], "objectPaths": cfg["keys"]})
        self.assertEqual(len(set(cfg["keys"])), 25)
        self.assertEqual(cfg["secretAccessKey"], hashlib.sha256(jwt).hexdigest())
        self.assertNotIn(parent, json.dumps(cfg))

    def test_fresh_namespace(self):
        args = ["a"*32, "b"*32, "c"*64]
        self.assertTrue(set(issue(*args)["keys"]).isdisjoint(issue(*args)["keys"]))

    def test_invalid_input(self):
        for i in range(3):
            args = ["a"*32, "b"*32, "c"*64]
            args[i] = "bad-token"
            with self.assertRaises(ValueError):
                issue(*args)


if __name__ == "__main__":
    unittest.main()
