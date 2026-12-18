"""Disposable S3 exercise. Only gateway endpoints and deterministic synthetic data."""
import hashlib
import json
import os
import socket
import sys
import time
from collections import Counter
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from threading import Lock

import boto3
from botocore.config import Config
from botocore.exceptions import (ClientError, ConnectionClosedError, EndpointConnectionError,
                                 IncompleteReadError, ReadTimeoutError, ResponseStreamingError)

phase, scale = sys.argv[1:]
full = scale == "full"
size_unit = 1024 * 1024 if full else 1024
groups = [("characters", 1850 if full else 16, 334), ("media", 4101 if full else 20, 588)]
metrics = Counter()
lock = Lock()


def check(condition, message):
    if not condition:
        raise ValueError(message)


def log(**kwargs):
    print(json.dumps(kwargs, sort_keys=True))


def fixtures():
    for bucket, count, volume in groups:
        # One zero-length object, one larger object, varied deterministic sizes.
        sizes = [0, 6 * size_unit]
        remaining = volume * size_unit - sum(sizes)
        for i in range(2, count):
            mean = remaining // (count - i)
            size = mean if i == count - 1 else mean + (i * 11113 % (mean // 2)) - mean // 4
            remaining -= size
            sizes.append(size)
        for i, length in enumerate(sizes):
            key = f"books/{i:05}.bin"
            if bucket == "media":
                if i == 1:
                    key = "user-narrations/demo/1/2/take.m4a"
                elif i == 2:
                    key = "books/niño + 50% #1?.mp3"
                elif i == 3:
                    key = "books/cover art.png"
            yield bucket, key, length


def target(bucket, key):
    return ("private-media" if key.startswith("user-narrations/") else "public-media", bucket + "/" + key)


def generate(bucket, key, length):
    return hashlib.shake_256(f"storia-lab/{bucket}/{key}".encode()).digest(length)


def attributes(key, digest):
    return dict(ContentType={".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".png": "image/png"}.get(
                    key[-4:], "application/octet-stream"),
                CacheControl="private, no-store" if key.startswith("user-narrations/") else "public, max-age=3600",
                Metadata={"sha256": digest, "fixture": "s3-v1"})


def connect(port):
    return boto3.client("s3", endpoint_url=f"http://gateway:{port}", region_name="us-east-1",
                        aws_access_key_id="synthetic", aws_secret_access_key=os.environ["LAB_SECRET"],
                        config=Config(signature_version="s3v4", s3={"addressing_style": "path"},
                                      connect_timeout=3, read_timeout=25, max_pool_connections=16,
                                      request_checksum_calculation="when_required",
                                      retries={"total_max_attempts": 1}))


def retry(operation, key, call, attempts=5):
    for attempt in range(1, attempts + 1):
        try:
            return call()
        except ClientError as e:
            status = e.response["ResponseMetadata"]["HTTPStatusCode"]
            if status not in (429, 500, 502, 503, 504) or attempt == attempts:
                raise
            reason = str(status)
        except (ConnectionClosedError, EndpointConnectionError, IncompleteReadError,
                ReadTimeoutError, ResponseStreamingError) as e:
            if attempt == attempts:
                raise
            reason = type(e).__name__
        with lock:
            metrics["retries"] += 1
            log(retry=attempt, operation=operation, key=key, reason=reason)
        time.sleep(min(0.1 * 2 ** (attempt - 1), 1.6))


def read(client, bucket, key):
    def fetch():
        response = client.get_object(Bucket=bucket, Key=key)
        with closing(response["Body"]) as stream:
            data = stream.read()
        check(len(data) == response["ContentLength"], f"short body {key}")
        return data, {k: response[k] for k in ("ContentType", "CacheControl", "Metadata")}
    return retry("GET", key, fetch)


def inventory(client, buckets):
    result = {}
    for bucket in buckets:
        paginator = client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=bucket, PaginationConfig={"PageSize": 500}):
            for item in page.get("Contents", []):
                name = bucket, item["Key"]
                check(name not in result, f"duplicate {name}")
                result[name] = item["Size"]
    return result


def process(row):
    bucket, key, length = row
    if phase == "seed":
        data = generate(*row)
        attrs = attributes(key, hashlib.sha256(data).hexdigest())
        retry("seed", key, lambda: src.put_object(Bucket=bucket, Key=key, Body=data, **attrs))
        return "seeded"
    if phase == "audit":
        # Rebuild the oracle from the fixture recipe, independent of copy results and stored hashes.
        expected = hashlib.sha256(generate(*row)).digest()
        attrs = attributes(key, expected.hex())
        group = "private-media" if key.startswith("user-narrations/") else "public-media"
        for client, name, path in ((src, bucket, key), (dst, group, f"{bucket}/{key}")):
            actual, headers = read(client, name, path)
            check(len(actual) == length and hashlib.sha256(actual).digest() == expected,
                  f"bad content {name}/{path}")
            check(headers == attrs, f"bad metadata {name}/{path}")
        return "verified"
    name, path = target(bucket, key)
    data, attrs = read(src, bucket, key)
    check(len(data) == length and hashlib.sha256(data).hexdigest() == attrs["Metadata"]["sha256"],
          f"source mismatch {key}")
    outcome = "skipped"
    if (name, path) not in existing:
        check(phase == "copy", "missing object on read-only resume")
        try:
            retry("PUT", path, lambda: dst.put_object(Bucket=name, Key=path, Body=data,
                                                       IfNoneMatch="*", **attrs))
            outcome = "copied"
        except ClientError as exc:
            if exc.response["ResponseMetadata"]["HTTPStatusCode"] != 412:
                raise
            # An earlier PUT may have succeeded before its response went missing.
            outcome = "recovered_without_overwrite"
    check(read(dst, name, path) == (data, attrs), f"destination mismatch {path}")
    return outcome


for host in ("source", "target"):
    try:
        socket.getaddrinfo(host, 9000)
    except socket.gaierror:
        continue
    raise RuntimeError("worker can resolve storage directly")

src, dst = connect(9001), connect(9002)
rows = list(fixtures())
sources = {(b, k): n for b, k, n in rows}
targets = {target(b, k): n for b, k, n in rows}
check(len(sources) == len(targets) == len(rows) and sum(sources.values()) == 922 * size_unit, "fixture counts")
started = time.monotonic()
for client, buckets in [(src, ["characters", "media"]), (dst, ["public-media", "private-media"])]:
    retry("ready", str(buckets), client.list_buckets, 15)
    if phase == "seed":
        for bucket in buckets:
            client.create_bucket(Bucket=bucket)
    if phase != "seed":
        listing = inventory(client, buckets)
        if client == src:
            check(listing == sources, "source inventory mismatch")
        else:
            existing = listing
            check(existing == ({} if phase == "copy" else targets), "destination inventory mismatch")
if phase == "resume":
    # Deliberately exhaust the retry budget on a dedicated probe, never on real fixtures.
    before = metrics["retries"]
    try:
        read(src, "characters", "outage-probe")
    except ClientError as error:
        check(error.response["ResponseMetadata"]["HTTPStatusCode"] == 503
              and metrics["retries"] - before == 4, "unexpected retry limit")
        log(probe="persistent_outage", attempts=5, result="failed_closed")
    else:
        raise RuntimeError("persistent outage returned success")
log(phase=phase, count=len(rows), bytes=sum(sources.values()))
with ThreadPoolExecutor(max_workers=10) as pool:
    for i, outcome in enumerate(pool.map(process, rows), 1):
        metrics[outcome] += 1
        if i % 1000 == 0:
            log(phase=phase, completed=i)
if phase == "copy":
    check(metrics["recovered_without_overwrite"] == 1 and metrics["retries"] >= 4, "fault coverage failed")
if phase == "resume":
    check(metrics["skipped"] == len(rows), "resume changed data")
log(phase=phase, passed=True, seconds=round(time.monotonic()-started, 2), **metrics)
