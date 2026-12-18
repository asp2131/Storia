import verifiedKeys from "./verified-public-keys.json";

const publicKeys = new Set<string>(verifiedKeys);
const storagePath = "/storage/v1/object/public/";

// Use the raw path for validation. URL parsing alone silently normalizes dot segments.
function publicKey(path: string): string | null {
  const parts = path.split("/");
  if (parts.length < 2) return null;
  try {
    const decoded = parts.map((part) => decodeURIComponent(part));
    for (const part of decoded) {
      if (!part || part === "." || part === ".." || /[/\\]|%[a-f\d]{2}/i.test(part)) return null;
      if (Array.from(part).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return null;
    }
    if (decoded[1].toLowerCase() === "user-narrations") return null;
    return decoded.join("/");
  } catch {
    return null;
  }
}

function httpsOrigin(value: string | undefined) {
  if (!value || !/^https:\/\/[a-z\d.-]+(?::\d+)?\/?$/i.test(value)) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * Presentation only. Supabase URLs remain canonical in storage and in the DB.
 * Read config per request so a new server configuration can disable the rollout.
 */
export function createMediaResolver() {
  const source = httpsOrigin(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
  const target = httpsOrigin(process.env.R2_PUBLIC_BASE_URL);
  const enabled = process.env.MEDIA_PROVIDER === "r2" && source && target &&
    source !== target && publicKeys.size > 0;
  const prefix = source + storagePath;

  function url(value: string): string;
  function url(value: null): null;
  function url(value: string | null): string | null;
  function url(value: string | null) {
    if (!enabled || !value?.startsWith(prefix)) return value;
    const relative = value.slice(prefix.length);
    const key = publicKey(relative.split(/[?#]/, 1)[0]);
    if (!key || !publicKeys.has(key)) return value;

    // Never forward credentials or an unknown query format to another origin.
    const parsed = new URL(value);
    for (const param of parsed.searchParams.keys()) {
      if (!["v", "version", "download", "t"].includes(param)) return value;
    }
    // Canonical encoding: the edge worker matches encodeURIComponent paths
    // exactly, but DB URLs may carry raw "&", "," or other legal characters.
    const path = relative.split(/[?#]/, 1)[0];
    return target + "/" + key.split("/").map(encodeURIComponent).join("/") + relative.slice(path.length);
  }

  // Older reader clients consume either an audio URL or a pair of URLs per word.
  function inlinePronunciations(value: unknown) {
    if (!enabled || !value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([word, entry]) => {
      if (typeof entry === "string") return [word, url(entry)];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [word, entry];
      const copy = { ...entry };
      for (const field of ["fullWord", "breakdown"]) {
        if (typeof copy[field] === "string") copy[field] = url(copy[field]);
      }
      return [word, copy];
    }));
  }

  return { url, inlinePronunciations };
}
