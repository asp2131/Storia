import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const { mockGetSession, mockPrisma } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockPrisma: {
    books: { findUnique: vi.fn() },
    pages: { findUnique: vi.fn() },
  },
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { getSession: mockGetSession } }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { aiAdminOnly, assertBookAccess, assertPageAccess, requireBookAccess } from "@/lib/admin-auth";

const creator = { id: "u1", name: "C", email: "c@x.com", role: "author" };
const admin = { id: "a1", name: "A", email: "a@x.com", role: "admin" };
const signIn = (user: typeof creator) => mockGetSession.mockResolvedValue({ user });

const status = (result: unknown) =>
  result instanceof NextResponse ? result.status : "allowed";

describe("live-book lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.books.findUnique.mockResolvedValue({ owner_id: "u1", is_published: true });
    mockPrisma.pages.findUnique.mockResolvedValue({
      books: { owner_id: "u1", is_published: true },
    });
  });

  it("refuses a creator's writes to their live book, by default", async () => {
    signIn(creator);
    const denied = await requireBookAccess("5");
    expect(status(denied)).toBe(409);
    expect(await (denied as NextResponse).json()).toMatchObject({ code: "BOOK_LIVE_LOCKED" });
    expect(status(await assertBookAccess(creator, "5"))).toBe(409);
    expect(status(await assertPageAccess(creator, "9"))).toBe(409);
  });

  it("still lets the creator read their live book", async () => {
    signIn(creator);
    expect(await requireBookAccess("5", { read: true })).toMatchObject({ isOwner: true });
    expect(await assertBookAccess(creator, "5", { read: true })).toBeNull();
  });

  it("lets a creator write while the book is not live", async () => {
    signIn(creator);
    mockPrisma.books.findUnique.mockResolvedValue({ owner_id: "u1", is_published: false });
    expect(await requireBookAccess("5")).toMatchObject({ isOwner: true });
  });

  it("never locks admins, and hides other people's books as 404", async () => {
    signIn(admin);
    expect(await requireBookAccess("5")).toMatchObject({ isOwner: false });
    expect(await assertPageAccess(admin, "9")).toBeNull();

    signIn(creator);
    mockPrisma.books.findUnique.mockResolvedValue({ owner_id: "someone-else", is_published: true });
    expect(status(await requireBookAccess("5", { read: true }))).toBe(404);
  });
});

describe("AI tools are admin-only", () => {
  it("lets admins through and refuses creators with AI_ADMIN_ONLY", async () => {
    expect(aiAdminOnly(admin)).toBeNull();
    const denied = aiAdminOnly(creator);
    expect(status(denied)).toBe(403);
    expect(await (denied as NextResponse).json()).toMatchObject({ code: "AI_ADMIN_ONLY" });
  });
});
