import { useLayoutEffect, useRef } from "react";

/**
 * Items glide from where they were to where they are now (reordered, moved to
 * another group, pushed along by a neighbour): after each render, every element
 * under `root` with `data-glide` is measured and, if it moved, animated from its
 * old spot. Keyed by the attribute's value, so an item can change parents.
 */
export function useGlide(root: React.RefObject<HTMLElement | null>, enabled = true) {
  /** Where each item sits in the layout, ignoring any glide still running. */
  const last = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !enabled) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map<string, { x: number; y: number }>();
    for (const item of el.querySelectorAll<HTMLElement>("[data-glide]")) {
      const key = item.dataset.glide!;
      const r = item.getBoundingClientRect();
      // Mid-glide, the on-screen box is offset by the running animation: take that
      // out, so a re-render alone (no layout change) never restarts the glide.
      const t = new DOMMatrixReadOnly(getComputedStyle(item).transform === "none" ? undefined : getComputedStyle(item).transform);
      const pos = { x: r.left - t.m41, y: r.top - t.m42 };
      now.set(key, pos);
      const was = last.current.get(key);
      if (!was || still) continue;
      const dx = was.x - pos.x;
      const dy = was.y - pos.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      // Start from where it is on screen now (its old place plus any glide in progress).
      // (Only an earlier glide: CSS fades and transitions on the item carry on.)
      for (const a of item.getAnimations()) if (!(a instanceof CSSAnimation) && !(a instanceof CSSTransition)) a.cancel();
      item.animate([{ transform: `translate(${dx + t.m41}px, ${dy + t.m42}px)` }, { transform: "translate(0, 0)" }], {
        duration: 220,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
      });
    }
    last.current = now;
  });
}
