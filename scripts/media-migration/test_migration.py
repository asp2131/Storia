"""Only generated data in the container's /tmp tmpfs. No store mounts needed."""
from dataclasses import replace
from io import BytesIO
import json
import os
from pathlib import Path
import socket
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from audit import audit
from migration import Migration, Store


class OfflineTests(unittest.TestCase):
    def test_sandbox(self):
        self.assertNotEqual(os.getuid(), 0)
        self.assertEqual([name for _, name in socket.if_nameindex()], ["lo"])
        self.assertTrue(os.statvfs("/").f_flag & os.ST_RDONLY)
        self.assertFalse(any(k.startswith(("SUPABASE", "AWS_", "DATABASE_URL", "VERCEL", "R2_"))
                             for k in os.environ))
        self.assertFalse(Path("/var/run/docker.sock").exists())
        self.assertFalse(Path("/tool/.env").exists())
        self.assertEqual({p.name for p in Path("/tool").iterdir()},
                         {"migration.py", "test_migration.py", "fixtures.py", "audit.py"})

    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        folders = [Path(tmp.name) / folder for folder in ("src", "dst", "state")]
        for folder in folders:
            folder.mkdir()
        self.job = Migration(*folders)
        self.job.seed(8)
        self.job.inventory()
        self.first = self.job.snapshot()["storia-storage/books/1/page 1.png"][0]
        self.src = self.job.source.path(self.first)
        self.dst = self.job.destination.path(self.first)

    def test_dry_run_and_immutable_snapshot(self):
        with self.assertRaises(FileExistsError):
            self.job.inventory()
        report, ok = self.job.check("plan")
        self.assertTrue(ok)
        self.assertEqual(report["pending"], 8)
        self.assertFalse(any(self.job.destination.root.iterdir()))
        self.assertFalse(self.job.check("verify")[1])

    def test_audit_does_not_trust_manifest_or_matching_corruption(self):
        self.job.check("copy")
        self.job.manifest.unlink()
        roots = self.job.source.root, self.job.destination.root
        self.assertEqual(audit(*roots, 8)["matched_per_store"], 8)
        with self.assertRaisesRegex(ValueError, "inventory"):
            audit(*roots, 7)
        for path in (self.src, self.dst):
            (path / "body").write_bytes(b"identical corruption")
        with self.assertRaisesRegex(ValueError, "payload mismatch"):
            audit(*roots, 8)

    def test_repeated_copy_and_resume(self):
        source = self.job.source.scan()
        self.assertEqual(self.job.check("copy", 3)[0]["pending"], 5)
        self.assertFalse(self.job.check("verify")[1])
        self.assertEqual(self.job.check("copy")[0]["copied"], 5)
        self.assertEqual(self.job.check("copy")[0]["copied"], 0)
        self.assertEqual(self.job.destination.scan(), source)
        self.assertEqual(self.job.source.scan(), source)
        self.assertTrue(self.job.check("verify")[1])

    def test_interrupted_stream_is_never_published(self):
        class BrokenStream:
            def read(self, size):
                raise ConnectionResetError("simulated transfer failure")

        with self.assertRaises(ConnectionResetError):
            self.job.destination.put(self.first, BrokenStream())
        self.assertFalse(self.dst.exists())
        self.assertTrue(self.job.check("copy")[1])
        self.assertTrue(self.job.check("verify")[1])

    def test_source_mutation_during_upload(self):
        with self.assertRaisesRegex(ValueError, "changed during copy"):
            self.job.destination.put(self.first, BytesIO(b"changed"), self.job.snapshot()[self.first.name][1])
        self.assertFalse(self.dst.exists())

    def test_corruption_at_upload_is_detected_immediately(self):
        original = Store.put

        def corrupt(store, obj, *args):
            original(store, obj, *args)
            (store.path(obj) / "body").write_bytes(b"truncated")

        with patch.object(Store, "put", corrupt), self.assertRaisesRegex(ValueError, "read-back"):
            self.job.check("copy")
        self.assertFalse(self.job.check("verify")[1])

    def test_same_length_corruption_blocks_resume(self):
        self.job.check("copy")
        path = self.dst / "body"
        data = path.read_bytes()
        altered = bytes([data[0] ^ 1]) + data[1:]
        path.write_bytes(altered)
        for command in ("verify", "copy", "reconcile"):
            report, ok = self.job.check(command)
            self.assertFalse(ok)
            self.assertEqual(report["errors"], {"content_mismatch": 1})
        self.assertEqual(path.read_bytes(), altered)

    def test_metadata_drift(self):
        self.job.check("copy")
        path = self.dst / "metadata.json"
        path.write_text(json.dumps({**json.loads(path.read_text()), "cache_control": "no-cache"}))
        self.assertEqual(self.job.check("verify")[0]["errors"], {"metadata_mismatch": 1})

    def test_source_added_changed_removed(self):
        obj = replace(self.first, key="new.png")
        self.job.source.put(obj, BytesIO(b"new"))
        (self.src / "body").write_bytes(b"updated")
        removed = self.job.source.path(replace(self.first, bucket="character assets"))
        for part in removed.iterdir():
            part.unlink()
        removed.rmdir()
        report, ok = self.job.check("copy")
        self.assertFalse(ok)
        self.assertEqual(report["errors"], {"source_drift": 3})
        self.assertFalse(any(self.job.destination.root.iterdir()))

    def test_unexpected_object_and_missing_object(self):
        self.job.check("copy")
        self.job.destination.put(replace(self.first, key="extra.png"), BytesIO(b"x"))
        for part in self.dst.iterdir():
            part.unlink()
        self.dst.rmdir()
        report, ok = self.job.check("verify")
        self.assertFalse(ok)
        self.assertEqual(report["errors"], {"unexpected": 1})
        self.assertEqual(report["pending"], 1)

    def test_recordings_never_public(self):
        recording = replace(self.first, key="user-narrations/example.m4a", private=True)
        self.assertTrue(recording.target.startswith("private/"))
        self.assertEqual(recording.urls(), (None, None))
        with self.assertRaises(ValueError):
            replace(recording, private=False)

    def test_key_encoding_and_bucket_collision(self):
        other = replace(self.first, bucket="character assets")
        self.assertNotEqual(self.dst, self.job.destination.path(other))
        self.assertIn("character%20assets/", other.urls()[1])
        key = replace(self.first, key="books/niño + 50% #1?.mp3")
        for url in key.urls():
            self.assertTrue(url.endswith("/books/ni%C3%B1o%20%2B%2050%25%20%231%3F.mp3"))
        with self.assertRaises(ValueError):
            replace(self.first, key="../escape")

    def test_symlink_and_incomplete_store_fail_closed(self):
        (self.dst.parent).symlink_to(self.src.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.job.check("copy")
        self.dst.parent.unlink()
        (self.src / "body").unlink()
        with self.assertRaises(ValueError):
            self.job.check("verify")


if __name__ == "__main__":
    unittest.main(verbosity=2)
