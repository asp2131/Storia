import { NextRequest, NextResponse } from "next/server";
import { requireBookAccess } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";

// Studio-only collaboration notes on a page. Nothing here reaches readers.

type RouteContext = {
  params: Promise<{ id: string; pageNumber: string }>;
};

const MAX_BODY = 2000;

async function resolvePage(context: RouteContext) {
  const params = await context.params;
  // Notes are editor <-> creator talk, never shown to readers, so they stay
  // open on a live book (that's how a creator asks for a change).
  const access = await requireBookAccess(params.id, { read: true });
  if (access instanceof NextResponse) return access;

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
    select: { id: true },
  });
  if (!page) return NextResponse.json({ error: "Page not found." }, { status: 404 });
  return { user: access.user, pageId: page.id };
}

const toJson = (n: { id: bigint; author_id: string; author_name: string; body: string; created_at: Date }) => ({
  id: n.id.toString(),
  authorId: n.author_id,
  authorName: n.author_name,
  body: n.body,
  createdAt: n.created_at.toISOString(),
});

export async function GET(_request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context);
  if (resolved instanceof NextResponse) return resolved;
  const notes = await prisma.page_notes.findMany({
    where: { page_id: resolved.pageId },
    orderBy: { id: "asc" },
  });
  return NextResponse.json({ notes: notes.map(toJson) });
}

/** { body } → { note } */
export async function POST(request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context);
  if (resolved instanceof NextResponse) return resolved;

  const payload = await request.json().catch(() => ({}));
  const body = typeof payload?.body === "string" ? payload.body.trim() : "";
  if (!body || body.length > MAX_BODY) {
    return NextResponse.json({ error: `Write a note (up to ${MAX_BODY} characters).` }, { status: 400 });
  }

  const note = await prisma.page_notes.create({
    data: {
      page_id: resolved.pageId,
      author_id: resolved.user.id,
      author_name: resolved.user.name || resolved.user.email,
      body,
    },
  });
  return NextResponse.json({ note: toJson(note) }, { status: 201 });
}

/** ?noteId= — your own note, or any note if you're an admin. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  const resolved = await resolvePage(context);
  if (resolved instanceof NextResponse) return resolved;

  let noteId: bigint;
  try {
    noteId = BigInt(request.nextUrl.searchParams.get("noteId") ?? "");
  } catch {
    return NextResponse.json({ error: "Invalid note id." }, { status: 400 });
  }

  const { count } = await prisma.page_notes.deleteMany({
    where: {
      id: noteId,
      page_id: resolved.pageId,
      ...(resolved.user.role === "admin" ? {} : { author_id: resolved.user.id }),
    },
  });
  if (!count) return NextResponse.json({ error: "Note not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
