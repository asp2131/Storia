import { putMedia, removeMedia } from "@/lib/media/store";

/**
 * Upload a composited image (R2 or Supabase, see src/lib/media/store.ts).
 * Returns the public URL and bucket-relative storage path.
 */
export async function uploadCompositedImage(
  bookId: string | bigint,
  pageNumber: number,
  buffer: Buffer,
  contentType: string
): Promise<{ url: string; path: string }> {
  const path = `books/${bookId}/composited/${pageNumber}_${Date.now()}.png`;
  const url = await putMedia(path, buffer, contentType, { upsert: true });
  return { url, path };
}

/** Delete a previously composited image. Never throws (it may already be gone). */
export async function deleteCompositedImage(path: string): Promise<void> {
  await removeMedia([path]);
}
