/**
 * Server side of word-anchored SFX: ElevenLabs generation + ffmpeg bake into
 * the page narration. Cue model and validation: ./sfxCues.ts.
 * Readers are untouched: they keep playing one narration file.
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Prisma } from "@prisma/client";
import { getFfmpegPath } from "@/lib/audio-stitcher";
import { getElevenLabsApiKey, type WordTimestamp } from "@/lib/elevenlabs";
import { prisma } from "@/lib/prisma";
import { uploadRecording } from "@/lib/narration/storage";
import {
  dryNarrationUrl,
  readNarrationSfx,
  resolveCueTimes,
  buildMixFilter,
  type SfxCue,
} from "@/lib/narration/sfxCues";

export * from "@/lib/narration/sfxCues";

const execFileAsync = promisify(execFile);

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function mix(dry: Buffer, sfx: Buffer[], legs: Array<{ atMs: number; gain: number }>): Promise<Buffer> {
  const dir = join("/tmp", `sfx-${randomUUID()}`);
  await mkdir(dir, { recursive: true });
  try {
    const inputs = [dry, ...sfx].map((_, i) => join(dir, `in_${i}.mp3`));
    await Promise.all(inputs.map((p, i) => writeFile(p, i === 0 ? dry : sfx[i - 1])));
    const out = join(dir, "out.mp3");
    await execFileAsync(
      getFfmpegPath(),
      ["-y", ...inputs.flatMap((p) => ["-i", p]), "-filter_complex", buildMixFilter(legs),
        "-map", "[out]", "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2", out],
      { timeout: 30_000, maxBuffer: 50 * 1024 * 1024 }
    );
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Re-bakes the page narration from its dry source and cues. Updates
 * pages.narration_url and the single-page narration assignment (web reader).
 * With no cues it restores the dry narration. Returns the URL now live.
 * ponytail: superseded mixes/takes are reclaimed by storage-gc, no eager deletes.
 */
export async function bakePageSfx(
  pageId: bigint,
  nextCues?: SfxCue[]
): Promise<{ narrationUrl: string | null; cues: SfxCue[]; skipped: SfxCue[] }> {
  const page = await prisma.pages.findUniqueOrThrow({
    where: { id: pageId },
    select: { book_id: true, page_number: true, narration_url: true, narration_timestamps: true, narration_sfx: true },
  });
  const stored = readNarrationSfx(page.narration_sfx);
  const cues = nextCues ?? stored.cues;
  const dryUrl = dryNarrationUrl(page.narration_url, stored);

  // Nothing to bake and nothing baked before: leave the page alone.
  if (!nextCues && cues.length === 0) return { narrationUrl: page.narration_url, cues, skipped: [] };

  const words = (page.narration_timestamps ?? []) as unknown as WordTimestamp[];
  const times = resolveCueTimes(cues, words);
  const live = cues.flatMap((cue, i) => (times[i] == null ? [] : [{ cue, atMs: times[i] as number }]));
  const skipped = cues.filter((_, i) => times[i] == null);

  let narrationUrl = dryUrl;
  if (dryUrl && live.length > 0) {
    const [dry, ...sfx] = await Promise.all([dryUrl, ...live.map((l) => l.cue.url)].map(fetchBuffer));
    const wet = await mix(dry, sfx, live.map((l) => ({ atMs: l.atMs, gain: l.cue.gain })));
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    narrationUrl = await uploadRecording({
      path: `books/${page.book_id}/narration/page_${page.page_number}_sfx_${stamp}.mp3`,
      audio: wet,
      contentType: "audio/mpeg",
    });
  }

  const now = new Date();
  await prisma.$transaction([
    prisma.pages.update({
      where: { id: pageId },
      data: {
        narration_url: narrationUrl,
        narration_sfx: { dryUrl, wetUrl: narrationUrl === dryUrl ? null : narrationUrl, cues } as unknown as Prisma.InputJsonValue,
        updated_at: now,
      },
    }),
    prisma.page_audio_assignments.updateMany({
      where: { page_id: pageId, audio_type: "narration", scope: "single" },
      data: { audio_url: narrationUrl ?? "", updated_at: now },
    }),
  ]);

  return { narrationUrl, cues, skipped };
}

/** ElevenLabs text-to-SFX. Returns MP3 bytes. */
export async function generateSoundEffect(prompt: string, seconds: number): Promise<Buffer> {
  const res = await fetch("https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128", {
    method: "POST",
    headers: { "xi-api-key": getElevenLabsApiKey(), "content-type": "application/json" },
    body: JSON.stringify({ text: prompt, duration_seconds: seconds, prompt_influence: 0.5 }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`ElevenLabs sound-generation failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  return Buffer.from(await res.arrayBuffer());
}
