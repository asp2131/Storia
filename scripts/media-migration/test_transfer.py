import hashlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

here = Path(__file__).parent
worker = runpy.run_path(str(here / "transfer.py"))
stage = runpy.run_path(str(here / "stage_source.py"))
issuer = runpy.run_path(str(here / "pilot_session.py"))
destination = worker["destination"]
sync = worker["sync_object"]
media, private = worker["MEDIA"], worker["PRIVATE"]
data = b"synthetic"
row = dict(bucket="storia-storage", name="books/1/cover.png", personal=False, public=True,
           bytes=str(len(data)), sha256=hashlib.sha256(data).hexdigest(), mime="image/png", cache="max-age=3600")


class ServiceError(Exception):
    def __init__(self, code):
        self.response = {"ResponseMetadata": {"HTTPStatusCode": code}}


class TransferTest(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        self.client = Mock()
        self.client.exceptions = SimpleNamespace(ClientError=ServiceError)
        key = destination(row)[1]
        (self.root / hashlib.sha256(key.encode()).hexdigest()).write_bytes(data)
        self.client.get_object.return_value = dict(Body=io.BytesIO(data), ContentType=row["mime"],
            CacheControl=row["cache"], Metadata={"sha256":row["sha256"]})

    def test_safe_routing(self):
        for name in ["user-narrations/1/2", "pdfs/test.pdf"]:
            self.assertEqual(destination(dict(row, name=name))[0], private)
        self.assertEqual(destination(row)[0], media)
        for change in [dict(personal=True), dict(public=False), dict(name="../books/file"),
                       dict(name="books/user-narrations/file"),dict(name="books/%2Fsecret"),dict(name="new/file")]:
            with self.assertRaises(ValueError):
                destination({**row, **change})

    def test_sessions(self):
        for bucket in [private, media]:
            session = issuer["issue"]("a"*32, "b"*32, "c"*64, bucket=bucket)
            worker["validate"](session, bucket)
            with self.assertRaises(ValueError):
                worker["validate"](session, media if bucket == private else private)

    def test_source_checksums(self):
        parts = hashlib.md5(data).digest()
        for etag in [parts.hex(), hashlib.md5(parts).hexdigest()+"-1"]:
            self.assertTrue(stage["checksum"](data, etag))
            self.assertFalse(stage["checksum"](b"altered", etag))

    def test_conditional_create(self):
        self.client.head_object.side_effect = ServiceError(404)
        self.assertTrue(sync(self.client, row, self.root, media, True)[2])
        self.assertEqual(self.client.put_object.call_args.kwargs["IfNoneMatch"], "*")

    def test_lost_ack_checks_existing(self):
        self.client.head_object.side_effect = ServiceError(404)
        self.client.put_object.side_effect = ServiceError(412)
        self.assertFalse(sync(self.client, row, self.root, media, True)[2])
        self.client.get_object.assert_called_once()

    def test_existing_mismatch(self):
        self.client.get_object.return_value["Body"] = io.BytesIO(b"other")
        with self.assertRaises(ValueError):
            sync(self.client, row, self.root, media, True)
        self.client.put_object.assert_not_called()

    def test_denied_or_verify_never_uploads(self):
        for code, copy in [(403, True), (404, False)]:
            self.client.head_object.side_effect = ServiceError(code)
            with self.assertRaises(ServiceError):
                sync(self.client, row, self.root, media, copy)
        self.client.put_object.assert_not_called()


if __name__ == "__main__":
    unittest.main()
