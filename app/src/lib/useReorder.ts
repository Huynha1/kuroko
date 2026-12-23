import { useRef, useState, type CSSProperties, type RefObject } from "react";

/**
 * Dragging an item along a row or down a list to a new place. The item follows the pointer, the
 * others slide aside to make room, and a placeholder shows where it will land. Let go and it
 * glides into place before the new order is kept.
 *
 * Items are the elements in `container` with the `attr` attribute (its value: the item's id).
 * Done with pointer events, not HTML drag and drop (Tauri's file drop keeps those from the page).
 */
type Drag = {
  id: string;
  from: number;
  to: number;
  /** How far the dragged item has moved from its place. */
  d: number;
  ids: string[];
  starts: number[];
  sizes: number[];
  /** Let go: gliding into its new place. */
  settling: boolean;
};

const SETTLE_MS = 180;

export function useReorder({
  axis,
  container,
  attr,
  onMove,
  leaveAfter,
  onOutside,
  onDropOutside,
}: {
  axis: "x" | "y";
  container: RefObject<HTMLElement | null>;
  attr: string;
  /** Kept: `to` is its index once moved. */
  onMove: (id: string, to: number) => void;
  /** Dragged this far off the row's other axis: no new place (the drag may be going elsewhere). */
  leaveAfter?: number;
  /** Dragged off the row (leaveAfter): each move there, and null once it's back or let go. */
  onOutside?: (id: string, at: { x: number; y: number } | null) => void;
  /** Let go off the row. */
  onDropOutside?: (id: string, at: { x: number; y: number }) => void;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const outsideRef = useRef({ onOutside, onDropOutside });
  outsideRef.current = { onOutside, onDropOutside };

  const start = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as Element).closest("button") || drag?.settling) return;
    const box = container.current;
    if (!box) return;
    const x = axis === "x";
    const origin = x ? e.clientX : e.clientY;
    let moving = false;
    let current: Drag | null = null;
    let outside = false;
    const measure = () => {
      const base = box.getBoundingClientRect();
      const els = [...box.querySelectorAll<HTMLElement>(`[${attr}]`)];
      const rects = els.map((el) => el.getBoundingClientRect());
      return {
        ids: els.map((el) => el.getAttribute(attr) ?? ""),
        starts: rects.map((r) => (x ? r.left - base.left + box.scrollLeft : r.top - base.top + box.scrollTop)),
        sizes: rects.map((r) => (x ? r.width : r.height)),
      };
    };
    const move = (ev: PointerEvent) => {
      const at = x ? ev.clientX : ev.clientY;
      // Pulled straight off the row counts too (down into a split, say).
      const r0 = box.getBoundingClientRect();
      const cross = x ? ev.clientY : ev.clientX;
      const off = leaveAfter != null && (cross < (x ? r0.top : r0.left) - leaveAfter || cross > (x ? r0.bottom : r0.right) + leaveAfter);
      if (!moving && Math.abs(at - origin) < 5 && !off) return;
      if (!moving) {
        moving = true;
        document.documentElement.classList.add("no-select");
      }
      if (leaveAfter != null) {
        if (off) {
          current = null;
          setDrag(null);
          outside = true;
          outsideRef.current.onOutside?.(id, { x: ev.clientX, y: ev.clientY });
          return;
        }
        if (outside) {
          outside = false;
          outsideRef.current.onOutside?.(id, null);
        }
      }
      const m = current ?? measure();
      const from = m.ids.indexOf(id);
      if (from < 0) return;
      const last = m.ids.length - 1;
      // Kept within the row.
      const d = Math.max(m.starts[0] - m.starts[from], Math.min(at - origin, m.starts[last] + m.sizes[last] - m.sizes[from] - m.starts[from]));
      const middle = m.starts[from] + d + m.sizes[from] / 2;
      // Its new index: how many of the others have their middle before its middle.
      const to = m.ids.filter((_, i) => i !== from && m.starts[i] + m.sizes[i] / 2 < middle).length;
      current = { id, from, to, d, ids: m.ids, starts: m.starts, sizes: m.sizes, settling: false };
      setDrag(current);
    };
    const end = (ev: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!moving) return;
      document.documentElement.classList.remove("no-select");
      // The click that ends a drag doesn't also pick the item.
      const swallow = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (outside) {
        outsideRef.current.onOutside?.(id, null);
        if (ev.type === "pointerup") outsideRef.current.onDropOutside?.(id, { x: (ev as PointerEvent).clientX, y: (ev as PointerEvent).clientY });
      }
      const done = current;
      if (!done) return;
      const keep = ev.type === "pointerup";
      // Glide into the placeholder (or back to where it was), then keep the new order.
      setDrag({ ...done, settling: true, d: keep ? slotStart(done) - done.starts[done.from] : 0 });
      setTimeout(() => {
        if (keep && done.to !== done.from) onMoveRef.current(done.id, done.to);
        setDrag(null);
      }, SETTLE_MS);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  /** How an item is moved while one is dragged (nothing otherwise, so a kept order doesn't animate). */
  const styleOf = (id: string): CSSProperties | undefined => {
    if (!drag) return undefined;
    const prop = axis === "x" ? "translateX" : "translateY";
    if (id === drag.id) {
      return {
        transform: `${prop}(${drag.d}px)`,
        transition: drag.settling ? `transform ${SETTLE_MS}ms cubic-bezier(0.2, 0, 0, 1)` : "none",
        zIndex: 20,
        position: "relative",
      };
    }
    const i = drag.ids.indexOf(id);
    let shift = 0;
    if (i >= 0) {
      const k = i < drag.from ? i : i - 1; // its index among the others
      if (i < drag.from && k >= drag.to) shift = drag.sizes[drag.from];
      if (i > drag.from && k < drag.to) shift = -drag.sizes[drag.from];
    }
    return { transform: `${prop}(${shift}px)`, transition: `transform 200ms cubic-bezier(0.2, 0, 0, 1)` };
  };

  /** Where the dragged item will land (for the placeholder), relative to the container. */
  const slot = drag ? { start: slotStart(drag), size: drag.sizes[drag.from] } : null;

  return { start, styleOf, slot, draggingId: drag?.id ?? null, settling: !!drag?.settling };
}

function slotStart(d: Drag): number {
  let at = d.starts[0];
  let k = 0;
  for (let i = 0; i < d.ids.length; i++) {
    if (i === d.from) continue;
    if (k++ >= d.to) break;
    at += d.sizes[i];
  }
  return at;
}
