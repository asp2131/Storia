"""Offline failure cases for the two-pass verification report."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest

read_receipt = runpy.run_path(str(Path(__file__).with_name("audit_transfer.py")))["read_receipt"]


class ReceiptTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.path = Path(t.name) / "log"
        self.lines = [{"object": name, "sha256": digest, "created": False}
                      for name, digest in (("a", "one"), ("b", "two"))]
        self.lines.append({"mode": "verify", "verified": 2, "created": 0})

    def run_check(self):
        self.path.write_text("\n".join(map(json.dumps, self.lines)))
        return read_receipt(self.path, {"a": "one", "b": "two"}, "verify")

    def test_complete(self):
        self.assertEqual(self.run_check(), 0)

    def test_truncated(self):
        self.lines.pop()
        with self.assertRaises(ValueError):
            self.run_check()

    def test_duplicate(self):
        self.lines[0] = self.lines[1]
        with self.assertRaises(ValueError):
            self.run_check()

    def test_corrupt(self):
        self.lines[0]["sha256"] = "changed"
        with self.assertRaises(ValueError):
            self.run_check()

    def test_unexpected_writes(self):
        self.lines[0]["created"] = True
        self.lines[-1]["created"] = 1
        with self.assertRaises(ValueError):
            self.run_check()


if __name__ == "__main__":
    unittest.main()
