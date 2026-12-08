// The chat's turn rail (after T3 Code's timeline minimap): a short line at the chat's left
// edge for each message you sent. The turns on screen are brighter; pointing at the rail
// grows the nearest line (and its neighbours a little), shows what you asked and how Claude's
// reply began, and a click glides there. ↑ / ↓ above and below step a turn at a time.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MinimapTurn {
  /** The user message's item key (its element has data-turn={key}). */
  key: string;
  user: string;
  /** The last thing Claude wrote in that turn (Markdown), if anything yet. */
  reply: string | null;
}

/** Lines 8px apart, until the rail would run past the chat (then they share). */
const SPACING = 8;
/** Lines closer than this merge (a 2px line needs room to read as one). */
const MIN_SPACING = 5;
/** Where a turn lands when you go to it: this far below the top (past the floating header). */
const LAND_OFFSET = 60;
/** The rail stays shown when the chat has this much room on its left; else it shows on hover. */
const ROOMY_GUTTER = 56;

/** Markdown as one plain line, for the preview. */
function plain(md: string): string {
  return md
    .slice(0, 1500)
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_~#>|]+/g, "")
    .replace(/^\s*[-+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function ChatMinimap({
  turns,
  scroller,
  onUserScroll,
}: {
  turns: MinimapTurn[];
  scroller: RefObject<HTMLDivElement | null>;
  /** The rail moved the chat as the user asked (so it doesn't snap back to the bottom). */
  onUserScroll?: () => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [railHeight, setRailHeight] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  /** Turns on screen now (by index). */
  const [inView, setInView] = useState<{ first: number; last: number } | null>(null);
  const [roomy, setRoomy] = useState(false);

  const n = turns.length;
  const elementOf = useCallback(
    (key: string) => scroller.current?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(key)}"]`) ?? null,
    [scroller],
  );

  // Which turns are on screen, and whether there's room to keep the rail shown: on scroll and resize.
  useEffect(() => {
    const el = scroller.current;
    if (!el || n < 2) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = el.getBoundingClientRect();
      const content = el.firstElementChild as HTMLElement | null;
      const inner = content?.firstElementChild as HTMLElement | null;
      setRoomy(!!inner && inner.getBoundingClientRect().left - box.left >= ROOMY_GUTTER);
      // A turn runs from its message to the next one's.
      const tops = turns.map((t) => elementOf(t.key)?.getBoundingClientRect().top ?? null);
      let first = -1;
      let last = -1;
      for (let i = 0; i < n; i++) {
        const top = tops[i];
        if (top == null) continue;
        const bottom = tops.slice(i + 1).find((t) => t != null) ?? box.top + el.scrollHeight - el.scrollTop;
        if (bottom > box.top + LAND_OFFSET - 10 && top < box.bottom) {
          if (first < 0) first = i;
          last = i;
        }
      }
      setInView((prev) => (first < 0 ? null : prev?.first === first && prev.last === last ? prev : { first, last }));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    el.addEventListener("scroll", schedule, { passive: true });
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", schedule);
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [scroller, turns, n, elementOf]);

  useLayoutEffect(() => {
    const el = rail.current;
    if (!el) return;
    setRailHeight(el.getBoundingClientRect().height);
    const ro = new ResizeObserver(([e]) => e && setRailHeight(e.contentRect.height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [n >= 2]); // eslint-disable-line react-hooks/exhaustive-deps

  if (n < 2) return null;

  // A rail too short for a line per turn: neighbours share a line (the pointer still picks one turn).
  const lines = railHeight > 0 ? Math.min(n, Math.max(2, Math.floor(railHeight / MIN_SPACING) + 1)) : n;
  const lineOf = (i: number) => (lines >= n ? i : Math.round((i / (n - 1)) * (lines - 1)));
  const pct = (i: number, count: number) => (count <= 1 ? 0 : (i / (count - 1)) * 100);
  const turnAt = (clientY: number) => {
    const r = rail.current?.getBoundingClientRect();
    if (!r || r.height <= 0) return null;
    return Math.max(0, Math.min(n - 1, Math.round(((clientY - r.top) / r.height) * (n - 1))));
  };
  const go = (i: number) => {
    const el = scroller.current;
    const target = turns[i] && elementOf(turns[i].key);
    if (!el || !target) return;
    const top = target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - LAND_OFFSET;
    onUserScroll?.();
    el.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  };
  const current = inView?.first ?? null;
  const hoverLine = hover === null ? null : lineOf(hover);
  const shown = hover === null ? null : turns[hover];

  return (
    // Only the rail itself takes the pointer: the rest of the chat's edge scrolls and clicks as usual.
    <div className="pointer-events-none absolute top-0 bottom-0 left-0 z-10 w-14">
      <div
        ref={rail}
        // The wheel over the rail scrolls the chat, as anywhere else on it.
        onWheel={(e) => {
          onUserScroll?.();
          scroller.current?.scrollBy({ top: e.deltaY });
        }}
        className={cn(
          "group/rail pointer-events-auto absolute top-1/2 -translate-y-1/2 transition-opacity duration-150",
          // Room on the chat's left: always shown. Else a thin strip at the edge, shown on hover.
          roomy ? "left-3 w-8 opacity-100" : "left-0 w-3 opacity-0 hover:opacity-100 focus-within:opacity-100",
        )}
        style={{ height: `min(${(n - 1) * SPACING}px, max(4rem, calc(100% - 15rem)))` }}
      >
        <button
          aria-label="Previous turn"
          disabled={current === null || current <= 0}
          onClick={() => current !== null && go(current - 1)}
          className="absolute bottom-[calc(100%+6px)] -left-1.5 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover/rail:opacity-100 hover:text-foreground disabled:opacity-0"
        >
          <ChevronUp className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={shown ? `Go to: ${plain(shown.user)}` : "Go to a turn"}
          className="absolute inset-0 -my-1 w-full cursor-pointer focus-visible:outline-none"
          onMouseMove={(e) => setHover(turnAt(e.clientY))}
          onMouseLeave={() => setHover(null)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const i = turnAt(e.clientY);
            if (i !== null) go(i);
          }}
        >
          {Array.from({ length: lines }, (_, line) => {
            const away = hoverLine === null ? null : Math.abs(line - hoverLine);
            const lit = inView !== null && line >= lineOf(inView.first) && line <= lineOf(inView.last);
            return (
              <span
                key={line}
                aria-hidden
                className={cn(
                  "pointer-events-none absolute left-0.5 h-0.5 w-6 origin-left -translate-y-1/2 rounded-full transition-[transform,background-color] duration-150",
                  away === 0 ? "bg-foreground/70" : lit ? "bg-foreground/45" : "bg-muted-foreground/25",
                  away === 0 ? "scale-x-100" : away === 1 ? "scale-x-[0.67]" : away === 2 ? "scale-x-[0.42]" : "scale-x-[0.33]",
                )}
                style={{ top: `${pct(line, lines)}%` }}
              />
            );
          })}
        </button>
        <button
          aria-label="Next turn"
          disabled={current === null || current >= n - 1}
          onClick={() => current !== null && go(current + 1)}
          className="absolute top-[calc(100%+6px)] -left-1.5 rounded p-0.5 text-muted-foreground opacity-0 transition-opacity group-hover/rail:opacity-100 hover:text-foreground disabled:opacity-0"
        >
          <ChevronDown className="size-3.5" />
        </button>
        {shown && hoverLine !== null && (
          // Shown only: the rail under it keeps following the pointer.
          <div className="pointer-events-none absolute left-8 z-20 w-80 -translate-y-1/2" style={{ top: `${pct(hoverLine, lines)}%` }}>
            <div className="rounded-xl border bg-popover/95 p-3 text-left shadow-xl shadow-black/30 backdrop-blur">
              <div className="truncate text-sm font-medium">{plain(shown.user) || "Your message"}</div>
              {shown.reply && (
                <div className="mt-1 line-clamp-3 text-sm leading-5 text-muted-foreground">{plain(shown.reply)}</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
