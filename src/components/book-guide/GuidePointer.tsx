import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;
const clamp = (n: number, max: number) => Math.max(12, Math.min(n, max - 12));

// Prefer the space beside the control so the author can keep working in it.
export function placeCard(target: Rect | null, card: Rect, width: number, height: number) {
  const maxX = width - card.width;
  const maxY = height - card.height;
  if (!target) return { left: clamp(maxX, maxX), top: clamp(maxY, maxY) };
  const { left, top, width: w, height: h } = target;
  const gap = 58;
  if (top < 56 && top + h + gap <= maxY - 12) {
    return { left: clamp(left + (w - card.width) / 2, maxX), top: top + h + gap };
  }
  const y = clamp(top + (h - card.height) / 2, maxY);
  if (left + w + gap <= maxX - 12) return { left: left + w + gap, top: y };
  if (left - gap - card.width >= 12) return { left: left - gap - card.width, top: y };
  const x = clamp(left + (w - card.width) / 2, maxX);
  const below = top + h + gap;
  if (below <= maxY - 12) return { left: x, top: below };
  if (top - gap - card.height >= 12) return { left: x, top: top - gap - card.height };
  return { left: x, top: top + h / 2 < height / 2 ? clamp(maxY, maxY) : 12 };
}

export function GuidePointer({ selector, busy, children }: { selector: string; busy: boolean; children: ReactNode }) {
  const arrowRef = useRef<SVGSVGElement>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [missing, setMissing] = useState(false);

  useLayoutEffect(() => {
    const panel = card.current!;
    const ring = ringRef.current!;
    let target: HTMLElement | null = null;
    const measure = () => {
      const next = document.querySelector<HTMLElement>(selector);
      if (next !== target) {
        if (target) sizes.unobserve(target);
        target = next;
        if (target) sizes.observe(target);
      }
      const rect = target?.getBoundingClientRect();
      const visible = rect && rect.width && rect.height && rect.bottom > 0 &&
        rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth ? rect : null;
      setMissing(!visible);
      ring.hidden = !visible;
      if (visible) {
        Object.assign(ring.style, {
          left: `${visible.left - 5}px`, top: `${visible.top - 5}px`,
          width: `${visible.width + 10}px`, height: `${visible.height + 10}px`,
        });
      }
      const size = panel.getBoundingClientRect();
      const pos = placeCard(visible, size, innerWidth, innerHeight);
      const arrow = arrowRef.current!;
      arrow.style.display = "none";
      if (visible) {
        const { left, right, top, bottom, width, height } = visible;
        const x = left + width / 2;
        const y = top + height / 2;
        // Draw from the card towards the nearest edge of the highlighted tool.
        const tip = pos.left > right ? [right + 12, y, 180]
          : pos.left + size.width < left ? [left - 12, y, 0]
          : pos.top > bottom ? [x, bottom + 12, -90]
          : pos.top + size.height < top ? [x, top - 12, 90] : null;
        if (tip) Object.assign(arrow.style, {
          display: "block", left: `${tip[0] - 42}px`, top: `${tip[1] - 14}px`,
          transform: `rotate(${tip[2]}deg)`,
        });
      }
      panel.style.left = `${pos.left}px`;
      panel.style.top = `${pos.top}px`;
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(panel);
    // Tabs and uploads swap the actual target node without resizing the window.
    const changes = new MutationObserver(measure);
    changes.observe(document.querySelector(".book-editor")!, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["style"],
    });
    measure();
    window.addEventListener("resize", measure);
    document.addEventListener("scroll", measure, true);
    return () => {
      changes.disconnect();
      sizes.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("scroll", measure, true);
    };
  }, [selector]);

  return (
    <>
      <div ref={ringRef} aria-hidden="true" className="guide-ring pointer-events-none fixed z-[60] rounded-xl border-2 border-[var(--studio-coral-deep)]" />
      <svg ref={arrowRef} aria-hidden="true" width="42" height="28" viewBox="0 0 42 28"
        className="pointer-events-none fixed z-[60] origin-right text-[var(--studio-coral-deep)]"
        fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 23 Q14 5 39 14 M30 4 L39 14 L27 20" />
      </svg>
      <div ref={card} data-book-guide="" role="region" aria-label="Book guide"
        className="fixed z-[61] max-h-[calc(100dvh-24px)] w-[min(326px,calc(100vw-24px))] overflow-auto rounded-2xl border border-[#e6d3c3] bg-[#fffaf3] p-4 text-[var(--studio-ink)] shadow-[0_14px_44px_rgba(62,37,24,0.18),0_3px_7px_rgba(62,37,24,0.08)]">
        {children}
        {missing && !busy && <p className="mt-3 text-xs text-[var(--studio-ink-2)]">Can’t see this tool? Widen the window or skip this step.</p>}
      </div>
    </>
  );
}
