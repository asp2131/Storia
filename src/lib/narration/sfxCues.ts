/**
 * Pure SFX cue logic, safe for client bundles. Server bake lives in ./sfx.ts.
 *
 * pages.narration_sfx = { dryUrl, wetUrl, cues[] }
 *   dryUrl  narration without SFX (TTS stitch or recording) — the mix source
 *   wetUrl  last baked mix; equals pages.narration_url while it is current
 *
 * Cues point at a word in pages.narration_timestamps, not a time, so a
 * re-generated or re-recorded narration re-bakes with the SFX on the same words.
 */

import type { WordTimestamp } from "@/lib/elevenlabs";

export type SfxCue = {
  wordIndex: number; // index into pages.narration_timestamps
  word: string; // the word it was placed on, used to re-find it after re-narration
  url: string;
  prompt?: string;
  gain: number; // 0..1
  offsetMs: number; // relative to the word start; negative = lead in
};

export type NarrationSfx = { dryUrl: string | null; wetUrl: string | null; cues: SfxCue[] };

export const DEFAULT_GAIN = 0.5;
export const DEFAULT_OFFSET_MS = -120;
export const TAKES_PER_PROMPT = 2;

const normalizeWord = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Start time (ms) per cue; null when the word is no longer in the narration. */
export function resolveCueTimes(cues: SfxCue[], words: WordTimestamp[]): Array<number | null> {
  return cues.map((cue) => {
    const target = normalizeWord(cue.word);
    let best = -1;
    for (let i = 0; i < words.length; i++) {
      if (normalizeWord(words[i].word) !== target) continue;
      if (best === -1 || Math.abs(i - cue.wordIndex) < Math.abs(best - cue.wordIndex)) best = i;
    }
    return best === -1 ? null : Math.max(0, Math.round(words[best].start * 1000 + cue.offsetMs));
  });
}

/** ffmpeg filter graph: narration is input 0, SFX are inputs 1..n. */
export function buildMixFilter(legs: Array<{ atMs: number; gain: number }>): string {
  const parts = legs.map(
    (leg, i) => `[${i + 1}:a]adelay=${Math.max(0, Math.round(leg.atMs))}:all=1,volume=${leg.gain}[s${i + 1}]`
  );
  const inputs = ["[0:a]", ...legs.map((_, i) => `[s${i + 1}]`)].join("");
  // normalize=0 keeps the voice at full level; the limiter catches overlaps.
  parts.push(`${inputs}amix=inputs=${legs.length + 1}:duration=longest:normalize=0,alimiter=limit=0.95[out]`);
  return parts.join(";");
}

export const MAX_CUES_PER_PAGE = 20;

/** The bake fetches cue URLs server-side, so only our own public storage is allowed. */
export function isOwnStorageUrl(url: unknown, supabaseUrl: string): url is string {
  if (typeof url !== "string") return false;
  const r2 = (process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  if (r2 && url.startsWith(`${r2}/`)) return true;
  if (!supabaseUrl) return false;
  return url.startsWith(`${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/`);
}

/** Validates client-sent cues (trust boundary). Returns an error string on bad input. */
export function parseCues(input: unknown, supabaseUrl: string): SfxCue[] | string {
  if (!Array.isArray(input)) return "cues must be an array.";
  if (input.length > MAX_CUES_PER_PAGE) return `At most ${MAX_CUES_PER_PAGE} sound effects per page.`;
  const clamp = (n: unknown, lo: number, hi: number, fallback: number) =>
    typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  const cues: SfxCue[] = [];
  for (const raw of input as Array<Record<string, unknown>>) {
    if (!raw || typeof raw !== "object") return "Invalid cue.";
    if (!Number.isInteger(raw.wordIndex) || (raw.wordIndex as number) < 0) return "Invalid cue word.";
    if (typeof raw.word !== "string" || !raw.word.trim() || raw.word.length > 64) return "Invalid cue word.";
    if (!isOwnStorageUrl(raw.url, supabaseUrl)) return "Sound effect must be a Loratone storage file.";
    cues.push({
      wordIndex: raw.wordIndex as number,
      word: raw.word,
      url: raw.url,
      prompt: typeof raw.prompt === "string" ? raw.prompt.slice(0, 300) : undefined,
      gain: clamp(raw.gain, 0, 1.5, DEFAULT_GAIN),
      offsetMs: Math.round(clamp(raw.offsetMs, -2000, 2000, DEFAULT_OFFSET_MS)),
    });
  }
  return cues;
}

export function readNarrationSfx(value: unknown): NarrationSfx {
  const v = (value ?? {}) as Partial<NarrationSfx>;
  return { dryUrl: v.dryUrl ?? null, wetUrl: v.wetUrl ?? null, cues: Array.isArray(v.cues) ? v.cues : [] };
}

/** The narration without SFX: narration_url, unless that is our own last mix. */
export function dryNarrationUrl(narrationUrl: string | null, sfx: NarrationSfx): string | null {
  if (narrationUrl && sfx.wetUrl && narrationUrl === sfx.wetUrl) return sfx.dryUrl;
  return narrationUrl;
}
