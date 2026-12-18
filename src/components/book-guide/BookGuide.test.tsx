import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useBookGuide } from "./BookGuide";
import { placeCard } from "./GuidePointer";
import { progressKey, readProgress } from "./progress";

const page = {
  activePage: 1, localPages: [{}],
  activeView: { hasImage: false, narrationUrl: "", overlayPageId: "1" },
};
vi.mock("@/contexts/BookEditorContext", () => ({
  usePageManagerContext: () => page,
  useBookMetaContext: () => ({ localTitle: "Untitled Book", localAuthor: "Unknown" }),
}));
vi.mock("@/hooks/useOverlayEditor", () => ({ useOverlayEditor: () => null }));

function Editor({ user = "writer", book = "12" }: { user?: string; book?: string }) {
  const guide = useBookGuide(user, book);
  return (
    <div className="book-editor">
      {guide.control}
      <input data-guide="title" aria-label="Title" />
      <input data-guide="author" aria-label="Author" />
      <textarea data-overlay-text-input="" aria-label="Story" />
      <button onClick={guide.previewReady}>Preview saved</button>
    </div>
  );
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const heading = (name: string) => expect(screen.getByRole("heading")).toHaveTextContent(name);
const key = progressKey("writer", "12");

beforeEach(() => {
  window.history.replaceState(null, "", "/edit?guide=start&other=1");
  page.activeView.hasImage = false;
  page.activeView.narrationUrl = "";
  page.activePage = 1;
  page.localPages = [{}];
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("author walkthrough", () => {
  it("waits for real edits, follows the page and hands off to review only after preview", () => {
    const { rerender } = render(<Editor />);
    expect(location.search).toBe("?other=1");
    const title = screen.getByLabelText("Title");
    fireEvent.blur(title, { target: { value: "Untitled Book" } });
    heading("Give your book a title");
    fireEvent.change(title, { target: { value: "Pond" } });
    heading("Give your book a title");
    fireEvent.blur(title);
    heading("Add your byline");
    fireEvent.blur(screen.getByLabelText("Author"), { target: { value: "Mira" } });
    heading("Illustrate this page");
    page.activeView.hasImage = true;
    rerender(<Editor />);
    heading("Add the first line");
    click("Back");
    heading("Illustrate this page");
    click("Next");
    fireEvent.blur(screen.getByLabelText("Story"), { target: { value: "A frog sang." } });
    heading("Read your story aloud");
    page.activeView.narrationUrl = "voice.mp3";
    rerender(<Editor />);
    heading("Turn the page");
    page.localPages = [{}, {}];
    page.activePage = 2;
    rerender(<Editor />);
    heading("See what readers see");
    click("Preview saved");
    heading("When you’re ready");
    click("Finish guide");
    expect(readProgress(key)).toBeNull();
    click("Book guide");
    heading("Give your book a title");
  });

  it("preserves a paused step only for its author and draft", () => {
    const { unmount } = render(<Editor />);
    click(/Step 4/);
    click("Pause walkthrough");
    expect(readProgress(key)).toEqual({ step: "text", open: false });
    unmount();
    const { rerender } = render(<Editor book="13" />);
    expect(screen.queryByRole("heading")).toBeNull();
    rerender(<Editor user="another" />);
    expect(screen.queryByRole("heading")).toBeNull();
    rerender(<Editor />);
    click("Resume guide");
    heading("Add the first line");
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("does not offer guidance when ineligible or load invalid steps", () => {
    localStorage.setItem(key, '{"step":"bad","open":true}');
    expect(readProgress(key)).toBeNull();
    render(<Editor user="" />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button", { name: /guide/i })).toBeNull();
  });

  it("keeps the card clear of the target at desktop and phone widths", () => {
    const card = { top: 0, left: 0, width: 326, height: 250 };
    const target = { top: 12, left: 80, width: 140, height: 30 };
    const mobile = placeCard(target, card, 390, 780);
    expect(mobile.left).toBeGreaterThanOrEqual(12);
    expect(mobile.left + card.width).toBeLessThanOrEqual(378);
    expect(mobile.top).toBeGreaterThan(target.top + target.height);
    const right = { ...target, top: 220, left: 1100 };
    const desktop = placeCard(right, card, 1280, 800);
    expect(desktop.left + card.width).toBeLessThan(right.left);
  });
});
