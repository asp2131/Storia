"""Run inside the restricted pilot container. Never accepts parent credentials."""
import base64
from contextlib import closing
import hashlib
import json
from pathlib import Path
import re
import sys
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

BUCKET = "loratone-media-pilot"


def require(value, message):
    if not value:
        raise ValueError(message)


def validate(session):
    require(session["bucket"] == BUCKET, "Wrong bucket")
    raw = base64.b64decode(session["sessionToken"], validate=True)
    require(raw.startswith(b"jwt/"), "Expected a temporary credential")
    claims = json.loads(base64.urlsafe_b64decode(raw[4:].split(b".")[1] + b"=="))
    host = claims["sub"] + ".r2.cloudflarestorage.com"
    require(re.fullmatch("[a-f0-9]{32}", claims["sub"]) and claims["aud"] == host and
            session["endpoint"] == "https://" + host, "Invalid R2 host")
    require(claims["bucket"] == BUCKET and claims["iss"] == session["accessKeyId"] and
            "scope" not in claims and set(claims["actions"]) == {"GetObject", "PutObject", "HeadObject"},
            "Invalid permission set")
    require(time.time() + 120 < claims["exp"] <= claims["iat"] + 1800 and
            session["expires"] == claims["exp"] and
            claims["iat"] <= time.time(), "Expired or invalid session")
    prefix = session["keys"][0].rsplit("/", 1)[0]
    require(re.fullmatch("pilot/[0-9a-f]{24}", prefix) and
            session["keys"] == [f"{prefix}/{i:02}" for i in range(1, 26)] and
            claims["paths"] == {"prefixPaths": [], "objectPaths": session["keys"]}, "Invalid pilot scope")


def status(client, key):
    try:
        client.head_object(Bucket=BUCKET, Key=key)
        return 200
    except ClientError as exc:
        return exc.response["ResponseMetadata"]["HTTPStatusCode"]


def run(session, mode):
    validate(session)
    client = boto3.client("s3", endpoint_url=session["endpoint"], region_name="auto",
                          aws_access_key_id=session["accessKeyId"], aws_secret_access_key=session["secretAccessKey"],
                          aws_session_token=session["sessionToken"], config=Config(
                              signature_version="s3v4", s3={"addressing_style": "path", "payload_signing_enabled": True},
                              retries={"mode": "standard", "total_max_attempts": 4},
                              connect_timeout=5, read_timeout=30, request_checksum_calculation="when_required"))
    # Suppress the optional 100-continue handshake for R2's single PUTs.
    def no_expect(request, **kwargs):
        del request.headers["Expect"]
    client.meta.events.register("before-sign.s3.PutObject", no_expect)
    keys = session["keys"]
    first = status(client, keys[0])
    require(first in (200, 404), f"Pilot HEAD returned {first}")
    require(status(client, keys[0] + "-outside") == 403, "Path restriction not confirmed")
    if mode == "browser":
        seconds = min(120, int(session["expires"] - time.time()) - 2)
        require(seconds > 5 and not sys.stdout.isatty(), "Pipe to browser only")
        print(json.dumps([client.generate_presigned_url("get_object",
              Params={"Bucket": BUCKET, "Key": key}, ExpiresIn=seconds) for key in keys]))
        return
    print("Pilot HEAD permitted and out-of-scope HEAD denied", flush=True)
    if mode == "check":
        with ThreadPoolExecutor(max_workers=4) as jobs:
            counts = Counter(jobs.map(lambda key: status(client, key), keys))
        print("Permitted object HEAD statuses:", dict(counts))
        require(set(counts).issubset({200, 404}), "Could not inspect all pilot keys")
        return

    records = json.loads(Path("/sample/sample.json").read_bytes())["verified"]
    require(len(records) == 25 and len({row["sha256"] for row in records}) == 25, "Expected 25 unique samples")
    staged = []
    for key, row in zip(keys, records):
        data = (Path("/sample") / key[-2:]).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        require(digest == row["sha256"] and len(data) == row["length"], "Sample integrity failure")
        require(row["key"].startswith(("storia-storage/books/", "storia-storage/cover-images/",
                                        "storia-storage/audio/", "storia-storage/narrations/")) and
                "user-narrations" not in row["key"].lower() and
                row["type"].startswith(("image/", "audio/")), "Not a public pilot asset")
        staged.append((key, row["type"], digest, data))

    if mode == "compare":
        require(first == 200, "Comparison requires an existing pilot object")
        key, mime, digest, data = staged[0]
        for handshake in (True, False):
            if handshake:
                client.meta.events.unregister("before-sign.s3.PutObject", no_expect)
            else:
                client.meta.events.register("before-sign.s3.PutObject", no_expect)
            try:
                client.put_object(Bucket=BUCKET, Key=key, Body=data, IfNoneMatch="*",
                                  ContentType=mime, Metadata={"sha256": digest})
            except ClientError as error:
                code = error.response["ResponseMetadata"]["HTTPStatusCode"]
                print("SDK handshake", handshake, "HTTP", code)
                require(code == 412, "Expected precondition failure")
            else:
                raise ValueError("Duplicate unexpectedly accepted")
        with closing(client.get_object(Bucket=BUCKET, Key=key)["Body"]) as body:
            require(body.read() == data, "Unexpected change")
        print("Original bytes confirmed")
        return

    for key, mime, digest, data in staged:
        require(time.time() + 5 < session["expires"], "Session is expiring")
        try:
            client.put_object(Bucket=BUCKET, Key=key, Body=data, IfNoneMatch="*",
                              ContentType=mime, Metadata={"sha256": digest})
            outcome = "created"
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
                raise
            outcome = "already present"
        response = client.get_object(Bucket=BUCKET, Key=key)
        with closing(response["Body"]) as body:
            require(body.read() == data and response["Metadata"]["sha256"] == digest
                    and response["ContentType"] == mime, "R2 read-back mismatch")
        if mime.startswith("audio/"):
            start = len(data) // 2
            end = min(len(data) - 1, start + 4095)
            response = client.get_object(Bucket=BUCKET, Key=key, Range=f"bytes={start}-{end}")
            with closing(response["Body"]) as body:
                require(response["ResponseMetadata"]["HTTPStatusCode"] == 206 and
                        body.read() == data[start:end+1], "R2 range mismatch")
        print(key[-2:], outcome, "verified", flush=True)


if __name__ == "__main__":
    try:
        require(sys.argv[1:] in [["check"], ["upload"], ["browser"], ["compare"]], "Unknown mode")
        run(json.load(sys.stdin), sys.argv[1])
    except ClientError as error:
        # Capture only Cloudflare's correlation ID for future support cases.
        ray = error.response["ResponseMetadata"].get("HTTPHeaders", {}).get("cf-ray", "")
        if re.fullmatch(r"[a-fA-F0-9]{12,24}(-[A-Z]{3})?", ray):
            print("Cloudflare Ray ID:", ray)
        code = str(error.response.get("Error", {}).get("Code", "unknown"))
        if not re.fullmatch("[A-Za-z0-9]{1,36}", code):
            code = "unknown"
        message = str(error.response.get("Error", {}).get("Message", "")).lower()
        print("Error categories:", [word for word in (
            "permission", "token", "access denied", "signature", "scope", "read-only",
            "unauthorized", "write", "header", "condition", "policy", "forbidden",
        ) if word in message])
        sys.exit(f"{error.operation_name} failed with HTTP {error.response['ResponseMetadata']['HTTPStatusCode']} ({code})")
    except (ValueError, KeyError, TypeError, OSError, IndexError, BotoCoreError) as error:
        sys.exit(f"Pilot stopped ({type(error).__name__}). Check session, permissions and inputs.")
