import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { putMedia, signS3, storagePathFromUrl } from "./store";

describe("signS3", () => {
  it("matches the AWS S3 SigV4 GET example", () => {
    const auth = signS3({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      headers: {
        range: "bytes=0-9",
        "x-amz-content-sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        "x-amz-date": "20130524T000000Z",
      },
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      region: "us-east-1",
      amzDate: "20130524T000000Z",
    });
    expect(auth).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, " +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, " +
        "Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });
});

describe("media store", () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://sb.example");
    vi.stubEnv("R2_PUBLIC_BASE_URL", "https://media.example");
    vi.stubEnv("STORAGE_PROVIDER", "r2");
    vi.stubEnv("R2_ACCOUNT_ID", "acct");
    vi.stubEnv("R2_ACCESS_KEY_ID", "id");
    vi.stubEnv("R2_SECRET_ACCESS_KEY", "secret");
    fetchSpy.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("writes new uploads to R2 with served metadata and returns the edge URL", async () => {
    const url = await putMedia("books/1/pages/a b,&.png", new Uint8Array([1, 2]), "image/png");
    expect(url).toBe("https://media.example/storia-storage/books/1/pages/a%20b%2C%26.png");
    const [target, init] = fetchSpy.mock.calls[0];
    expect(String(target)).toBe("https://acct.r2.cloudflarestorage.com/loratone-media/storia-storage/books/1/pages/a%20b%2C%26.png");
    expect(init.method).toBe("PUT");
    expect(init.headers).toMatchObject({ "content-type": "image/png", "x-amz-meta-served": "1", "if-none-match": "*" });
    expect(init.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=id\/\d{8}\/auto\/s3\/aws4_request/);
    expect(storagePathFromUrl(url)).toBe("books/1/pages/a b,&.png");
    // Signed path is strict RFC 3986, public URL matches the worker's encodeURIComponent form.
    expect(await putMedia("books/1/word_let's.mp3", new Uint8Array([1]), "audio/mpeg"))
      .toBe("https://media.example/storia-storage/books/1/word_let's.mp3");
    expect(String(fetchSpy.mock.calls[1][0])).toContain("word_let%27s.mp3");
  });

  it("surfaces R2 write failures", async () => {
    fetchSpy.mockResolvedValue(new Response("nope", { status: 403 }));
    await expect(putMedia("books/1/x.mp3", new Uint8Array([1]), "audio/mpeg")).rejects.toThrow("R2 upload failed: 403");
  });

  it("maps Supabase and R2 URLs back to the same path, nothing else", () => {
    expect(storagePathFromUrl("https://sb.example/storage/v1/object/public/storia-storage/books/1/a%20b.mp3?v=1")).toBe("books/1/a b.mp3");
    expect(storagePathFromUrl("https://media.example/storia-storage/books/1/a%20b.mp3")).toBe("books/1/a b.mp3");
    expect(storagePathFromUrl("https://evil.example/storia-storage/books/1/a.mp3")).toBeNull();
    expect(storagePathFromUrl("https://media.example/storia-storage/books/../x")).toBeNull();
    expect(storagePathFromUrl(null)).toBeNull();
  });
});
