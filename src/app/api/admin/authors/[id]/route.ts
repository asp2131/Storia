import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";

type Params = { params: Promise<{ id: string }> };

/**
 * Revoke creator access. Their live books come down and anything waiting in
 * the review queue leaves it: once the creator can't edit, nobody is
 * answerable for those books, and they can't fix them either.
 */
export async function DELETE(_request: NextRequest, { params }: Params) {
  const authResult = await requireAdmin();
  if (authResult instanceof NextResponse) return authResult;

  try {
    const { id } = await params;
    const unpublished = await prisma.$transaction(async (tx) => {
      const demoted = await tx.user.updateMany({
        where: { id, role: "author" },
        // Not "user": self-serve signup (/api/creators/join) would let them
        // straight back in. A fresh invite is the only way back.
        data: { role: "revoked" },
      });
      if (demoted.count === 0) return null;

      const now = new Date();
      const books = await tx.books.updateMany({
        where: {
          owner_id: id,
          OR: [{ is_published: true }, { review_status: "submitted" }],
        },
        data: {
          is_published: false,
          review_status: "rejected",
          review_note: "Unpublished when creator access was removed.",
          reviewed_at: now,
          updated_at: now,
        },
      });
      return books.count;
    });

    if (unpublished === null) {
      return NextResponse.json({ error: "Creator not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, unpublished });
  } catch (error) {
    console.error("[authors] Failed to revoke:", error);
    return NextResponse.json(
      { error: "Failed to revoke creator access." },
      { status: 500 }
    );
  }
}
