"""Stage read-only Supabase source objects by hash, separately from the R2 workers."""
import collections
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import runpy
import sys
import threading
import time
import urllib.parse
import uuid

HERE = Path(__file__).parent.resolve()
transfer = runpy.run_path(str(HERE / "transfer.py"))
destination = transfer["destination"]
require = transfer["require"]
HOST = "gbtohjbmchjgdfwwlhyy.supabase.co"
local = threading.local()


def checksum(data, tag):
    # Supabase object tags use either a plain digest or the S3 multipart form.
    def md5(block):
        return hashlib.md5(block, usedforsecurity=False)

    tag = tag.strip('"')
    if tag == md5(data).hexdigest():
        return True
    for chunk in (5*1024*1024, 6*1024*1024, 8*1024*1024, 5_000_000, 6_000_000):
        parts = [md5(data[i:i+chunk]).digest() for i in range(0, len(data), chunk)]
        if tag == md5(b"".join(parts)).hexdigest() + "-" + str(len(parts)):
            return True
    return False


def fetch(row, key):
    path = "/storage/v1/object/public/" + urllib.parse.quote(key, safe="/")
    length = int(row["bytes"])
    require(row["public"] and 0 <= length <= 32 * 1024**2, "source")
    for attempt in range(5):
        if not getattr(local, "conn", None):
            local.conn = http.client.HTTPSConnection(HOST, timeout=35)
        try:
            local.conn.request("GET", path, headers={"Accept-Encoding": "identity"})
            res = local.conn.getresponse()
            data = res.read(length + 1)
            if res.status == 200:
                require(len(data) == length, "length")
                require(checksum(data, row["etag"]), "etag")
                return data
            if res.status not in (429, 500, 502, 503, 504):
                raise ValueError(f"HTTP-{res.status}")
        except (OSError, http.client.HTTPException):
            pass
        local.conn.close()
        local.conn = None
        time.sleep(0.4 * (2**attempt))
    raise ValueError("retry-limit")


def stage(row, root):
    bucket, key = destination(row)
    name = hashlib.sha256(key.encode()).hexdigest()
    target = root / bucket / name
    try:
        if target.is_symlink():
            raise ValueError("link")
        if not target.exists():
            data = fetch(row, key)
            tmp = target.parent / (".stage-" + uuid.uuid4().hex)
            with tmp.open("xb") as out:
                out.write(data)
            tmp.rename(target)
        data = target.read_bytes()
        require(len(data) == int(row["bytes"]) and checksum(data, row["etag"]), "staged-integrity")
        cache = "private, no-store" if bucket == "loratone-private" else row["cache"]
        return bucket, dict(row, cache=cache, sha256=hashlib.sha256(data).hexdigest())
    except ValueError as exc:
        return None, (name, str(exc))
    except OSError:
        return None, (name, "filesystem")


def main():
    os.umask(0o077)
    run = sys.argv[1]
    require(re.fullmatch("run-[a-z0-9-]{1,50}", run), "run ID")
    root = HERE / ".lab" / run
    require(root.is_dir() and not root.is_symlink() and root.stat().st_mode & 0o077 == 0, "run directory")
    rows = json.loads((root / "inventory.json").read_bytes())
    keys = [destination(row) for row in rows]
    require(keys and len(keys) == len(set(keys)), "invalid inventory")
    for bucket in transfer["PREFIXES"]:
        folder = root / bucket
        folder.mkdir(exist_ok=True, mode=0o700)
        require(not folder.is_symlink() and not folder.stat().st_mode & 0o077, "staging directory")
    if sys.argv[2:] == ["--sample"]:
        rows = [next(r for r in rows if r["bucket"] == "character assets"),
                next(r for r in rows if r["name"].startswith("books/") and r["bucket"] == "storia-storage"),
                next(r for r in rows if int(r["bytes"]) == 0),
                next(r for r in rows if '-2"' in r['etag'])]
    else:
        require(sys.argv[2:] == ["--stage"], "expected --stage")
    groups = collections.defaultdict(list)
    failures = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for i, (bucket, item) in enumerate(pool.map(lambda row: stage(row, root), rows), 1):
            if not bucket:
                failures[item[0]] = item[1]
            else:
                groups[bucket].append(item)
            if i % 250 == 0:
                print(i, "checked", len(failures), "errors", flush=True)
    print("Staged", {k: len(v) for k, v in groups.items()}, "errors", collections.Counter(failures.values()))
    if failures:
        (root / "failed.json").write_text(json.dumps(failures))
        sys.exit(1)
    if sys.argv[2:] == ["--stage"]:
        for bucket, records in groups.items():
            target = root / bucket / "ready.json"
            tmp = target.with_suffix(".pending")
            tmp.write_text(json.dumps(records))
            tmp.replace(target)


if __name__ == "__main__":
    main()
