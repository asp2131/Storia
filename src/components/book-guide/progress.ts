export const steps = ["title", "author", "art", "text", "audio", "pages", "preview", "review"] as const;
export type Step = (typeof steps)[number];
export type Progress = { step: Step; open: boolean };

export function progressKey(user: string, book: string) {
  return `loratone:book-guide:${user}:${book}`;
}

export function readProgress(key: string): Progress | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    if (steps.includes(value?.step) && typeof value.open === "boolean") return value;
  } catch {
    // Storage can be unavailable or cleared between visits.
  }
  return null;
}

export function remember(key: string, value: Progress | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    // Guidance still works in memory.
  }
}
