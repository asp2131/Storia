import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockPrisma, user } = vi.hoisted(() => ({
  mockPrisma: {
    pages: { findFirst: vi.fn() },
    page_notes: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  },
  user: { id: "author_1", name: "Ada", email: "ada@example.com", role: "author" },
}));

vi.mock("@/lib/admin-auth", () => ({
  requireBookAccess: vi.fn(async () => ({ user, isOwner: true })),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { DELETE, POST } from "./route";

const context = { params: Promise.resolve({ id: "42", pageNumber: "3" }) };
const url = "http://localhost/api/admin/books/42/pages/3/notes";

beforeEach(() => {
  vi.clearAllMocks();
  user.role = "author";
  mockPrisma.pages.findFirst.mockResolvedValue({ id: 7n });
});

describe("page notes route", () => {
  it("rejects empty notes and stamps the author on new ones", async () => {
    const empty = await POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ body: "  " }) }), context);
    expect(empty.status).toBe(400);

    mockPrisma.page_notes.create.mockImplementation(async ({ data }) => ({ id: 1n, created_at: new Date(0), ...data }));
    const res = await POST(new NextRequest(url, { method: "POST", body: JSON.stringify({ body: " Make the hat bigger " }) }), context);
    expect(res.status).toBe(201);
    expect(mockPrisma.page_notes.create).toHaveBeenCalledWith({
      data: { page_id: 7n, author_id: "author_1", author_name: "Ada", body: "Make the hat bigger" },
    });
  });

  it("lets authors delete only their own notes, admins any", async () => {
    mockPrisma.page_notes.deleteMany.mockResolvedValue({ count: 0 });
    const res = await DELETE(new NextRequest(`${url}?noteId=5`, { method: "DELETE" }), context);
    expect(res.status).toBe(404);
    expect(mockPrisma.page_notes.deleteMany).toHaveBeenLastCalledWith({
      where: { id: 5n, page_id: 7n, author_id: "author_1" },
    });

    user.role = "admin";
    mockPrisma.page_notes.deleteMany.mockResolvedValue({ count: 1 });
    expect((await DELETE(new NextRequest(`${url}?noteId=5`, { method: "DELETE" }), context)).status).toBe(200);
    expect(mockPrisma.page_notes.deleteMany).toHaveBeenLastCalledWith({ where: { id: 5n, page_id: 7n } });
  });
});
