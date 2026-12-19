import { createHash, createHmac } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Where new media uploads go. STORAGE_PROVIDER=r2 (with R2 credentials) writes
 * to the private R2 bucket behind media.loratone.com; anything else keeps the
 * public Supabase bucket. Existing URLs keep working either way: deletes try
 * both stores, and URLs of either kind map back to the same storage path.
 *
 * R2 keys mirror the migration layout: `storia-storage/<path>`. Objects written
 * here carry `served=1` metadata, the edge worker's signal to serve them by URL
 * (same exposure as the public Supabase bucket). Parent recordings
 * (`user-narrations/`) always stay on Supabase.
 */

const BUCKET =
  process.env.SUPABASE_STORAGE_BUCKET || process.env.NEXT_PUBLIC_SUPABASE_STORAGE_BUCKET || "storia-storage";

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();
// RFC 3986: encodeURIComponent leaves !'()* alone, SigV4 does not.
const encodeSegment = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const encodePath = (key: string) => key.split("/").map(encodeSegment).join("/");

/** AWS Signature V4 for a single S3 request. Exported for its test vector. */
export function signS3(args: {
  method: string;
  url: URL;
  headers: Record<string, string>;
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  amzDate: string; // YYYYMMDDTHHMMSSZ
}): string {
  const date = args.amzDate.slice(0, 8);
  const headers = Object.entries({ ...args.headers, host: args.url.host })
    .map(([k, v]) => [k.toLowerCase(), String(v).trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signedHeaders = headers.map(([k]) => k).join(";");
  const query = [...args.url.searchParams]
    .map(([k, v]) => `${encodeSegment(k)}=${encodeSegment(v)}`)
    .sort()
    .join("&");
  const canonical = [
    args.method,
    args.url.pathname,
    query,
    headers.map(([k, v]) => `${k}:${v}\n`).join(""),
    signedHeaders,
    args.payloadHash,
  ].join("\n");
  const scope = `${date}/${args.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", args.amzDate, scope, sha256(canonical)].join("\n");
  const key = ["s3", "aws4_request"].reduce<Buffer>(
    (k, part) => hmac(k, part),
    hmac(hmac("AWS4" + args.secretAccessKey, date), args.region),
  );
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${args.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

/** R2 credentials are needed to write; deletes still try R2 whenever they exist. */
function r2Credentials() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) return null;
  return {
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${process.env.R2_BUCKET || "loratone-media"}/`,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  };
}

/** Write target for new uploads, or null to keep Supabase. */
function r2Config() {
  const base = process.env.R2_PUBLIC_BASE_URL;
  const creds = r2Credentials();
  if (process.env.STORAGE_PROVIDER !== "r2" || !base || !creds) return null;
  return { ...creds, publicBase: base.replace(/\/$/, "") };
}

async function r2Fetch(
  cfg: { endpoint: string; accessKeyId: string; secretAccessKey: string },
  method: "PUT" | "DELETE",
  key: string,
  body?: Uint8Array,
  extra: Record<string, string> = {},
) {
  const url = new URL(cfg.endpoint + encodePath(key));
  const payloadHash = sha256(body ?? "");
  const headers: Record<string, string> = {
    ...extra,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""),
  };
  headers.authorization = signS3({
    method, url, headers, payloadHash, region: "auto", amzDate: headers["x-amz-date"],
    accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey,
  });
  // Buffer/Uint8Array are valid fetch bodies; TS only balks at the ArrayBufferLike generic.
  return fetch(url, { method, headers, body: body as BodyInit | undefined, signal: AbortSignal.timeout(60_000) });
}

function supabase() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase storage is not configured.");
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Store a file under `path` (bucket-relative, e.g. `books/1/pages/x.png`) and return its public URL. */
export async function putMedia(
  path: string,
  body: Uint8Array,
  contentType: string,
  opts: { upsert?: boolean; supabase?: SupabaseClient } = {},
): Promise<string> {
  const cfg = path.startsWith("user-narrations/") ? null : r2Config();
  if (cfg) {
    const key = `${BUCKET}/${path}`;
    const res = await r2Fetch(cfg, "PUT", key, body, {
      "content-type": contentType,
      "x-amz-meta-served": "1",
      "x-amz-meta-sha256": sha256(body),
      ...(opts.upsert ? {} : { "if-none-match": "*" }),
    });
    if (!res.ok) throw new Error(`R2 upload failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
    // Public URL uses encodeURIComponent, the form the resolver and edge worker match.
    return `${cfg.publicBase}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }
  const client = opts.supabase ?? supabase();
  const { error } = await client.storage.from(BUCKET).upload(path, body, { contentType, upsert: !!opts.upsert });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
  return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

/** Best effort: removes each path from Supabase and, when configured, R2. Never throws. */
export async function removeMedia(paths: string[]): Promise<void> {
  const cleaned = paths.filter(Boolean);
  if (cleaned.length === 0) return;
  try {
    const { error } = await supabase().storage.from(BUCKET).remove(cleaned);
    if (error) console.warn(`[media] Supabase remove failed: ${error.message}`);
  } catch (error) {
    console.warn("[media] Supabase remove failed:", error);
  }
  const cfg = r2Credentials();
  if (!cfg) return;
  await Promise.all(cleaned.map(async (path) => {
    try {
      const res = await r2Fetch(cfg, "DELETE", `${BUCKET}/${path}`);
      if (!res.ok && res.status !== 404) console.warn(`[media] R2 remove ${path}: ${res.status}`);
    } catch (error) {
      console.warn(`[media] R2 remove ${path} failed:`, error);
    }
  }));
}

function mediaPrefixes(): string[] {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const r2 = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  return [
    supabaseUrl && `${supabaseUrl}/storage/v1/object/public/${BUCKET}/`,
    r2 && `${r2}/${BUCKET}/`,
  ].filter(Boolean);
}

/** Bucket-relative path for a Supabase or R2 public URL of our media bucket, else null. */
export function storagePathFromUrl(url: unknown): string | null {
  if (typeof url !== "string") return null;
  const prefix = mediaPrefixes().find((p) => url.startsWith(p));
  if (!prefix) return null;
  const raw = url.slice(prefix.length).split(/[?#]/, 1)[0];
  try {
    const path = raw.split("/").map(decodeURIComponent).join("/");
    return path.split("/").some((p) => !p || p === "." || p === "..") ? null : path;
  } catch {
    return null;
  }
}
