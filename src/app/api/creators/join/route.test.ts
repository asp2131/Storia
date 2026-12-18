import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetSession, mockPrisma } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
  mockPrisma: {
    user: { findUnique: vi.fn(), updateMany: vi.fn() },
  },
}));

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  getAuth: () => ({ api: { getSession: mockGetSession } }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mockPrisma }));

import { POST } from "./route";

const withRole = (role: string | null) => {
  mockGetSession.mockResolvedValue({ user: { id: "u1", email: "c@x.com" } });
  mockPrisma.user.findUnique.mockResolvedValue(role === null ? null : { role });
};

describe("POST /api/creators/join", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requires a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);
  });

  it("turns a reader account into a creator", async () => {
    withRole("user");
    const res = await POST();
    expect(res.status).toBe(200);
    expect(mockPrisma.user.updateMany).toHaveBeenCalledWith({
      where: { id: "u1", role: "user" },
      data: { role: "author" },
    });
  });

  it("leaves admins and existing creators alone", async () => {
    for (const role of ["admin", "author"]) {
      withRole(role);
      expect(await (await POST()).json()).toMatchObject({ ok: true, role });
    }
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a revoked creator", async () => {
    withRole("revoked");
    const res = await POST();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "CREATOR_REVOKED" });
    expect(mockPrisma.user.updateMany).not.toHaveBeenCalled();
  });
});
