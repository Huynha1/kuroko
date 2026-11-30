// Rows that just went away (a task removed or auto-deleted) stay on screen for a
// moment so they can shrink and fade out, instead of vanishing and making the
// rows below jump up.

import { useLayoutEffect, useRef, useState } from "react";

const LEAVE_MS = 220;

/** The items plus any that just left (kept in place briefly), and which ids those are. */
export function useLeaving<T extends { id: string }>(items: T[]): { items: T[]; leaving: Set<string> } {
  const prev = useRef(items);
  const [gone, setGone] = useState<{ item: T; index: number }[]>([]);

  // Before paint, so the row never blinks out between renders.
  useLayoutEffect(() => {
    const now = new Set(items.map((t) => t.id));
    const removed = prev.current.flatMap((item, index) => (now.has(item.id) ? [] : [{ item, index }]));
    prev.current = items;
    if (!removed.length) return;
    setGone((g) => [...g.filter((x) => !now.has(x.item.id)), ...removed]);
    const ids = new Set(removed.map((x) => x.item.id));
    setTimeout(() => setGone((g) => g.filter((x) => !ids.has(x.item.id))), LEAVE_MS + 40);
  }, [items]);

  if (!gone.length) return { items, leaving: EMPTY };
  const merged = [...items];
  for (const { item, index } of [...gone].sort((a, b) => a.index - b.index)) {
    if (!merged.some((t) => t.id === item.id)) merged.splice(Math.min(index, merged.length), 0, item);
  }
  return { items: merged, leaving: new Set(gone.map((x) => x.item.id)) };
}
const EMPTY = new Set<string>();

/** Ref for a leaving row: shrinks it to nothing while it fades and slides away. */
export function leaveAnimation(el: HTMLElement | null) {
  if (!el || el.dataset.leaving) return;
  el.dataset.leaving = "1";
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const h = el.offsetHeight;
  el.style.overflow = "hidden";
  el.animate(
    [
      { height: `${h}px`, opacity: 1, transform: "translateX(0)" },
      { height: `${h}px`, opacity: 0, transform: "translateX(-8px)", offset: 0.45 },
      { height: "0px", opacity: 0, transform: "translateX(-8px)", marginTop: "0px" },
    ],
    { duration: reduce ? 1 : LEAVE_MS, easing: "ease-in", fill: "forwards" },
  );
}
