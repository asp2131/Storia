"""Offline migration rehearsal. The only storage adapter is a directory of fixtures."""
import argparse
from collections import Counter
from dataclasses import asdict, dataclass
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import socket
import sqlite3
import sys
from tempfile import TemporaryDirectory
from urllib.parse import quote

from fixtures import samples


@dataclass(frozen=True)
class Object:
    bucket: str
    key: str
    content_type: str
    cache_control: str
    modified: str
    private: bool

    def __post_init__(self):
        if self.bucket not in ("storia-storage", "character assets"):
            raise ValueError("unknown synthetic bucket")
        if any(p in ("", ".", "..") for p in self.key.split("/")) or "\\" in self.key:
            raise ValueError("invalid key")
        if type(self.private) is not bool or (self.key.startswith("user-narrations/") and not self.private):
            raise ValueError("invalid privacy classification")

    @property
    def name(self):
        return f"{self.bucket}/{self.key}"

    @property
    def target(self):
        return ("private/" if self.private else "public/") + self.name

    def urls(self):
        if self.private:
            return None, None
        path = quote(self.name, safe="/")
        return "https://source.invalid/storage/v1/object/public/" + path, "https://media.invalid/" + path


def stream_digest(reader, writer=None):
    digest, size = sha256(), 0
    while chunk := reader.read(256 * 1024):
        if writer is not None:
            writer.write(chunk)
        digest.update(chunk)
        size += len(chunk)
    return size, digest.hexdigest()


class Store:
    """Opaque filenames preserve object keys even on case-insensitive hosts."""
    def __init__(self, root, destination=False):
        self.root = root
        self.destination = destination

    def path(self, obj):
        folder = ("private" if obj.private else "public") if self.destination else "objects"
        return self.root / folder / sha256(obj.name.encode()).hexdigest()

    def put(self, obj, reader, expected=None):
        path = self.path(obj)
        path.parent.mkdir(exist_ok=True)
        if path.exists():
            raise FileExistsError("refusing overwrite")
        # Publish only complete, validated objects. Interrupted staging is never a valid object.
        with TemporaryDirectory(dir=self.root, prefix=".stage-") as tmp:
            stage = Path(tmp) / "object"
            stage.mkdir()
            (stage / "metadata.json").write_text(json.dumps(asdict(obj)))
            with (stage / "body").open("xb") as out:
                observed = stream_digest(reader, out)
            if expected is not None and observed != expected:
                raise ValueError("source changed during copy")
            stage.rename(path)

    def scan(self):
        result = {}
        for folder in self.root.iterdir():
            if folder.is_symlink() or not folder.is_dir():
                raise ValueError("unexpected store entry")
            if folder.name.startswith(".stage-"):
                raise ValueError("unfinished staging directory, inspect before retrying")
            if folder.name not in (("private", "public") if self.destination else ("objects",)):
                raise ValueError("unknown store directory")
            for path in folder.iterdir():
                if path.is_symlink() or {p.name for p in path.iterdir()} != {"metadata.json", "body"}:
                    raise ValueError("malformed object")
                if any(p.is_symlink() or not p.is_file() for p in path.iterdir()):
                    raise ValueError("unsafe object entry")
                obj = Object(**json.loads((path / "metadata.json").read_text()))
                if self.path(obj) != path or obj.name in result:
                    raise ValueError("misplaced or duplicate object")
                with (path / "body").open("rb") as body:
                    result[obj.name] = (obj, stream_digest(body))
        return result


class Migration:
    def __init__(self, source, destination, state):
        self.source = Store(source)
        self.destination = Store(destination, destination=True)
        self.manifest = state / "manifest.sqlite"

    def seed(self, count):
        if any(self.source.root.iterdir()):
            raise ValueError("source already initialized")
        for metadata, body in samples(count):
            self.source.put(Object(**metadata), BytesIO(body))
        return {"seeded": count}

    def inventory(self):
        rows = self.source.scan()
        if not rows:
            raise ValueError("empty source")
        self.manifest.touch(exist_ok=False, mode=0o600)
        with sqlite3.connect(self.manifest) as db:
            db.execute("""CREATE TABLE objects (
                name TEXT PRIMARY KEY, metadata TEXT NOT NULL, size INTEGER NOT NULL,
                sha256 TEXT NOT NULL, target TEXT UNIQUE NOT NULL, original_url TEXT, new_url TEXT)""")
            db.executemany("INSERT INTO objects VALUES (?,?,?,?,?,?,?)", (
                (name, json.dumps(asdict(obj)), *digest, obj.target, *obj.urls())
                for name, (obj, digest) in rows.items()))
        return {"inventoried": len(rows), "bytes": sum(d[0] for _, d in rows.values())}

    def snapshot(self):
        with sqlite3.connect(self.manifest.as_uri() + "?mode=ro", uri=True) as db:
            rows = db.execute("SELECT name, metadata, size, sha256, target, original_url, new_url FROM objects")
            expected = {}
            for name, metadata, size, digest, target, old, new in rows:
                obj = Object(**json.loads(metadata))
                if (name, target, old, new) != (obj.name, obj.target, *obj.urls()):
                    raise ValueError("inconsistent manifest")
                expected[name] = (obj, (size, digest))
        if not expected:
            raise ValueError("empty manifest")
        return expected

    def check(self, command, limit=None):
        # Always re-read both stores, including objects already copied on previous runs.
        expected = self.snapshot()
        source = self.source.scan()
        destination = self.destination.scan()
        issues = []
        pending = []
        for name in sorted(expected.keys() | source.keys() | destination.keys()):
            if source.get(name) != expected.get(name):
                issues.append(("source_drift", name))
            if name not in destination:
                if name in expected:
                    pending.append(name)
            elif name not in expected:
                issues.append(("unexpected", name))
            else:
                obj, digest = destination[name]
                if obj != expected[name][0]:
                    issues.append(("metadata_mismatch", name))
                if digest != expected[name][1]:
                    issues.append(("content_mismatch", name))

        if command == "copy" and not issues:
            copied = pending[:limit]
            for name in copied:
                obj, digest = expected[name]
                with (self.source.path(obj) / "body").open("rb") as reader:
                    self.destination.put(obj, reader, digest)
                # Read back independently of the upload stream.
                path = self.destination.path(obj)
                with (path / "body").open("rb") as reader:
                    if stream_digest(reader) != digest or json.loads((path / "metadata.json").read_text()) != asdict(obj):
                        raise ValueError("read-back failed")
            return {"copied": len(copied), "already_present": len(destination),
                    "pending": len(pending) - len(copied), "verification_required": True}, True

        counts = Counter(kind for kind, _ in issues)
        ok = not issues and (command == "plan" or not pending)
        return {"inventory": len(expected), "source": len(source), "destination": len(destination),
                "pending": len(pending), "errors": dict(counts), "examples": issues[:5],
                "synthetic_match": not issues and not pending}, ok


def sandbox_check(command):
    import os
    if os.getuid() == 0 or {name for _, name in socket.if_nameindex()} != {"lo"}:
        raise RuntimeError("expected non-root offline container")
    allowed = {"seed": "/source", "inventory": "/state", "copy": "/destination"}.get(command)
    for path in ("/", "/source", "/destination", "/state"):
        if bool(os.statvfs(path).f_flag & os.ST_RDONLY) != (path != allowed):
            raise RuntimeError(f"unexpected mount permissions for {path}")


def main():
    cli = argparse.ArgumentParser()
    commands = cli.add_subparsers(dest="command", required=True)
    commands.add_parser("seed").add_argument("--count", type=int, default=12)
    commands.add_parser("copy").add_argument("--limit", type=int)
    for name in ("inventory", "plan", "verify", "reconcile"):
        commands.add_parser(name)
    args = cli.parse_args()
    sandbox_check(args.command)
    job = Migration(Path("/source"), Path("/destination"), Path("/state"))
    ok = True
    if args.command == "seed":
        if not 1 <= args.count <= 10000:
            cli.error("count must be between 1 and 10000")
        report = job.seed(args.count)
    elif args.command == "inventory":
        report = job.inventory()
    else:
        limit = getattr(args, "limit", None)
        if limit is not None and limit < 1:
            cli.error("limit must be positive")
        report, ok = job.check(args.command, limit)
    print(json.dumps({"command": args.command, **report}, ensure_ascii=False))
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, sqlite3.Error, ValueError, TypeError, RuntimeError) as error:
        sys.exit(f"Stopped: {error}")
