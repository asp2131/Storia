import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaResolver } from "./resolve";

const source = "https://source.invalid";
const origin = source + "/storage/v1/object/public/";
const target = "https://media.invalid/";
const file = "storia-storage/books/1/page.png";
const original = origin + file;

vi.mock("./verified-public-keys.json", () => ({
  default: [
    "storia-storage/books/1/page.png",
    "character assets/books/niño + 50% #1?.mp3",
    "storia-storage/cover-images/Image Jun 29, 2026.png",
    "storia-storage/audio/Calm_&_Bright.mp3",
    // Even a malformed inventory must never publish these.
    "storia-storage/user-narrations/account/take.m4a",
    "storia-storage/books/../secret",
    "storia-storage/books/%2fsecret",
    "storia-storage/books//secret",
  ],
}));

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", source + "/");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("MEDIA_PROVIDER", "r2");
  vi.stubEnv("R2_PUBLIC_BASE_URL", target);
});
afterEach(() => vi.unstubAllEnvs());

describe("public media presentation", () => {
  it("preserves the encoded path, query order, fragment and already resolved URL", () => {
    const key = "character%20assets/books/ni%C3%B1o%20%2B%2050%25%20%231%3F.mp3?v=2&download=a+b#t=5";
    const { url } = createMediaResolver();
    expect(url(origin + key)).toBe(target + key);
    expect(url(url(origin + key))).toBe(target + key);
    expect(url(null)).toBeNull();
  });

  it("re-encodes legal raw characters to the canonical form the edge serves", () => {
    const { url } = createMediaResolver();
    expect(url(origin + "storia-storage/cover-images/Image%20Jun%2029,%202026.png?v=1"))
      .toBe(target + "storia-storage/cover-images/Image%20Jun%2029%2C%202026.png?v=1");
    expect(url(origin + "storia-storage/audio/Calm_&_Bright.mp3"))
      .toBe(target + "storia-storage/audio/Calm_%26_Bright.mp3");
  });

  it("uses the public Supabase setting only if the server setting is missing", () => {
    vi.stubEnv("SUPABASE_URL", undefined);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", source);
    expect(createMediaResolver().url(original)).toBe(target + file);
  });

  it.each([undefined, "", "supabase", "R2", "typo"])("keeps the source for mode %s", (mode) => {
    vi.stubEnv("MEDIA_PROVIDER", mode);
    expect(createMediaResolver().url(original)).toBe(original);
  });

  it.each([undefined, "", source, "http://cdn.invalid", "https://a:b@media.invalid",
    "https://media.invalid/path", "https://media.invalid?v=1", "https://media.invalid:99999"
  ])("keeps the source for an unsuitable destination %s", (value) => {
    vi.stubEnv("R2_PUBLIC_BASE_URL", value);
    expect(createMediaResolver().url(original)).toBe(original);
  });

  it.each([
    "", "/covers/example.png", "data:audio/mp3;base64,abc", "blob:abc",
    origin + "storia-storage/books/1/not-copied.png",
    origin + "other-bucket/books/1/page.png",
    origin + "storia-storage/user-narrations/account/take.m4a",
    origin + "storia-storage/%75ser-narrations/account/take.m4a",
    original.replace("public/", "sign/") + "?token=secret",
    original.replace("public/", "authenticated/"),
    original + "?token=secret", original + "?v=2&X-Amz-Signature=secret",
    original.replace("source.invalid", "source.invalid.example"),
    original.replace("source.invalid", "source.invalid@evil.invalid"),
    original.replace("https", "http"), original.replace("object/", "render/image/"),
    origin + "storia-storage/books/%2e%2e/secret",
    origin + "storia-storage/books/%252fsecret",
    origin + "storia-storage/books//secret",
    origin + "storia-storage/books%2f1/page.png",
    origin + "storia-storage/books/1/%xy",
  ])("leaves non-public, unverified or ambiguous input unchanged: %s", (input) => {
    expect(createMediaResolver().url(input)).toBe(input);
  });
});
