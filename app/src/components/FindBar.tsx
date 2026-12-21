// ⌘F: find in what's focused. One bar, three ways to search behind it:
// - text on the page (chats, side chats, diffs, files, notes…): useDomFind, which marks
//   matches with the CSS Custom Highlight API (no changes to the page's elements);
// - terminals: tmux's own search, through its whole scrollback (TerminalView);
// - browser pages: the page's own find, run inside it (BrowserView).

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** What a find bar drives. `count` / `index` are null where the search can't tell. */
export interface FindEngine {
  search: (query: string) => void;
  next: () => void;
  prev: () => void;
  clear: () => void;
  count: number | null;
  index: number | null;
}

/**
 * Asks a view to show its find bar. `scope` names which one (a chat, a terminal, a
 * browser tab, the side panel); every view listens and only the named one opens.
 */
export function requestFind(scope: string) {
  window.dispatchEvent(new CustomEvent("ao:find", { detail: { scope } }));
}

/** Whether ⌘F has asked this view to find: true until its bar closes. */
export function useFindRequest(scope: string | null): [boolean, () => void, number] {
  const [open, setOpen] = useState(false);
  // Bumped on every ⌘F, so a bar that's already open selects its text again.
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!scope) return;
    const on = (e: Event) => {
      if ((e as CustomEvent<{ scope: string }>).detail?.scope !== scope) return;
      setOpen(true);
      setNonce((n) => n + 1);
    };
    window.addEventListener("ao:find", on);
    return () => window.removeEventListener("ao:find", on);
  }, [scope]);
  return [open, useCallback(() => setOpen(false), []), nonce];
}

export function FindBar({
  engine,
  onClose,
  nonce,
  className,
  placeholder = "Find",
  note,
  inline = false,
}: {
  /** In a strip of its own (a browser tab: nothing may cover its native page), not floating over the view. */
  inline?: boolean;
  engine: FindEngine;
  onClose: () => void;
  /** Changes on every ⌘F: the text is selected again, ready to replace. */
  nonce: number;
  className?: string;
  placeholder?: string;
  /** A short line under the box (e.g. what the search covers). */
  note?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const engineRef = useRef(engine);
  engineRef.current = engine;
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [nonce]);
  // Searched as you type (a moment after the last key).
  useEffect(() => {
    const t = setTimeout(() => engineRef.current.search(query), 120);
    return () => clearTimeout(t);
  }, [query]);
  useEffect(() => () => engineRef.current.clear(), []);
  const close = () => {
    engineRef.current.clear();
    onClose();
  };
  const { count, index } = engine;
  const card = (
    <div
      data-covers-app={inline ? undefined : ""}
      className={cn(
        "z-40 flex w-72 flex-col rounded-lg border bg-popover/95 p-1 shadow-lg backdrop-blur duration-150 animate-in fade-in-0 slide-in-from-top-1",
        !inline && className,
      )}
    >
      <div className="flex items-center gap-0.5">
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
              // ↩ / ↓ next, ⇧↩ / ↑ previous.
              e.preventDefault();
              if (e.shiftKey || e.key === "ArrowUp") engine.prev();
              else engine.next();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
          placeholder={placeholder}
          spellCheck={false}
          className="h-7 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground"
        />
        {query && count !== null && (
          <span className={cn("shrink-0 px-1 text-[11px] tabular-nums text-muted-foreground", count === 0 && "text-red-400")}>
            {count === 0 ? "No results" : index !== null ? `${index + 1}/${count}` : `${count}`}
          </span>
        )}
        <button title="Previous (↑ or ⇧↩)" onClick={engine.prev} className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
          <ChevronUp className="size-3.5" />
        </button>
        <button title="Next (↓ or ↩)" onClick={engine.next} className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
          <ChevronDown className="size-3.5" />
        </button>
        <button title="Close (Esc)" onClick={close} className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      {note && <div className="px-2 pb-0.5 text-[10px] text-muted-foreground">{note}</div>}
    </div>
  );
  // A browser tab: the same card as everywhere else, in a strip of its own above the page
  // (nothing may cover the native page, so it can't float over it).
  return inline ? <div className={cn("flex shrink-0 justify-end border-b bg-sidebar px-3 py-2", className)}>{card}</div> : card;
}

const ALL = "kuroko-find";
const CURRENT = "kuroko-find-current";
const MAX = 2000;

type Highlights = { set: (name: string, h: unknown) => void; delete: (name: string) => void };
const highlights = (): Highlights | null => (typeof CSS !== "undefined" && "highlights" in CSS ? (CSS as unknown as { highlights: Highlights }).highlights : null);
const Highlight = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

/**
 * Whether text in `el` can be seen: not display: none, visibility: hidden or see-through,
 * and not inside something folded shut (a collapsed card is still in the page, at 0 height).
 * Hidden text used to count as matches, so stepping to one went nowhere.
 */
function onScreen(el: Element, root: Element, seen: Map<Element, boolean>): boolean {
  const known = seen.get(el);
  if (known !== undefined) return known;
  let ok: boolean;
  if (el === root || !el.parentElement) ok = true;
  else {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const clips = cs.overflowY !== "visible" || cs.overflowX !== "visible";
    // display: contents has no box of its own; only its parents can hide it.
    const boxless = cs.display === "contents";
    ok =
      cs.display !== "none" &&
      cs.visibility !== "hidden" &&
      cs.visibility !== "collapse" &&
      Number(cs.opacity) > 0.05 &&
      (boxless || (!(clips && (rect.height < 1 || rect.width < 1)) && el.getClientRects().length > 0)) &&
      onScreen(el.parentElement, root, seen);
  }
  seen.set(el, ok);
  return ok;
}

/**
 * Find in the text under `root`: every match highlighted, the current one brighter and
 * scrolled into view. Follows the content while it changes (a reply streaming in).
 * Only what's on the page counts: folded tool cards and thoughts aren't searched.
 */
export function useDomFind(
  root: RefObject<HTMLElement | null>,
  active: boolean,
  /** Called just before it scrolls to a match (a chat unpins itself from the bottom). */
  onJump?: () => void,
): FindEngine {
  const onJumpRef = useRef(onJump);
  onJumpRef.current = onJump;
  const [count, setCount] = useState<number | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  const ranges = useRef<Range[]>([]);
  const current = useRef(-1);
  const query = useRef("");

  const paint = useCallback((scroll: boolean) => {
    const hl = highlights();
    const list = ranges.current;
    const i = current.current;
    if (hl && Highlight) {
      hl.set(ALL, new Highlight(...list));
      if (list[i]) hl.set(CURRENT, new Highlight(list[i]));
      else hl.delete(CURRENT);
    }
    if (scroll && list[i]) {
      onJumpRef.current?.();
      const box = root.current;
      const at = list[i].getBoundingClientRect();
      if (box && box.scrollHeight > box.clientHeight + 1) {
        // The root scrolls (a chat): put the match a third of the way down, unless it's in view.
        const b = box.getBoundingClientRect();
        if (at.top < b.top + 60 || at.bottom > b.bottom - 140) {
          box.scrollTo({ top: box.scrollTop + at.top - b.top - b.height / 3, behavior: "smooth" });
        }
      } else {
        list[i].startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
      }
      // Sideways too, inside a wide code block.
      const wide = list[i].startContainer.parentElement?.closest("pre");
      if (wide && wide.scrollWidth > wide.clientWidth) {
        const w = wide.getBoundingClientRect();
        if (at.left < w.left || at.right > w.right) wide.scrollLeft += at.left - w.left - w.width / 3;
      }
    }
  }, [root]);

  const run = useCallback(
    (q: string, keepPlace: boolean) => {
      query.current = q;
      const el = root.current;
      const found: Range[] = [];
      if (el && q) {
        const needle = q.toLowerCase();
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) => {
            const p = n.parentElement;
            if (!p || p.closest("textarea, input, [aria-hidden=true], [data-find-skip]")) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          },
        });
        const seen = new Map<Element, boolean>();
        for (let n = walker.nextNode(); n && found.length < MAX; n = walker.nextNode()) {
          const text = (n.nodeValue ?? "").toLowerCase();
          if (!text.includes(needle) || !onScreen(n.parentElement!, el, seen)) continue;
          for (let at = text.indexOf(needle); at >= 0 && found.length < MAX; at = text.indexOf(needle, at + needle.length)) {
            const r = document.createRange();
            r.setStart(n, at);
            r.setEnd(n, at + needle.length);
            // Laid out at all (not display: none somewhere above).
            const box = r.getBoundingClientRect();
            if (box.width === 0 && box.height === 0) continue;
            found.push(r);
          }
        }
      }
      ranges.current = found;
      const was = current.current;
      current.current = found.length ? (keepPlace ? Math.min(Math.max(was, 0), found.length - 1) : 0) : -1;
      setCount(q ? found.length : null);
      setIndex(found.length ? current.current : null);
      paint(!keepPlace);
    },
    [root, paint],
  );

  // New text (streaming, a card opened): search again, keeping the place.
  useEffect(() => {
    const el = root.current;
    if (!el || !active) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => {
      if (!query.current) return;
      clearTimeout(t);
      t = setTimeout(() => run(query.current, true), 250);
    });
    mo.observe(el, { subtree: true, childList: true, characterData: true });
    // Resized (a pane put in focus, the side panel opened): the text may have been
    // laid out again, or re-rendered, under the old matches. Find them again.
    let first = true;
    const ro = new ResizeObserver(() => {
      if (first) return void (first = false);
      if (!query.current) return;
      clearTimeout(t);
      t = setTimeout(() => run(query.current, true), 150);
    });
    ro.observe(el);
    return () => {
      clearTimeout(t);
      mo.disconnect();
      ro.disconnect();
    };
  }, [root, active, run]);

  const step = (by: number) => {
    // Matches whose text has gone (re-rendered): find them again first.
    if (query.current && ranges.current.some((r) => r.collapsed || !r.startContainer.isConnected)) run(query.current, true);
    const n = ranges.current.length;
    if (!n) return;
    current.current = (current.current + by + n) % n;
    setIndex(current.current);
    paint(true);
  };

  return {
    search: (q) => run(q, false),
    next: () => step(1),
    prev: () => step(-1),
    clear: () => {
      query.current = "";
      ranges.current = [];
      current.current = -1;
      setCount(null);
      setIndex(null);
      highlights()?.delete(ALL);
      highlights()?.delete(CURRENT);
    },
    count,
    index,
  };
}
