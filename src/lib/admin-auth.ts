import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** Roles allowed into the /admin surface. Authors see only their own books. */
export const STUDIO_ROLES = ["admin", "author"] as const;

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface AdminAuthResult {
  user: AdminUser;
}

/**
 * Verify the current request comes from a signed-in user holding one of
 * `allowed` roles.
 *
 * Usage in a route handler:
 *   const authResult = await requireRole(["admin"]);
 *   if (authResult instanceof NextResponse) return authResult;
 *   const { user } = authResult;
 *
 * Uses Better Auth (NOT NextAuth). Reads session from cookies
 * via the Better Auth `api.getSession()` method.
 */
export async function requireRole(
  allowed: readonly string[]
): Promise<AdminAuthResult | NextResponse> {
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({
      headers: await headers(),
    });

    if (!session || !session.user) {
      return NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      );
    }

    // Better Auth's additionalFields (role) are present at runtime
    // but not reflected in the default session type.
    const user = session.user as typeof session.user & { role?: string };
    const role = user.role ?? "user";

    if (!allowed.includes(role)) {
      return NextResponse.json(
        { error: "You do not have access to this resource." },
        { status: 403 }
      );
    }

    return {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role,
      },
    };
  } catch (error) {
    console.error("[admin-auth] Session verification failed:", error);
    return NextResponse.json(
      { error: "Authentication failed." },
      { status: 401 }
    );
  }
}

/** Admin-only. Reports, soundscapes, invites, publishing. */
export function requireAdmin(): Promise<AdminAuthResult | NextResponse> {
  return requireRole(["admin"]);
}

/** Admin or author. The shared book-editing surface. */
export function requireStudio(): Promise<AdminAuthResult | NextResponse> {
  return requireRole(STUDIO_ROLES);
}

/**
 * AI tools (ElevenLabs voices and sound effects, Replicate OCR) bill per call,
 * and creator signup is open to the public, so only admins may run them.
 * Forced alignment of a creator's own recording is not gated: parents' reader
 * recordings already use it, and without it read-along highlighting breaks.
 */
export function aiAdminOnly(user: AdminUser): NextResponse | null {
  if (user.role === "admin") return null;
  return NextResponse.json(
    {
      error:
        "AI tools are only available to the Loratone team for now. Type your words and record or upload your own narration instead.",
      code: "AI_ADMIN_ONLY",
    },
    { status: 403 }
  );
}

/**
 * Pass `{ read: true }` from handlers that only read. Everything else is
 * treated as a write, so a handler that forgets the flag fails closed (an
 * author gets a 409 on a live book) instead of silently editing it.
 */
export interface BookAccessOptions {
  read?: boolean;
}

/**
 * Creators can't change a book while families are reading it: an admin has to
 * unpublish it first, which sends it back through review. Admins never reach
 * this check.
 */
function ownerGate(
  book: { owner_id: string | null; is_published: boolean | null } | null,
  userId: string,
  options: BookAccessOptions,
  notFound: string
): NextResponse | null {
  if (!book || book.owner_id !== userId) {
    return NextResponse.json({ error: notFound }, { status: 404 });
  }
  if (book.is_published && !options.read) {
    return NextResponse.json(
      {
        error:
          "This book is live in the library, so it's locked. Ask your Loratone editor to unpublish it if you need to make changes.",
        code: "BOOK_LIVE_LOCKED",
      },
      { status: 409 }
    );
  }
  return null;
}

export interface BookAccessResult extends AdminAuthResult {
  /** True when the caller owns the book but is not an admin. */
  isOwner: boolean;
}

/**
 * Gate a single book. Admins reach every book; an author reaches only books
 * they own. A book an author doesn't own answers 404, not 403, so the editor
 * can't be used to enumerate the rest of the library.
 *
 * Admins short-circuit before the id is parsed, so routes keep their own
 * validation errors for a malformed id instead of every one becoming a 404.
 *
 * Writes to a live book are refused for authors; see BookAccessOptions.
 */
export async function requireBookAccess(
  rawBookId: string,
  options: BookAccessOptions = {}
): Promise<BookAccessResult | NextResponse> {
  const authResult = await requireStudio();
  if (authResult instanceof NextResponse) return authResult;
  const { user } = authResult;

  if (user.role === "admin") {
    return { user, isOwner: false };
  }

  let bookId: bigint;
  try {
    bookId = BigInt(rawBookId);
  } catch {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }

  const book = await prisma.books.findUnique({
    where: { id: bookId },
    select: { owner_id: true, is_published: true },
  });

  const denied = ownerGate(book, user.id, options, "Book not found.");
  if (denied) return denied;

  return { user, isOwner: true };
}

/**
 * Ownership check for routes that learn the book id only after parsing their
 * body. Returns null when the caller may touch the book, or the response to
 * send back when they may not.
 */
export async function assertBookAccess(
  user: AdminUser,
  rawBookId: string | number | bigint | null | undefined,
  options: BookAccessOptions = {}
): Promise<NextResponse | null> {
  if (user.role === "admin") return null;

  if (rawBookId === null || rawBookId === undefined || rawBookId === "") {
    // Authors must always say which of their books they're acting on.
    return NextResponse.json({ error: "bookId is required." }, { status: 400 });
  }

  let bookId: bigint;
  try {
    bookId = BigInt(rawBookId);
  } catch {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }

  const book = await prisma.books.findUnique({
    where: { id: bookId },
    select: { owner_id: true, is_published: true },
  });

  return ownerGate(book, user.id, options, "Book not found.");
}

/** Same as assertBookAccess, but starting from a page id. */
export async function assertPageAccess(
  user: AdminUser,
  rawPageId: string | number | bigint | null | undefined,
  options: BookAccessOptions = {}
): Promise<NextResponse | null> {
  if (user.role === "admin") return null;

  if (rawPageId === null || rawPageId === undefined || rawPageId === "") {
    return NextResponse.json({ error: "pageId is required." }, { status: 400 });
  }

  let pageId: bigint;
  try {
    pageId = BigInt(rawPageId);
  } catch {
    return NextResponse.json({ error: "Page not found." }, { status: 404 });
  }

  const page = await prisma.pages.findUnique({
    where: { id: pageId },
    select: { books: { select: { owner_id: true, is_published: true } } },
  });

  return ownerGate(page?.books ?? null, user.id, options, "Page not found.");
}
