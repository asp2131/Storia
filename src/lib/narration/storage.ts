import { putMedia, removeMedia } from "@/lib/media/store";

/**
 * Storage helpers for parent-recorded narration.
 *
 * Objects live under `user-narrations/{userId}/{bookId}/{trackId}/…` so a
 * per-account purge is a single prefix delete. `scripts/storage-gc.mjs` must
 * treat `user_narration_page.audio_path` as a reference — see the referenced
 * columns list there.
 */

/** Upload limits — a page of a picture book, not an audiobook. */
export const MAX_RECORDING_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_RECORDING_SECONDS = 5 * 60;

const EXTENSION_BY_CONTENT_TYPE: Record<string, string> = {
  "audio/mp4": "m4a",
  "audio/m4a": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
};

export function isSupportedAudioType(contentType: string): boolean {
  return Boolean(EXTENSION_BY_CONTENT_TYPE[contentType.split(";")[0].trim().toLowerCase()]);
}

export function extensionForContentType(contentType: string): string {
  return EXTENSION_BY_CONTENT_TYPE[contentType.split(";")[0].trim().toLowerCase()] || "m4a";
}

export function buildRecordingPath(args: {
  userId: string;
  bookId: string;
  trackId: string;
  pageNumber: number;
  contentType: string;
}): string {
  const ext = extensionForContentType(args.contentType);
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return `user-narrations/${args.userId}/${args.bookId}/${args.trackId}/page_${args.pageNumber}_${stamp}.${ext}`;
}

export async function uploadRecording(args: {
  path: string;
  audio: Buffer;
  contentType: string;
}): Promise<string> {
  // user-narrations/ stays on Supabase; book media follows STORAGE_PROVIDER.
  return putMedia(args.path, args.audio, args.contentType);
}

/**
 * Remove objects via the Storage API. Deleting rows from `storage.objects` in
 * SQL does NOT free the underlying file — always go through this.
 */
export async function removeRecordings(paths: string[]): Promise<void> {
  const cleaned = paths.filter((p) => p && p.length > 0);
  if (cleaned.length === 0) return;

  await removeMedia(cleaned);
}
