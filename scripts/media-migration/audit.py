"""Read-only synthetic oracle. Shares the fixture recipe, never the copier or its manifest."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import sys

from fixtures import samples


def audit(source, destination, count):
    expected = {source: set(), destination: set()}
    total_bytes = private_count = 0
    for metadata, payload in samples(count):
        name = metadata["bucket"] + "/" + metadata["key"]
        private = metadata["key"].startswith("user-narrations/")
        if metadata["private"] != private:
            raise ValueError(f"incorrect fixture privacy: {name}")
        private_count += int(private)
        total_bytes += len(payload)
        key = hashlib.sha256(name.encode()).hexdigest()
        digest = hashlib.sha256(payload).digest()
        for root, group in ((source, "objects"), (destination, "private" if private else "public")):
            path = root / group / key
            expected[root].add(path)
            for entry in (path.parent, path, path / "metadata.json", path / "body"):
                if entry.is_symlink():
                    raise ValueError(f"unexpected symlink: {entry}")
            if {p.name for p in path.iterdir()} != {"metadata.json", "body"}:
                raise ValueError(f"unexpected object layout: {path}")
            if json.loads((path / "metadata.json").read_bytes()) != metadata:
                raise ValueError(f"metadata mismatch: {path}")
            with (path / "body").open("rb") as body:
                if hashlib.file_digest(body, "sha256").digest() != digest:
                    raise ValueError(f"payload mismatch: {path}")

    for root, paths in expected.items():
        if len(paths) != count or set(root.iterdir()) != {p.parent for p in paths} or set(root.glob("*/*")) != paths:
            raise ValueError(f"unexpected object inventory: {root}")
    return {"command": "audit", "matched_per_store": count, "bytes_per_store": total_bytes,
            "private": private_count, "public": count - private_count}


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--count", type=int, default=12)
    count = cli.parse_args().count
    if not 1 <= count <= 10000:
        cli.error("count must be between 1 and 10000")
    if os.getuid() == 0 or {name for _, name in socket.if_nameindex()} != {"lo"}:
        sys.exit("expected non-root offline container")
    for folder in ("/", "/source", "/destination", "/state"):
        if not os.statvfs(folder).f_flag & os.ST_RDONLY:
            sys.exit(f"expected read-only mount: {folder}")
    try:
        print(json.dumps(audit(Path("/source"), Path("/destination"), count)))
    except (ValueError, OSError) as error:
        sys.exit(f"Audit failed: {error}")
