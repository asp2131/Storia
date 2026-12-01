"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send, StickyNote, Trash2 } from "lucide-react";
import { useSession } from "@/lib/auth-client";

type Note = { id: string; authorId: string; authorName: string; body: string; createdAt: string };

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Studio-only notes on a page: ideas and feedback that never show in the book. */
export function NotesPanel({ bookId, pageNumber }: { bookId: string; pageNumber: number }) {
  const queryClient = useQueryClient();
  const { data: session } = useSession();
  const me = session?.user as { id?: string; role?: string } | undefined;
  const endpoint = `/api/admin/books/${bookId}/pages/${pageNumber}/notes`;
  const key = ["page-notes", bookId, pageNumber];
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { data: notes = [], isLoading, error: loadError } = useQuery({
    queryKey: key,
    queryFn: async (): Promise<Note[]> => {
      const res = await fetch(endpoint);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Failed to load notes");
      return body.notes;
    },
    // ponytail: polling stands in for realtime; switch to Supabase realtime if notes get chatty.
    refetchInterval: 30_000,
  });

  const add = useMutation({
    mutationFn: async (text: string) => {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body: text }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || "Could not save the note");
      return body.note as Note;
    },
    onMutate: () => setError(null),
    onSuccess: (note) => {
      queryClient.setQueryData<Note[]>(key, (prev = []) => [...prev, note]);
      setDraft("");
    },
    onError: (err: Error) => setError(err.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`${endpoint}?noteId=${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || "Could not delete the note");
      return id;
    },
    onMutate: () => setError(null),
    onSuccess: (id) => queryClient.setQueryData<Note[]>(key, (prev = []) => prev.filter((n) => n.id !== id)),
    onError: (err: Error) => setError(err.message),
  });

  const submit = () => {
    if (draft.trim() && !add.isPending) add.mutate(draft.trim());
  };

  return (
    <div className="editor-pop space-y-3">
      <h4 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-zinc-400">
        <StickyNote className="h-3.5 w-3.5" />
        Page {pageNumber} notes
      </h4>
      <p className="text-[11px] text-zinc-500">Ideas and feedback for this page. Readers never see these.</p>

      {isLoading ? (
        <Loader2 className="h-4 w-4 animate-spin text-zinc-400" />
      ) : loadError ? (
        <p className="text-[11px] text-red-600">{loadError.message}</p>
      ) : notes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-200 p-3 text-center text-[11px] text-zinc-400">No notes yet.</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="group rounded-lg border border-amber-200/70 bg-amber-50/60 p-2.5">
              <div className="mb-1 flex items-center gap-2 text-[10.5px] text-zinc-500">
                <span className="font-semibold text-zinc-700">{n.authorName}</span>
                <span>{when(n.createdAt)}</span>
                {(n.authorId === me?.id || me?.role === "admin") && (
                  <button
                    type="button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(n.id)}
                    className="ml-auto text-zinc-400 opacity-0 transition hover:text-red-500 focus:opacity-100 group-hover:opacity-100 disabled:opacity-50"
                    aria-label="Delete note"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-xs text-zinc-700">{n.body}</p>
            </li>
          ))}
        </ul>
      )}

      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              submit();
            }
          }}
          maxLength={2000}
          rows={3}
          placeholder="Add a note… (⌘↵ to post)"
          aria-label="New note"
          className="w-full resize-y rounded-[9px] border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-700 outline-none focus:border-[var(--editor-accent)]"
        />
        <button
          type="submit"
          disabled={add.isPending || !draft.trim()}
          className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--editor-accent)] px-3 py-1.5 text-[11px] font-semibold text-[var(--editor-on-accent)] disabled:opacity-50"
        >
          {add.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
          Post note
        </button>
      </form>
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
