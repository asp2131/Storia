"""Recompute the local inventory and compare both remote passes before preparing any URL list."""
from pathlib import Path
from collections import Counter
import hashlib
import json
import re
import runpy
import sys

here = Path(__file__).parent.resolve()
source = runpy.run_path(str(here / "stage_source.py"))


def check(test, why):
    if not test:
        raise ValueError(why)


def read_receipt(file, expected, mode):
    with file.open() as input_file:
        lines = [json.loads(line) for line in input_file]
    check(len(lines) == len(expected) + 1, "incomplete log")
    summary = lines.pop()
    check(summary["mode"] == mode and summary["verified"] == len(expected), "receipt count")
    check({r["object"]: r["sha256"] for r in lines} == expected, "unexpected keys or checksum")
    new = sum(int(r["created"]) for r in lines)
    check(new == summary["created"] and (mode == "copy" or new == 0), "inconsistent write count")
    return new


def audit(root):
    inventory = json.loads((root / "inventory.json").read_bytes())
    expected = {}
    for row in inventory:
        # Derive classification independently, and require the source key to match exactly.
        private = (row["personal"] or not row["public"] or
                   row["name"].lower().startswith(("user-narrations/", "pdfs/")))
        bucket = "loratone-private" if private else "loratone-media"
        key = row["bucket"] + "/" + row["name"]
        check((bucket, key) not in expected, "duplicate key")
        expected[bucket, key] = row
    check(bool(expected), "empty inventory")
    stats = {}
    eligible = {}
    total = Counter()
    published = set(json.loads((root / "published.json").read_bytes()))
    for bucket in ["loratone-media", "loratone-private"]:
        directory = root / bucket
        rows = json.loads((directory / "ready.json").read_bytes())
        hashes = {}
        for row in rows:
            key = row["bucket"] + "/" + row["name"]
            original = expected.pop((bucket, key))
            cache = "private, no-store" if bucket == "loratone-private" else original["cache"]
            check(dict(original, cache=cache, sha256=row["sha256"]) == row, "metadata drift")
            name = hashlib.sha256(key.encode()).hexdigest()
            body = (directory / name).read_bytes()
            digest = hashlib.sha256(body).hexdigest()
            check(source["checksum"](body, row["etag"]) and digest == row["sha256"] and
                  len(body) == int(row["bytes"]), "local integrity")
            hashes[name] = digest
            total[bucket] += len(body)
            if key in published:
                check(bucket == "loratone-media" and key.startswith("storia-storage/") and
                      row["mime"].startswith(("audio/", "image/")) and len(body) > 0,
                      "unexpected proposed public object")
                eligible[key] = digest
        stats[bucket] = dict(count=len(hashes), bytes=total[bucket])
        for mode in ("copy", "verify"):
            logs = sorted(root.glob(f"{bucket}-{mode}.*"), key=lambda f: f.stat().st_mtime_ns)
            check(bool(logs), "missing " + mode)
            writes = read_receipt(logs[-1], hashes, mode)
            stats[bucket][mode + "_writes"] = writes
    check(not expected and set(eligible) == published, "incomplete snapshot")
    print(json.dumps(stats))
    print(len(eligible), "published candidates. No app or DNS changes.")
    (root / "verified-candidates.json").write_text(json.dumps(eligible, sort_keys=True))
    (root / "audit.json").write_text(json.dumps(stats, indent=2))


if __name__ == "__main__":
    check(re.fullmatch("run-[a-z0-9-]{1,50}", sys.argv[1]), "run ID")
    audit(here / ".lab" / sys.argv[1])
