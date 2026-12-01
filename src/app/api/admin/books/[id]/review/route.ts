import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin, requireBookAccess } from "@/lib/admin-auth";
import { escapeHtml, sendMail } from "@/lib/mail";

type Params = { params: Promise<{ id: string }> };

const AUTHOR_ACTIONS = ["submit", "withdraw"] as const;
const ADMIN_ACTIONS = ["approve", "reject", "unpublish"] as const;

/**
 * The review workflow. Authors move their own book draft <-> submitted;
 * only an admin can approve (which is the only thing that sets is_published),
 * reject, or pull a live book back down.
 */
export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params;

  let action: string;
  let note: string | null = null;
  try {
    const body = await request.json();
    action = String(body?.action ?? "");
    note = body?.note ? String(body.note).slice(0, 2000) : null;
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const isAdminAction = (ADMIN_ACTIONS as readonly string[]).includes(action);
  const isAuthorAction = (AUTHOR_ACTIONS as readonly string[]).includes(action);
  if (!isAdminAction && !isAuthorAction) {
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }

  // Admin actions never fall through to the ownership check — an admin
  // reviews books they don't own, by definition.
  const access = isAdminAction
    ? await requireAdmin()
    : await requireBookAccess(id);
  if (access instanceof NextResponse) return access;

  let bookId: bigint;
  try {
    bookId = BigInt(id);
  } catch {
    return NextResponse.json({ error: "Book not found." }, { status: 404 });
  }

  try {
    const book = await prisma.books.findUnique({
      where: { id: bookId },
      select: {
        title: true,
        author: true,
        review_status: true,
        total_pages: true,
        owner: { select: { email: true } },
      },
    });
    if (!book) {
      return NextResponse.json({ error: "Book not found." }, { status: 404 });
    }

    const now = new Date();
    let data: Record<string, unknown>;

    switch (action) {
      case "submit": {
        if (book.review_status === "submitted") {
          return NextResponse.json(
            { error: "This book is already in review." },
            { status: 409 }
          );
        }
        const problems = submissionProblems(book);
        if (problems.length > 0) {
          return NextResponse.json(
            { error: "This book isn't ready to submit.", problems },
            { status: 400 }
          );
        }
        data = {
          review_status: "submitted",
          submitted_at: now,
          review_note: null,
          updated_at: now,
        };
        break;
      }
      case "withdraw": {
        if (book.review_status !== "submitted") {
          return NextResponse.json(
            { error: "Only a submitted book can be withdrawn." },
            { status: 409 }
          );
        }
        data = { review_status: "draft", submitted_at: null, updated_at: now };
        break;
      }
      case "approve": {
        data = {
          review_status: "approved",
          is_published: true,
          review_note: null,
          reviewed_at: now,
          updated_at: now,
        };
        break;
      }
      case "reject": {
        if (!note) {
          return NextResponse.json(
            { error: "A reason is required when rejecting a book." },
            { status: 400 }
          );
        }
        data = {
          review_status: "rejected",
          is_published: false,
          review_note: note,
          reviewed_at: now,
          updated_at: now,
        };
        break;
      }
      case "unpublish": {
        data = {
          is_published: false,
          review_status: "rejected",
          review_note: note,
          reviewed_at: now,
          updated_at: now,
        };
        break;
      }
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }

    const updated = await prisma.books.update({ where: { id: bookId }, data });

    // Staff books have no owner; there's nobody to tell.
    if (isAdminAction && book.owner?.email) {
      await notifyCreator(action, book.owner.email, id, book.title, note);
    }

    return NextResponse.json({
      book: {
        id: updated.id.toString(),
        reviewStatus: updated.review_status,
        reviewNote: updated.review_note,
        isPublished: updated.is_published,
        submittedAt: updated.submitted_at?.toISOString() ?? null,
        reviewedAt: updated.reviewed_at?.toISOString() ?? null,
      },
    });
  } catch (error) {
    console.error("[book review] Failed:", error);
    return NextResponse.json(
      { error: "Failed to update review status." },
      { status: 500 }
    );
  }
}

/** Cheap completeness gate so reviewers don't get empty placeholder drafts. */
export function submissionProblems(book: {
  title: string;
  author: string;
  total_pages: number | null;
}): string[] {
  const problems: string[] = [];
  if (!book.title.trim() || book.title.trim() === "Untitled Book") {
    problems.push("Give the book a title.");
  }
  if (!book.author.trim() || book.author.trim() === "Unknown") {
    problems.push("Set the author name.");
  }
  if (!book.total_pages || book.total_pages < 1) {
    problems.push("Add at least one page.");
  }
  return problems;
}

/**
 * Tell the creator how review went. Best effort: the decision already stands,
 * so a mail failure is logged, not returned to the admin as an error.
 */
async function notifyCreator(
  action: string,
  to: string,
  bookId: string,
  rawTitle: string,
  note: string | null
) {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const editUrl = `${base}/admin/books/${bookId}/edit`;
  const title = `"${rawTitle.replace(/\s+/g, " ").trim()}"`;

  const mail =
    action === "approve"
      ? {
          subject: `${title} is live on Loratone`,
          lead: "Your book passed review and is now in the Loratone library. Families can read it today.",
          after: "Live books are locked. To change something, leave a note on the page in Studio and we'll unpublish it so you can edit.",
          cta: "Read it",
          url: `${base}/books/${bookId}/reader`,
        }
      : action === "reject"
        ? {
            subject: `Changes requested for ${title}`,
            lead: "Your editor reviewed your book and asked for some changes before it goes live.",
            after: "Make the changes in Studio, then submit it again.",
            cta: "Open in Studio",
            url: editUrl,
          }
        : {
            subject: `${title} was taken out of the library`,
            lead: "Your book was unpublished, so families can't see it right now.",
            after: "You can edit it in Studio and submit it again.",
            cta: "Open in Studio",
            url: editUrl,
          };

  try {
    await sendMail({
      to,
      subject: mail.subject,
      text: [mail.lead, note && `Note from your editor:\n${note}`, mail.after, `${mail.cta}: ${mail.url}`]
        .filter(Boolean)
        .join("\n\n"),
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 20px;">
          <h2 style="color: #111827; margin-bottom: 16px;">${escapeHtml(title)}</h2>
          <p style="color: #374151;">${mail.lead}</p>
          ${note ? `<p style="color:#374151;white-space:pre-wrap;border-left:3px solid #e5e7eb;padding-left:12px;"><strong>Note from your editor:</strong><br>${escapeHtml(note)}</p>` : ""}
          <p style="color: #374151;">${mail.after}</p>
          <p style="margin: 24px 0;">
            <a href="${mail.url}" style="background:#1337ec;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600;">${mail.cta}</a>
          </p>
        </div>
      `,
    });
  } catch (error) {
    console.error("[book review] Creator email failed:", error);
  }
}
