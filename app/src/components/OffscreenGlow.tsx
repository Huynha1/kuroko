import { useEffect, useState, type RefObject } from "react";
import { cn } from "@/lib/utils";

/** What a task row wants from you, most pressing first (rows carry it as data-attn). */
export type Attention = "needs" | "error" | "replied";
const ORDER: Attention[] = ["needs", "error", "replied"];

const STYLE: Record<Attention, { line: string; glow: string; label: string }> = {
  needs: { line: "bg-amber-400 shadow-amber-400", glow: "from-amber-400/35", label: "needs you" },
  error: { line: "bg-red-400 shadow-red-400", glow: "from-red-400/35", label: "stopped with an error" },
  replied: { line: "bg-sky-400 shadow-sky-400", glow: "from-sky-400/35", label: "replied" },
};

interface Edge {
  kind: Attention;
  count: number;
  /** The nearest such row, to scroll to. */
  nearest: HTMLElement;
}

/**
 * A glow on the sidebar list's top or bottom edge while a task that replied, needs you or
 * failed is scrolled out of sight that way: its colour (the most pressing one's), pulsing.
 * Clicking it brings the nearest one into view.
 */
export function OffscreenGlow({ root, watch }: { root: RefObject<HTMLElement | null>; watch: string }) {
  const [edges, setEdges] = useState<{ above: Edge | null; below: Edge | null }>({ above: null, below: null });

  useEffect(() => {
    const viewport = root.current?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = viewport.getBoundingClientRect();
      const sides: { above: HTMLElement[]; below: HTMLElement[] } = { above: [], below: [] };
      for (const el of viewport.querySelectorAll<HTMLElement>("[data-attn]")) {
        const r = el.getBoundingClientRect();
        if (r.height === 0) continue; // inside a folded group: its heading shows the count
        // Mostly out of sight counts (a row cut in half at the edge is still easy to miss).
        if (r.top + r.height / 2 < box.top) sides.above.push(el);
        else if (r.top + r.height / 2 > box.bottom) sides.below.push(el);
      }
      const edgeOf = (els: HTMLElement[], above: boolean): Edge | null => {
        if (!els.length) return null;
        const kind = ORDER.find((k) => els.some((e) => e.dataset.attn === k))!;
        const ofKind = els.filter((e) => e.dataset.attn === kind);
        return { kind, count: els.length, nearest: above ? ofKind[ofKind.length - 1] : ofKind[0] };
      };
      const next = { above: edgeOf(sides.above, true), below: edgeOf(sides.below, false) };
      setEdges((prev) =>
        prev.above?.kind === next.above?.kind && prev.above?.count === next.above?.count && prev.above?.nearest === next.above?.nearest &&
        prev.below?.kind === next.below?.kind && prev.below?.count === next.below?.count && prev.below?.nearest === next.below?.nearest
          ? prev
          : next,
      );
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    viewport.addEventListener("scroll", schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(viewport);
    if (viewport.firstElementChild) ro.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener("scroll", schedule);
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [root, watch]);

  return (
    <>
      {edges.above && <Glow edge={edges.above} side="top" />}
      {edges.below && <Glow edge={edges.below} side="bottom" />}
    </>
  );
}

function Glow({ edge, side }: { edge: Edge; side: "top" | "bottom" }) {
  const s = STYLE[edge.kind];
  const top = side === "top";
  const what = edge.count === 1 ? `A task ${s.label}` : `${edge.count} tasks need a look (one ${s.label})`;
  return (
    <button
      onClick={() => edge.nearest.scrollIntoView({ block: "center", behavior: "smooth" })}
      title={`${what}, ${top ? "above" : "below"}: click to go to it`}
      aria-label={`${what}, ${top ? "above" : "below"}`}
      className={cn("absolute inset-x-0 z-10 h-6 duration-300 animate-in fade-in-0", top ? "top-0" : "bottom-0")}
    >
      {/* A soft wash of the colour, fading into the list, and a bright line on the edge itself. */}
      <span className={cn("pointer-events-none absolute inset-0 animate-pulse to-transparent", s.glow, top ? "bg-gradient-to-b" : "bg-gradient-to-t")} />
      <span className={cn("pointer-events-none absolute inset-x-2 h-0.5 animate-pulse rounded-full shadow-[0_0_8px_1px]", s.line, top ? "top-0" : "bottom-0")} />
    </button>
  );
}
