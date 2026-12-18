import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { getAuth } from "@/lib/auth";

/**
 * Self-serve creator signup: turns the signed-in reader account into a creator
 * (role "author"). Publishing still goes through review, and AI tools stay
 * admin-only (aiAdminOnly), so an open door costs storage, not API spend.
 *
 * ponytail: no per-creator upload quota yet; add one if storage abuse shows up.
 */
export async function POST() {
  try {
    const auth = getAuth();
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user) {
      return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    }

    // Read the role from the database, not the cookie-cached session, so a
    // creator revoked a minute ago can't rejoin on a stale cookie.
    const current = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { role: true },
    });
    const role = current?.role ?? "user";

    if (role === "admin" || role === "author") {
      return NextResponse.json({ ok: true, role });
    }
    if (role !== "user") {
      // "revoked": an admin removed this creator. Only a new invite restores it.
      return NextResponse.json(
        {
          error:
            "Creator access was removed from this account. Contact the Loratone team if you think that's a mistake.",
          code: "CREATOR_REVOKED",
        },
        { status: 403 }
      );
    }

    await prisma.user.updateMany({
      where: { id: session.user.id, role: "user" },
      data: { role: "author" },
    });
    return NextResponse.json({ ok: true, role: "author" });
  } catch (error) {
    console.error("[creators/join] Failed:", error);
    return NextResponse.json(
      { error: "Could not set up your creator account." },
      { status: 500 }
    );
  }
}
