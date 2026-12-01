import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { tx, mockRequireAdmin } = vi.hoisted(() => ({
  tx: { user: { updateMany: vi.fn() }, books: { updateMany: vi.fn() } },
  mockRequireAdmin: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({ requireAdmin: mockRequireAdmin }));
vi.mock("@/lib/prisma", () => ({
  prisma: { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) },
}));

import { DELETE } from "@/app/api/admin/authors/[id]/route";

const revoke = () =>
  DELETE(new NextRequest("http://localhost/api/admin/authors/u1", { method: "DELETE" }), {
    params: Promise.resolve({ id: "u1" }),
  });

describe("DELETE /api/admin/authors/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireAdmin.mockResolvedValue({ user: { id: "a1", role: "admin" } });
  });

  it("demotes the creator and takes down their live and queued books", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 1 });
    tx.books.updateMany.mockResolvedValue({ count: 2 });

    const response = await revoke();

    expect(await response.json()).toEqual({ ok: true, unpublished: 2 });
    const { where, data } = tx.books.updateMany.mock.calls[0][0];
    expect(where).toEqual({
      owner_id: "u1",
      OR: [{ is_published: true }, { review_status: "submitted" }],
    });
    expect(data).toMatchObject({ is_published: false, review_status: "rejected" });
  });

  it("touches no books when the user isn't a creator", async () => {
    tx.user.updateMany.mockResolvedValue({ count: 0 });

    expect((await revoke()).status).toBe(404);
    expect(tx.books.updateMany).not.toHaveBeenCalled();
  });
});
