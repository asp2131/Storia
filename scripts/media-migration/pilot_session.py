"""Loratone R2 pilot. Verify the token only with Cloudflare, then sign locally."""
import base64
import getpass
import hashlib
import hmac
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import time
import warnings


BUCKET = "loratone-media-pilot"
ACTIONS = ["GetObject", "HeadObject", "PutObject"]


def verify_token(account, kind, token):
    if not re.fullmatch("[a-f0-9]{32}", account) or kind not in ("account", "user"):
        raise ValueError("Expected a 32-character Cloudflare account ID and user or account token type.")
    if not re.fullmatch("[!-~]{20,512}", token):
        raise ValueError("Enter only the token value, without quotes or a Bearer prefix.")
    owner = f"accounts/{account}" if kind == "account" else "user"
    # Fixed TLS host, no redirects and no credential-bearing command line or logs.
    conn = http.client.HTTPSConnection("api.cloudflare.com", timeout=15)
    try:
        conn.request("GET", f"/client/v4/{owner}/tokens/verify",
                     headers={"Authorization": "Bearer " + token})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError(f"Cloudflare returned HTTP {response.status}. Check the token type and value.")
        result = json.loads(response.read(32768)).get("result") or {}
        if result.get("status") != "active" or not re.fullmatch("[a-f0-9]{32}", result.get("id", "")):
            raise ValueError("Cloudflare did not confirm an active token ID.")
        return result["id"], hashlib.sha256(token.encode()).hexdigest()
    finally:
        conn.close()


def encode(value):
    raw = json.dumps(value, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=")


MIGRATION_PREFIXES = {
    "loratone-media": ["storia-storage/books/", "storia-storage/cover-images/",
                       "storia-storage/audio/", "storia-storage/narrations/", "character assets/"],
    "loratone-private": ["storia-storage/user-narrations/", "storia-storage/pdfs/"],
}


def issue(account, access, secret, *, bucket=BUCKET):
    for name, value, size in (("account ID", account, 32), ("access key ID", access, 32),
                              ("secret access key", secret, 64)):
        if not re.fullmatch(r"[0-9a-f]{%d}" % size, value):
            raise ValueError(f"Unexpected {name} format. Use R2 S3 credentials.")
    now = int(time.time())
    host = f"{account}.r2.cloudflarestorage.com"
    if bucket == BUCKET:
        prefix = f"pilot/{secrets.token_hex(12)}"
        keys = [f"{prefix}/{index:02}" for index in range(1, 26)]
        prefixes = []
    elif bucket in MIGRATION_PREFIXES:
        keys = []
        prefixes = MIGRATION_PREFIXES[bucket]
        if not prefixes or any(not p.endswith("/") or p in ("/", "storia-storage/") for p in prefixes):
            raise ValueError("Missing or overly broad migration prefixes")
    else:
        raise ValueError("Unknown Loratone bucket")
    claims = {
        "bucket": bucket, "actions": ACTIONS, "paths": {"objectPaths": keys, "prefixPaths": prefixes},
        "sub": account, "iss": access, "aud": host, "iat": now, "exp": now + 1800,
    }
    message = encode({"alg": "HS256", "typ": "JWT"}) + b"." + encode(claims)
    sig = hmac.digest(secret.encode(), message, "sha256")
    jwt = message + b"." + base64.urlsafe_b64encode(sig).rstrip(b"=")
    return {
        "endpoint": "https://" + host, "bucket": bucket, "keys": keys, "expires": claims["exp"],
        "accessKeyId": access, "secretAccessKey": hashlib.sha256(jwt).hexdigest(),
        "sessionToken": base64.b64encode(b"jwt/" + jwt).decode(),
    }


def migration_sessions():
    print("Only Cloudflare receives the token for verification. No files will be uploaded.")
    print("Use the 24-hour Loratone migration user token restricted to loratone-media and loratone-private.")
    account = getpass.getpass("Cloudflare account ID (hidden): ").strip()
    try:
        access, secret = verify_token(account, "user", getpass.getpass("R2 user token value (hidden): ").strip())
        sessions = {bucket: issue(account, access, secret, bucket=bucket) for bucket in MIGRATION_PREFIXES}
    except (OSError, http.client.HTTPException, json.JSONDecodeError, ValueError):
        sys.exit("Could not verify Cloudflare token or scope. No session saved.")
    directory = Path(tempfile.mkdtemp(prefix="loratone-migration-", dir="/private/tmp"))
    for bucket, session in sessions.items():
        with open(directory / f"{bucket}.json", "x", opener=lambda p, f: os.open(p, f, 0o600)) as out:
            json.dump(session, out)
    print("Created two separate 30-minute sessions. Bucket permissions still require a live check.")
    print(f"Share only this directory path with Codex: {directory}")


def main():
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        sys.exit("Use a local interactive terminal. Do not pass credentials on the command line.")
    warnings.simplefilter("error", getpass.GetPassWarning)
    if sys.argv[1:] == ["--migration"]:
        return migration_sessions()
    if sys.argv[1:]:
        sys.exit("Usage: python3 -I pilot_session.py [--migration]")
    print(f"Confirm Object Read & Write is restricted to {BUCKET} in Cloudflare.")
    print("Only Cloudflare's token verification endpoint will receive the token. No uploads.")
    if input("Confirm the bucket name: ").strip() != BUCKET:
        sys.exit("Bucket mismatch. No credentials requested.")
    try:
        kind = input("R2 token type [user/account, default user]: ").strip().lower() or "user"
        account = getpass.getpass("Cloudflare account ID (hidden): ").strip()
        access, secret = verify_token(account, kind, getpass.getpass("R2 token value (hidden): ").strip())
        session = issue(account, access, secret)
    except (OSError, http.client.HTTPException, json.JSONDecodeError):
        sys.exit("Could not verify with Cloudflare. No session saved.")
    except ValueError as exc:
        sys.exit(str(exc))
    os.umask(0o077)
    path = Path(tempfile.mkdtemp(prefix="loratone-r2-", dir="/private/tmp")) / "session.json"
    with path.open("x") as output:
        json.dump(session, output)
    print("Created a 30-minute session for 25 exact keys. Nothing uploaded.")
    print(f"Share only this path with Codex: {path}")


if __name__ == "__main__":
    main()
