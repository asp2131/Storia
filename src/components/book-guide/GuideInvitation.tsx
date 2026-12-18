"use client";

import Link from "next/link";
import Image from "next/image";
import { useState, useTransition } from "react";
import { ArrowRight, BookOpenText, X } from "lucide-react";
import { createGuidedDraft } from "@/app/admin/actions";
import { progressKey, readProgress } from "./progress";

type Draft = { id: string; title: string };

export function GuideInvitation({ userId, firstBook, drafts = [] }: {
  userId: string;
  firstBook: boolean;
  drafts?: Draft[];
}) {
  const dismissedKey = `loratone:guide-invite:${userId}`;
  const [expanded, setExpanded] = useState(() => {
    try { return firstBook && !localStorage.getItem(dismissedKey); }
    catch { return firstBook; }
  });
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const current = drafts.find(({ id }) => readProgress(progressKey(userId, id)));

  if (!expanded) {
    return (
      <div className="flex flex-wrap items-center gap-4 text-sm font-semibold text-[var(--studio-coral-deep)]">
        <button type="button" className="flex items-center gap-2 hover:underline" onClick={() => setExpanded(true)}>
          <BookOpenText size={18} /> Book guide
        </button>
        {current && (
          <Link className="truncate hover:underline" href={`/admin/books/${current.id}/edit?guide=resume`}>
            Resume guide · {current.title}
          </Link>
        )}
      </div>
    );
  }

  const draft = current ?? drafts[0];
  return (
    <section aria-label="Book guide" className="relative isolate overflow-hidden rounded-2xl border border-[#edd9c9] bg-[#fff6eb] px-6 py-7 text-left sm:px-8 lg:py-9">
      <button
        type="button"
        aria-label="Dismiss book guide invitation"
        onClick={() => {
          setExpanded(false);
          try { localStorage.setItem(dismissedKey, "1"); } catch { /* Session only. */ }
        }}
        className="absolute right-2 top-2 z-10 grid size-9 place-items-center rounded-full text-[var(--studio-ink-2)] hover:bg-black/5"
      ><X size={17} /></button>
      <div className="absolute inset-y-0 right-[4%] -z-10 hidden w-[30%] lg:block" aria-hidden="true">
        <svg viewBox="0 0 270 220" className="absolute size-full" fill="none">
          <circle cx="135" cy="116" r="95" fill="#FBD8C8" />
          <path d="M4 66Q24 68 24 90Q27 68 45 66Q25 63 24 42Q21 63 4 66M210 149Q227 151 227 172Q231 151 247 149Q230 146 227 127Q225 145 210 149" fill="#E7AE45" />
          <path d="M202 42l9-20m-1 30 21-12m-17 23 18 2" stroke="#B53E2D" strokeWidth="4" strokeLinecap="round" />
        </svg>
        <Image src="/storia-landing/mascot-full.png" alt="" fill sizes="260px" className="object-contain py-5" />
      </div>
      <div className="lg:w-[65%]">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--studio-coral-deep)]">
          <BookOpenText size={17} /> Studio walkthrough
        </div>
        <h2 className="mt-3 font-serif text-3xl leading-tight tracking-tight text-[var(--studio-ink)] lg:text-4xl">
          {firstBook ? "Make your first book" : "Make a book, step by step"}
        </h2>
        <p className="mt-2 max-w-[50ch] text-[15px] leading-relaxed text-[var(--studio-ink-2)]">
          I’ll point out where to add your pictures, words and voice, then show you how to preview your story. You can skip a step or pause anytime.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3 text-sm font-semibold">
          <button type="button" disabled={pending}
            onClick={() => start(async () => {
              setError(false);
              const result = await createGuidedDraft();
              if (result?.error) setError(true);
            })}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-[var(--studio-coral)] px-5 text-[var(--studio-on-coral)] hover:brightness-95 disabled:opacity-60">
            {pending ? "Creating draft…" : "Start a guided draft"} <ArrowRight size={16} />
          </button>
          {draft && (
            <Link href={`/admin/books/${draft.id}/edit?guide=resume`} className="truncate text-[var(--studio-coral-deep)] hover:underline">
              {current ? "Resume" : "Guide me in"} “{draft.title}”
            </Link>
          )}
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-[var(--studio-changes-ink)]">Couldn’t create a draft. Please try again.</p>}
      </div>
    </section>
  );
}
