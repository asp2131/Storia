"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Sparkles, Trash2, Zap } from "lucide-react";
import type { WordTimestamp } from "@/lib/elevenlabs";
import { DEFAULT_GAIN, DEFAULT_OFFSET_MS, type SfxCue } from "@/lib/narration/sfxCues";

type SfxData = { narrationUrl: string | null; words: WordTimestamp[]; cues: SfxCue[] };

const LEVELS = [
  { label: "Quiet", gain: 0.3 },
  { label: "Medium", gain: DEFAULT_GAIN },
  { label: "Loud", gain: 0.8 },
];
const NUDGE_MS = 80;

const chip = (active: boolean) =>
  `rounded-md border px-2 py-1 text-[11px] font-semibold transition ${
    active
      ? "border-[var(--editor-accent)] bg-[var(--editor-accent-soft)] text-[var(--editor-accent)]"
      : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300"
  }`;

/** Word-anchored sound effects, mixed into the page narration server-side. */
export function SfxPanel({ bookId, pageNumber }: { bookId: string; pageNumber: number }) {
  const queryClient = useQueryClient();
  const endpoint = `/api/admin/books/${bookId}/pages/${pageNumber}/sfx`;
  const key = ["page-sfx", bookId, pageNumber];

  const [picked, setPicked] = useState<number | null>(null);
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState(1.5);
  const [takes, setTakes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const player = useRef<HTMLAudioElement | null>(null);

  const play = (url: string) => {
    player.current?.pause();
    player.current = new Audio(url);
    void player.current.play();
  };

  const { data, isLoading } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<SfxData> => {
      const res = await fetch(endpoint);
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || "Failed to load sound effects");
      return res.json();
    },
  });

  const generate = useMutation({
    mutationFn: async () => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt, seconds }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Could not generate the sound");
      return (body.takes as Array<{ url: string }>).map((t) => t.url);
    },
    onMutate: () => setError(null),
    onSuccess: (urls) => {
      setTakes(urls);
      if (urls[0]) play(urls[0]);
    },
    onError: (err: Error) => setError(err.message),
  });

  const save = useMutation({
    mutationFn: async (cues: SfxCue[]) => {
      const res = await fetch(endpoint, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cues }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Could not mix the sound effects");
      return body as { narrationUrl: string | null; cues: SfxCue[]; skipped: SfxCue[] };
    },
    onMutate: () => setError(null),
    onSuccess: (result) => {
      queryClient.setQueryData<SfxData>(key, (prev) =>
        prev ? { ...prev, narrationUrl: result.narrationUrl, cues: result.cues } : prev
      );
      if (result.skipped.length) {
        setError(`Not in the narration anymore: ${result.skipped.map((c) => c.word).join(", ")}`);
      }
      // The narration player and reader read the page narration from these.
      queryClient.invalidateQueries({ queryKey: ["audio-assignments", bookId] });
      queryClient.invalidateQueries({ queryKey: ["editor-pages", bookId] });
      queryClient.invalidateQueries({ queryKey: ["reader-data", bookId] });
    },
    onError: (err: Error) => setError(err.message),
  });

  const words = data?.words ?? [];
  const cues = data?.cues ?? [];
  const cueAt = (i: number) => cues.find((c) => c.wordIndex === i);
  const current = picked == null ? undefined : cueAt(picked);
  const busy = generate.isPending || save.isPending;

  const updateCue = (patch: Partial<SfxCue>) =>
    save.mutate(cues.map((c) => (c.wordIndex === picked ? { ...c, ...patch } : c)));

  const pickTake = (url: string) => {
    if (picked == null) return;
    const cue: SfxCue = {
      wordIndex: picked,
      word: words[picked].word,
      url,
      prompt,
      gain: DEFAULT_GAIN,
      offsetMs: DEFAULT_OFFSET_MS,
    };
    save.mutate([...cues.filter((c) => c.wordIndex !== picked), cue]);
    setTakes([]);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-zinc-400">
          <Zap className="h-3.5 w-3.5" />
          Sound effects
        </h4>
        {data?.narrationUrl && cues.length > 0 && (
          <button type="button" onClick={() => play(data.narrationUrl!)} className={chip(false)}>
            <Play className="mr-1 inline h-3 w-3" />
            Play page
          </button>
        )}
      </div>

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
      ) : words.length === 0 ? (
        <p className="text-[11px] text-zinc-500">Add narration to this page, then tap a word to give it a sound.</p>
      ) : (
        <>
          <p className="text-[11px] text-zinc-500">Tap a word to put a sound on it.</p>
          <div className="flex flex-wrap gap-1.5">
            {words.map((w, i) => (
              <button
                key={`${i}-${w.word}`}
                type="button"
                onClick={() => {
                  setPicked(picked === i ? null : i);
                  setTakes([]);
                  setPrompt(cueAt(i)?.prompt ?? "");
                }}
                className={chip(picked === i || Boolean(cueAt(i)))}
              >
                {cueAt(i) && <Zap className="mr-0.5 inline h-3 w-3" />}
                {w.word}
              </button>
            ))}
          </div>
        </>
      )}

      {picked != null && words[picked] && (
        <div className="space-y-2.5 rounded-lg border border-zinc-200 bg-[#fbfbfc] p-3">
          {current && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => play(current.url)} className={chip(false)} aria-label="Play sound">
                  <Play className="h-3 w-3" />
                </button>
                <span className="flex-1 truncate text-[11px] text-zinc-600">{current.prompt || "Sound effect"}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => save.mutate(cues.filter((c) => c.wordIndex !== picked))}
                  className="text-zinc-400 hover:text-red-500 disabled:opacity-50"
                  aria-label="Remove sound"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {LEVELS.map((l) => (
                  <button key={l.label} type="button" disabled={busy} onClick={() => updateCue({ gain: l.gain })} className={chip(current.gain === l.gain)}>
                    {l.label}
                  </button>
                ))}
                <span className="mx-1 h-4 w-px bg-zinc-200" />
                <button type="button" disabled={busy} onClick={() => updateCue({ offsetMs: current.offsetMs - NUDGE_MS })} className={chip(false)}>
                  Earlier
                </button>
                <button type="button" disabled={busy} onClick={() => updateCue({ offsetMs: current.offsetMs + NUDGE_MS })} className={chip(false)}>
                  Later
                </button>
              </div>
            </div>
          )}

          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (prompt.trim()) generate.mutate();
            }}
          >
            <label className="block text-[11px] font-semibold text-zinc-600">
              {current ? "Try a different sound" : `Sound on “${words[picked].word}”`}
              <input
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                maxLength={300}
                placeholder="e.g. skateboard wheels rolling on concrete"
                className="mt-1 w-full rounded-[9px] border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700 outline-none focus:border-[var(--editor-accent)]"
              />
            </label>
            <div className="flex items-center gap-2">
              <select
                value={seconds}
                onChange={(e) => setSeconds(Number(e.target.value))}
                aria-label="Sound length"
                className="rounded-md border border-zinc-200 bg-white px-2 py-1 text-[11px] text-zinc-600"
              >
                {[0.5, 1, 1.5, 2, 3, 5].map((s) => (
                  <option key={s} value={s}>{s}s</option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busy || !prompt.trim()}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-[var(--editor-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--editor-on-accent)] disabled:opacity-50"
              >
                {generate.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                {generate.isPending ? "Making takes…" : "Make sounds"}
              </button>
            </div>
          </form>

          {takes.length > 0 && (
            <div className="space-y-1.5">
              {takes.map((url, i) => (
                <div key={url} className="flex items-center gap-2">
                  <button type="button" onClick={() => play(url)} className={chip(false)} aria-label={`Play take ${i + 1}`}>
                    <Play className="h-3 w-3" />
                  </button>
                  <span className="flex-1 text-[11px] text-zinc-600">Take {i + 1}</span>
                  <button type="button" disabled={busy} onClick={() => pickTake(url)} className={chip(true)}>
                    Use
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {save.isPending && (
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Loader2 className="h-3 w-3 animate-spin" />
          Mixing into narration…
        </p>
      )}
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
