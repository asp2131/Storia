// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { generateMetadata } from "@/app/books/[id]/layout";
import { GET as reader } from "@/app/api/books/[id]/reader/route";
import { GET as catalog } from "@/app/api/books/route";
import { GET as pronunciations } from "@/app/api/books/[id]/pronunciations/route";
import { GET as continueReading } from "@/app/api/continue-reading/route";

const { prisma, verified } = vi.hoisted(() => ({
  prisma: {
    books: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    pages: { findMany: vi.fn() },
    book_question: { groupBy: vi.fn() },
    child_book_progress: { findFirst: vi.fn() },
    book_pronunciations: { findMany: vi.fn() },
    page_audio_assignments: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
  verified: ["cover.png", "page.png", "composite.png", "voice.mp3", "music.mp3",
    "overlay.mp3", "word.mp3", "break.mp3"].map((key) => "storia-storage/books/1/" + key),
}));
vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/child-auth", () => ({ validateChildAccess: async () => ({}) }));
vi.mock("./verified-public-keys.json", () => ({ default: verified }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("switches public reads to verified R2 objects and rolls back without persisting a URL", async () => {
  const fetchSpy = vi.fn(() => { throw new Error("unexpected network request"); });
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("SUPABASE_URL", "https://source.invalid");
  vi.stubEnv("R2_PUBLIC_BASE_URL", "https://media.invalid");
  const from = "https://source.invalid/storage/v1/object/public/";
  const to = "https://media.invalid/";
  const [cover, page, composite, voice, music, overlay, word, breakdown] = verified.map((k) => from + k);
  const fresh = from + "storia-storage/books/1/fresh.png";
  const entries = { a: word, b: { fullWord: word, breakdown, source: "tts" }, c: null };
  const pages = [{ id: 2n, page_number: 1, text_content: word, image_url: page,
    composited_image_url: composite, narration_url: voice, word_pronunciations: entries },
    { id: 3n, page_number: 2, image_url: fresh, narration_url: null }];
  const book = { id: 1n, title: "Synthetic", cover_url: cover, scenes: [], pages };
  prisma.books.findUnique.mockResolvedValue(book);
  prisma.books.findMany.mockResolvedValue([book]);
  prisma.books.count.mockResolvedValue(1);
  prisma.pages.findMany.mockResolvedValue(pages);
  prisma.book_question.groupBy.mockResolvedValue([]);
  prisma.$queryRaw.mockResolvedValue([{ id: 4n, page_id: 2n, audio_url: overlay }]);
  prisma.page_audio_assignments.findMany.mockResolvedValue([
    { id: 5n, scope: "single", pages: { page_number: 1 }, audio_url: music },
  ]);
  prisma.book_pronunciations.findMany.mockResolvedValue([{ id: 6n, normalized_word: "b",
    full_word_url: word, breakdown_url: breakdown, updated_at: new Date(0) }]);
  prisma.child_book_progress.findFirst.mockResolvedValue({
    childProfileId: "demo", bookId: 1n, currentPage: 2, totalPages: 3, lastReadAt: new Date(0),
  });

  async function load(provider: string | undefined) {
    vi.stubEnv("MEDIA_PROVIDER", provider);
    const params = { params: Promise.resolve({ id: "1" }) };
    const request = new NextRequest("http://localhost/api/books");
    const responses = await Promise.all([
      catalog(request), reader(request, params), pronunciations(request, params),
      continueReading(new NextRequest("http://localhost/api/continue-reading?childProfileId=demo")),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    return Promise.all(responses.map((response) => response.json()));
  }

  const before = await load(undefined);
  expect(before[1].pages[0].imageUrl).toBe(page);
  const [list, story, manifest, progress] = await load("r2");
  const urls = verified.map((k) => to + k);
  const bookProps = { params: Promise.resolve({ id: "1" }), children: null };
  expect((await generateMetadata(bookProps)).openGraph?.images).toEqual([
    { url: urls[0], alt: "Synthetic" },
  ]);
  expect(list.books[0].coverUrl).toBe(urls[0]);
  expect(progress.continueReading.book.coverUrl).toBe(urls[0]);
  expect(story.book.coverUrl).toBe(urls[0]);
  expect(story.book.pronunciationManifestUrl).toBe("/api/books/1/pronunciations");
  expect(story.pages[0]).toMatchObject({
    textContent: word, imageUrl: urls[1], compositedImageUrl: urls[2], narrationUrl: urls[3],
    assignments: [{ audioUrl: urls[4] }], overlayNarrations: [{ audioUrl: urls[5] }],
    wordPronunciations: { a: urls[6], b: { fullWord: urls[6], breakdown: urls[7], source: "tts" }, c: null },
  });
  expect(story.pages[1]).toMatchObject({ imageUrl: fresh, narrationUrl: null });
  expect(manifest.entries.b.audio).toEqual({ fullWord: { url: urls[6] }, breakdown: { url: urls[7] } });
  expect(await load("supabase")).toEqual(before);
  expect((await generateMetadata(bookProps)).twitter?.images).toEqual([cover]);
  expect(entries.b.fullWord).toBe(word);
  expect(fetchSpy).not.toHaveBeenCalled();
});
