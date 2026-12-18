"""Synthetic fixtures only. Both media and metadata are invented."""
from hashlib import sha256

SAMPLES = [
    ("storia-storage", "books/1/page 1.png", "image/png"),
    ("character assets", "books/1/page 1.png", "image/png"),
    ("storia-storage", "user-narrations/demo/1/2/take.m4a", "audio/mp4"),
    ("storia-storage", "books/1/niño + 50% #1?.mp3", "audio/mpeg"),
    ("storia-storage", "books/1/timestamps.json", "application/json"),
    ("storia-storage", "books/1/empty", "application/octet-stream"),
    ("storia-storage", "books/1/large.pdf", "application/pdf"),
]


def samples(count):
    for i in range(count):
        bucket, key, mime = SAMPLES[i] if i < len(SAMPLES) else (
            "storia-storage", f"books/{i}/cover.png", "image/png")
        private = key.startswith("user-narrations/")
        metadata = dict(bucket=bucket, key=key, content_type=mime,
                        cache_control="private, no-store" if private else "public, max-age=3600",
                        modified="2026-01-01T00:00:00Z", private=private)
        size = {4: 2, 5: 0, 6: 2_100_000}.get(i, 1024 + i % 100)
        payload = b"[]" if i == 4 else (sha256(str(i).encode()).digest() * (size // 32 + 1))[:size]
        yield metadata, payload
