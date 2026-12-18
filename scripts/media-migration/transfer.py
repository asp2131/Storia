"""Production copy worker. One R2 session, one source manifest and no source credentials."""
import base64
import hashlib
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

MEDIA = "loratone-media"
PRIVATE = "loratone-private"
PREFIXES = {
    MEDIA: ("storia-storage/books/", "storia-storage/cover-images/", "storia-storage/audio/",
            "storia-storage/narrations/", "character assets/"),
    PRIVATE: ("storia-storage/user-narrations/", "storia-storage/pdfs/"),
}


def require(value, reason):
    if not value:
        raise ValueError(reason)


def destination(row):
    name = row["name"]
    key = row["bucket"] + "/" + name
    require(all(p not in ("", ".", "..") for p in name.split("/")), "ambiguous path")
    require(not re.search(r"[\x00-\x1f\x7f\\]|%[a-fA-F0-9]{2}", key), "unsafe key")
    require(len(key.encode()) <= 1024, "overlong key")
    if key.startswith("storia-storage/pdfs/") or row["personal"] or "user-narrations" in name.lower() or row["public"] is not True:
        require(key.startswith(PREFIXES[PRIVATE]), "private path needs review")
        return PRIVATE, key
    require(key.startswith(PREFIXES[MEDIA]), "unclassified source path")
    return MEDIA, key


def validate(session, bucket):
    require(session["bucket"] == bucket and bucket in PREFIXES, "wrong destination")
    raw = base64.b64decode(session["sessionToken"], validate=True)
    require(raw.startswith(b"jwt/"), "temporary credentials required")
    token = raw[4:]
    claims = json.loads(base64.urlsafe_b64decode(token.split(b".")[1] + b"=="))
    host = claims["sub"] + ".r2.cloudflarestorage.com"
    require(re.fullmatch("[a-f0-9]{32}", claims["sub"]) and claims["aud"] == host and
            session["endpoint"] == "https://" + host and claims["iss"] == session["accessKeyId"] and
            hashlib.sha256(token).hexdigest() == session["secretAccessKey"], "session mismatch")
    require(claims["bucket"] == bucket and "scope" not in claims and
            set(claims["actions"]) == {"GetObject", "HeadObject", "PutObject"} and
            claims["paths"] == {"objectPaths": [], "prefixPaths": list(PREFIXES[bucket])}, "invalid scope")
    require(claims["iat"] <= time.time() < session["expires"] - 120 and
            session["expires"] == claims["exp"] <= claims["iat"] + 1800, "session lifetime")


def sync_object(client, row, root, bucket, copy):
    actual, key = destination(row)
    require(actual == bucket, "misrouted record")
    name = hashlib.sha256(key.encode()).hexdigest()
    body = (root / name).read_bytes()
    digest = hashlib.sha256(body).hexdigest()
    require(digest == row["sha256"] and len(body) == int(row["bytes"]), "source mismatch")
    params = {"Bucket": bucket, "Key": key}
    attrs = {"ContentType": row["mime"], "CacheControl": row["cache"],
             "Metadata": {"sha256": digest}}
    created = False
    try:
        client.head_object(**params)
    except client.exceptions.ClientError as exc:
        if not copy or exc.response["ResponseMetadata"]["HTTPStatusCode"] != 404:
            raise
        try:
            client.put_object(**params, **attrs, Body=body, IfNoneMatch="*")
            created = True
        except client.exceptions.ClientError as race:
            if race.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
                raise
    response = client.get_object(**params)
    with closing(response["Body"]) as data:
        require(data.read() == body, "remote byte mismatch")
    require(all(response.get(k) == v for k, v in attrs.items()), "remote metadata mismatch")
    return name, digest, created


def run(mode, bucket, session, root):
    import boto3
    from botocore.config import Config
    from botocore.exceptions import ClientError
    validate(session, bucket)
    client = boto3.client("s3", endpoint_url=session["endpoint"], region_name="auto",
                          aws_access_key_id=session["accessKeyId"], aws_secret_access_key=session["secretAccessKey"],
                          aws_session_token=session["sessionToken"], config=Config(
                              signature_version="s3v4", s3={"addressing_style": "path", "payload_signing_enabled": True},
                              retries={"mode": "standard", "total_max_attempts": 5},
                              connect_timeout=5, read_timeout=30, request_checksum_calculation="when_required"))

    def no_expect(request, **kwargs):
        del request.headers["Expect"]
    client.meta.events.register("before-sign.s3.PutObject", no_expect)

    def probe(key):
        try:
            client.head_object(Bucket=bucket, Key=key)
            return 200
        except ClientError as exc:
            return exc.response["ResponseMetadata"]["HTTPStatusCode"]

    require(probe("outside-migration-scope") == 403, "restriction not confirmed")
    for prefix in PREFIXES[bucket]:
        require(probe(prefix + "loratone-readonly-probe") in (200, 404), "prefix inaccessible")
    if mode == "check":
        print("HEAD checks passed for", bucket)
        return
    rows = json.loads((root / "ready.json").read_bytes())
    keys = [destination(row) for row in rows]
    require(keys and len(set(keys)) == len(keys) and all(b == bucket for b, _ in keys), "job mismatch")

    def process(row):
        require(session["expires"] > time.time() + 20, "expiring session")
        return sync_object(client, row, root, bucket, mode == "copy")

    with ThreadPoolExecutor(max_workers=10) as pool:
        created = 0
        for number, (name, digest, new) in enumerate(pool.map(process, rows), 1):
            created += new
            print(json.dumps({"object": name, "sha256": digest, "created": new}), flush=True)
            if number % 250 == 0:
                print(bucket, number, "verified", file=sys.stderr)
        print(json.dumps({"mode": mode, "verified": len(keys), "created": created}), flush=True)


if __name__ == "__main__":
    try:
        require(sys.argv[1] in ("copy", "verify", "check"), "unexpected command")
        run(sys.argv[1], sys.argv[2], json.load(sys.stdin), Path("/staged"))
    except Exception as error:
        status = getattr(error, "response", {}).get("ResponseMetadata", {}).get("HTTPStatusCode")
        sys.exit(f"Transfer stopped ({type(error).__name__}, status {status}). Source unchanged.")
