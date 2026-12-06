import { NextRequest, NextResponse } from "next/server";
import { aiAdminOnly, requireBookAccess, type BookAccessOptions } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { uploadRecording } from "@/lib/narration/storage";
import {
  TAKES_PER_PROMPT,
  bakePageSfx,
  generateSoundEffect,
  parseCues,
  readNarrationSfx,
} from "@/lib/narration/sfx";

type RouteContext = {
  params: Promise<{ id: string; pageNumber: string }>;
};

const supabaseUrl = () => process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";

async function resolvePage(context: RouteContext, options: BookAccessOptions = {}) {
  const params = await context.params;
  const admin = await requireBookAccess(params.id, options);
  if (admin instanceof NextResponse) return admin;

  let bookId: bigint;
  const pageNumber = Number(params.pageNumber);
  try {
    bookId = BigInt(params.id);
    if (!Number.isInteger(pageNumber) || pageNumber < 1) throw new Error();
  } catch {
    return NextResponse.json({ error: "Invalid book or page number." }, { status: 400 });
  }

  const page = await prisma.pages.findFirst({
    where: { book_id: bookId, page_number: pageNumber },
    select: { id: true, narration_url: true, narration_timestamps: true, narration_sfx: true },
  });
  if (!page) return NextResponse.json({ error: "Page not found." }, { status: 404 });
  return { bookId, pageNumber, page, user: admin.user };
}

/** Words of the page narration + current cues. */
export async function GET(_request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context, { read: true });
  if (resolved instanceof NextResponse) return resolved;
  const { page } = resolved;
  return NextResponse.json({
    narrationUrl: page.narration_url,
    words: page.narration_timestamps ?? [],
    cues: readNarrationSfx(page.narration_sfx).cues,
  });
}

/** Generate takes for a prompt: { prompt, seconds } → { takes: [{ url }] }. */
export async function POST(request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context);
  if (resolved instanceof NextResponse) return resolved;
  const aiDenied = aiAdminOnly(resolved.user);
  if (aiDenied) return aiDenied;

  const body = await request.json().catch(() => ({}));
  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
  if (!prompt || prompt.length > 300) {
    return NextResponse.json({ error: "Describe the sound (up to 300 characters)." }, { status: 400 });
  }
  const seconds = Math.min(10, Math.max(0.5, Number(body?.seconds) || 1.5));

  try {
    const takes = await Promise.all(
      Array.from({ length: TAKES_PER_PROMPT }, async (_, i) => {
        const audio = await generateSoundEffect(prompt, seconds);
        const slug = prompt.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 40);
        const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const url = await uploadRecording({
          path: `books/${resolved.bookId}/sfx/${slug}_${stamp}_t${i + 1}.mp3`,
          audio,
          contentType: "audio/mpeg",
        });
        return { url };
      })
    );
    return NextResponse.json({ prompt, seconds, takes });
  } catch (error) {
    console.error("[sfx] generate failed:", error);
    return NextResponse.json({ error: "Could not generate the sound. Try again." }, { status: 502 });
  }
}

/** Save cues and re-bake the narration: { cues } → { narrationUrl, cues, skipped }. */
export async function PUT(request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context);
  if (resolved instanceof NextResponse) return resolved;

  const body = await request.json().catch(() => ({}));
  const cues = parseCues(body?.cues, supabaseUrl());
  if (typeof cues === "string") return NextResponse.json({ error: cues }, { status: 400 });
  if (!resolved.page.narration_url) {
    return NextResponse.json({ error: "Add narration to this page first." }, { status: 409 });
  }

  try {
    return NextResponse.json(await bakePageSfx(resolved.page.id, cues));
  } catch (error) {
    console.error("[sfx] bake failed:", error);
    return NextResponse.json({ error: "Could not mix the sound effects." }, { status: 500 });
  }
}
