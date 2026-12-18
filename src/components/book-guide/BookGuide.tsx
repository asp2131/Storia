"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, BookOpenText, Check, Volume2, X } from "lucide-react";
import { useBookMetaContext, usePageManagerContext } from "@/contexts/BookEditorContext";
import { useOverlayEditor } from "@/hooks/useOverlayEditor";
import { GuidePointer } from "./GuidePointer";
import { progressKey, readProgress, remember, steps, type Progress, type Step } from "./progress";
import "./guide.css";

function initialState(key: string | undefined) {
  if (!key || typeof window === "undefined") return { key, progress: null };
  const request = new URL(window.location.href).searchParams.get("guide");
  const saved = readProgress(key);
  let progress: Progress | null = saved;
  if (request === "start" || request === "resume") {
    progress = { step: request === "resume" && saved ? saved.step : "title", open: true };
  }
  return { key, progress };
}

export function useBookGuide(user: string | undefined, book: string) {
  const key = user && progressKey(user, book);
  const [state, setState] = useState(() => initialState(key));
  // The editor can stay mounted while switching drafts or resolving the session.
  if (state.key !== key) setState(initialState(key));
  const progress = state.progress;
  const launcher = useRef<HTMLButtonElement>(null);

  const update = useCallback((value: Progress | null) => {
    if (!key) return;
    setState({ key, progress: value });
    // Persist before Preview navigates away, even if this component unmounts.
    remember(key, value);
  }, [key]);

  useEffect(() => {
    if (!key) return;
    const url = new URL(window.location.href);
    const request = url.searchParams.get("guide");
    if (request === "start" || request === "resume") {
      remember(key, progress);
      url.searchParams.delete("guide");
      window.history.replaceState(null, "", url);
    }
  }, [key, progress]);

  function close(finished = false) {
    update(finished ? null : { open: false, step: progress?.step ?? "title" });
    launcher.current?.focus();
  }

  const label = progress?.open ? "Pause guide" : progress ? "Resume guide" : "Book guide";
  return {
    open: !!progress?.open,
    previewReady() {
      if (progress?.open && progress.step === "preview") update({ open: true, step: "review" });
    },
    control: key ? (
      <>
        <button type="button" ref={launcher} aria-label={label} title={label} aria-expanded={!!progress?.open}
          onClick={() => progress?.open ? close() : update({ step: progress?.step ?? "title", open: true })}
          className="inline-flex h-[34px] items-center gap-1.5 rounded-lg px-2 text-[13px] font-semibold text-[var(--studio-coral-deep)] hover:bg-orange-50">
          <BookOpenText size={17} /><span className="hidden lg:inline">{label}</span>
        </button>
        {progress?.open && createPortal(
          <Walkthrough step={progress.step} update={update} close={close} />, document.body
        )}
      </>
    ) : null,
  };
}

const directions = {
  title: ["Give your book a title", "Select “Untitled Book” and type your title. Press Enter when you’re done. You can change it later."],
  author: ["Add your byline", "Replace “Unknown” with the name you want readers to see. Press Enter to continue."],
  art: ["Illustrate this page", "Click Add an illustration or drop a picture here. Choose a JPG or PNG with room for your words."],
  text: ["Add the first line", "Choose Add text above the picture. A text box will appear on the page."],
  audio: ["Read your story aloud", "Open Audio. Choose Record page or Upload audio file, listen back, then select Use recording."],
  pages: ["Turn the page", "Add page opens a blank page after this one. To fill several pages at once, use Upload images with files named 01.png, 02.png and so on."],
  preview: ["See what readers see", "Choose Preview to save and open the reader. Check the page order, type size and sound. Go back to return to the editor."],
  review: ["When you’re ready", "Add a cover in Books → Details. When every page is ready, choose Submit and confirm to send your book to an editor. Finish guide closes these tips without submitting your book."],
};

function Walkthrough({ step, update, close }: {
  step: Step;
  update: (value: Progress) => void;
  close: (finished?: boolean) => void;
}) {
  const { localTitle, localAuthor, saveError } = useBookMetaContext();
  const { activePage, activeView, localPages, uploading } = usePageManagerContext();
  const { hasImage, narrationUrl, overlayPageId } = activeView;
  const hasWords = useOverlayEditor(overlayPageId, (s) => s.elements.some((el) => !!el.text.trim()));
  const selected = useOverlayEditor(overlayPageId, (s) => s.selectedElementId);
  const index = steps.indexOf(step);
  const last = index === steps.length - 1;
  const go = useCallback((next: Step) => update({ step: next, open: true }), [update]);

  // Only react to a change made during this step. Revisiting a completed
  // step, or switching to a page that already has art, must not skip it.
  const previous = useRef({ activePage, hasImage, narrationUrl, count: localPages.length });
  useEffect(() => {
    const before = previous.current;
    previous.current = { activePage, hasImage, narrationUrl, count: localPages.length };
    if (step === "pages" && localPages.length > before.count) go("preview");
    if (activePage !== before.activePage) return;
    if (step === "art" && !before.hasImage && hasImage) go("text");
    if (step === "audio" && !before.narrationUrl && narrationUrl) go("pages");
  }, [step, activePage, hasImage, narrationUrl, localPages.length, go]);

  useEffect(() => {
    const onBlur = (event: FocusEvent) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest("[data-book-guide]")) return;
      const value = field.value.trim();
      if (!value) return;
      if (step === "title" && field.dataset.guide === "title" && value !== "Untitled Book") go("author");
      if (step === "author" && field.dataset.guide === "author" && value !== "Unknown") go("art");
      if (step === "text" && field.hasAttribute("data-overlay-text-input")) go("audio");
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(":popover-open")) return;
      if (event.target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      close();
    };
    document.addEventListener("focusout", onBlur);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusout", onBlur);
      document.removeEventListener("keydown", onKey);
    };
  }, [step, go, close]);

  const [heading, instruction] = directions[step];
  let copy = instruction;
  let selector = `[data-guide="${step}"]`;
  if (uploading && step === "art") {
    copy = "Uploading your illustration…";
  } else if (step === "title" && localTitle && localTitle !== "Untitled Book") {
    copy = "Press Enter to keep your title and move on. You can edit it here anytime.";
  } else if (step === "author" && localAuthor && localAuthor !== "Unknown") {
    copy = "Check the name as it should appear on the book. Press Enter or choose Next to continue.";
  } else if (step === "art" && hasImage) {
    copy = "This page already has a picture. Keep it and choose Next, or use Replace image to pick a different one.";
  } else if (step === "text" && !hasImage) {
    selector = '[data-guide="art"]';
    copy = "Add a picture first to unlock Add text. If your picture isn’t ready, skip ahead and come back later.";
  } else if (step === "text" && selected) {
    selector = `[data-overlay-element-id="${CSS.escape(selected)}"]`;
    copy = "Type a sentence, then click outside the box. Drag the box to move it. Double-click to edit the words again.";
  } else if (step === "audio") {
    selector = '[data-guide="record"], [data-guide="audio"]';
    const savedWords = activeView.data?.text.trim() || activeView.data?.overlay?.elements.some((el) => el.text.trim());
    if (narrationUrl) copy = "This page already has narration. Open Audio and press play to listen back.";
    else if (hasWords && !savedWords) {
      copy = saveError ? "Save your draft again before recording." : "Once your words finish saving, open Audio to record or upload your voice.";
    } else if (!savedWords) {
      copy = "Recording needs page text. Add your words first, then open Audio to record or upload your voice. You can also skip ahead.";
    }
  }

  return (
    <GuidePointer selector={selector} busy={uploading}>
      <div className="flex items-center gap-2">
        <Image src="/storia-landing/logo-headshot.png" alt="" width={34} height={34} />
        <span className="flex-1 text-[10px] font-bold uppercase tracking-[0.13em] text-[var(--studio-coral-deep)]">
          Book guide · {index + 1} of {steps.length}
        </span>
        <ReadAloud text={`${heading}. ${copy}`} />
        <button type="button" title="Pause guide" aria-label="Pause walkthrough" onClick={() => close()}
          className="grid size-8 place-items-center rounded-full hover:bg-black/5"><X size={17} /></button>
      </div>
      <div className="flex" role="group" aria-label="Jump to a step">
        {steps.map((id, i) => (
          <button type="button" key={id} onClick={() => go(id)}
            aria-current={step === id ? "step" : undefined}
            aria-label={`Step ${i + 1} · ${directions[id][0]}`} title={directions[id][0]}
            className="group flex h-7 flex-1 items-center px-0.5">
            <span className={`h-1 w-full rounded-full group-hover:bg-[var(--studio-coral-darker)] ${i <= index ? "bg-[var(--studio-coral)]" : "bg-[#ebdfd2]"}`} />
          </button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <div className="guide-copy" key={step}>
          <h2 className="font-serif text-[22px] font-semibold leading-tight">{heading}</h2>
          <p className="mt-1.5 text-sm leading-[1.5] text-[var(--studio-ink-2)]">{copy}</p>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between text-[13px] font-semibold">
        <button type="button" disabled={!index} onClick={() => go(steps[index - 1])}
          className="flex h-9 items-center gap-1 disabled:invisible hover:underline"><ArrowLeft size={15} /> Back</button>
        <button type="button" onClick={() => last ? close(true) : go(steps[index + 1])}
          className="flex h-9 items-center gap-1.5 rounded-lg bg-[var(--studio-ink)] px-4 text-white hover:bg-[var(--studio-coral-darker)]">
          {last ? <>Finish guide <Check size={15} /></> : <>Next <ArrowRight size={15} /></>}
        </button>
      </div>
    </GuidePointer>
  );
}

function ReadAloud({ text }: { text: string }) {
  const speaking = useRef<SpeechSynthesisUtterance | null>(null);
  useEffect(() => () => {
    if (speaking.current) window.speechSynthesis.cancel();
  }, [text]);
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return null;
  return (
    <button type="button" title="Read this step aloud" aria-label="Read this step aloud"
      className="grid size-8 place-items-center rounded-full hover:bg-black/5"
      onClick={() => {
        if (speaking.current) window.speechSynthesis.cancel();
        const speech = new SpeechSynthesisUtterance(text);
        speech.lang = "en-US";
        speaking.current = speech;
        speech.onend = speech.onerror = () => {
          if (speaking.current === speech) speaking.current = null;
        };
        window.speechSynthesis.speak(speech);
      }}><Volume2 size={17} /></button>
  );
}
