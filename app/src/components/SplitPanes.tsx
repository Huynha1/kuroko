import { useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, Clock, Loader2, MessageSquare } from "lucide-react";
import { UnreadDot } from "@/components/UnreadDot";
import { useUnread } from "@/lib/unread";
import { WAIT, WaitIcon, waitKind } from "@/lib/waiting";
import { cn } from "@/lib/utils";
import type { Pane } from "@/lib/splitView";
import type { ApprovalRequest, Chat, Task } from "@/types";

/** The strip a covered chat shrinks to. */
const STRIP = 36;
/** A half gets no narrower than this (unless the window has no room for two). */
const MIN = 300;
const RATIO_KEY = "kuroko.split.ratio";

function savedRatio(): number {
  try {
    const r = Number(localStorage.getItem(RATIO_KEY));
    return r >= 0.2 && r <= 0.8 ? r : 0.5;
  } catch {
    return 0.5;
  }
}

/**
 * The open task, or two side by side. A half whose side panel is open takes the other's room:
 * the other stays loaded and laid out at its own size underneath (so it comes back at once, at
 * the same place), with a strip at its edge of the window standing in for it.
 */
export function SplitPanes({
  main,
  side,
  covered,
  strip,
  onFocusPane,
}: {
  main: ReactNode;
  /** Null: no split. */
  side: ReactNode | null;
  covered: Pane | null;
  /** Stands in for the covered half. */
  strip: ReactNode;
  onFocusPane: (pane: Pane) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(savedRatio);
  const latest = useRef(ratio);
  const [dragging, setDragging] = useState(false);
  const lastPress = useRef(0);
  // Focus moves you to a half only when you tabbed there: a chat also takes it by itself as it loads.
  const tabbed = useRef(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      tabbed.current = true;
      setTimeout(() => (tabbed.current = false), 0);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const split = side !== null;

  const apply = (r: number) => {
    latest.current = r;
    setRatio(r);
  };
  const save = () => {
    try {
      localStorage.setItem(RATIO_KEY, String(latest.current));
    } catch {
      // not remembered
    }
  };
  // dragGuard.ts keeps every move of the drag coming (it knows dividers by data-slot).
  const drag = (e: React.PointerEvent) => {
    const area = box.current?.getBoundingClientRect();
    if (e.button !== 0 || !area?.width) return;
    // A double-click is told from the presses: dragGuard's layer takes the click itself.
    if (e.timeStamp - lastPress.current < 400) {
      lastPress.current = 0;
      apply(0.5);
      return save();
    }
    lastPress.current = e.timeStamp;
    const least = Math.min(0.5, Math.max(0.2, MIN / area.width));
    setDragging(true);
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      lastPress.current = 0;
      apply(Math.min(1 - least, Math.max(least, (ev.clientX - area.left) / area.width)));
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("blur", end);
      stop.current = null;
      setDragging(false);
      if (moved) save();
    };
    stop.current = end;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("blur", end);
  };

  const half = (pane: Pane, content: ReactNode) => {
    const share = pane === "main" ? ratio : 1 - ratio;
    const hidden = covered === pane;
    return (
      <div
        data-split-pane={pane}
        inert={hidden}
        aria-hidden={hidden || undefined}
        className={cn("absolute inset-y-0 bg-background", pane === "main" ? "left-0" : "right-0", hidden && "pointer-events-none invisible z-0 opacity-0", !hidden && "z-10")}
        style={{ width: !split ? "100%" : covered && !hidden ? `calc(100% - ${STRIP}px)` : `calc(${share * 100}% - 0.5px)` }}
        onPointerDownCapture={split ? () => onFocusPane(pane) : undefined}
        onFocusCapture={split ? () => tabbed.current && onFocusPane(pane) : undefined}
      >
        {content}
      </div>
    );
  };

  return (
    <div ref={box} className="relative h-full overflow-hidden bg-background">
      {half("main", main)}
      {split && half("side", side)}
      {split && !covered && (
        <div
          role="separator"
          aria-orientation="vertical"
          data-slot="resizable-handle"
          title="Drag to resize, double-click for half and half"
          onPointerDown={drag}
          className={cn(
            "absolute inset-y-0 z-30 w-px cursor-col-resize bg-border before:absolute before:inset-y-0 before:-inset-x-2 before:content-[''] after:absolute after:inset-y-0 after:left-1/2 after:w-[3px] after:-translate-x-1/2 after:rounded-full after:transition-colors after:duration-200 hover:after:bg-sky-500/50",
            dragging && "after:bg-sky-500 hover:after:bg-sky-500",
          )}
          style={{ left: `calc(${ratio * 100}% - 0.5px)` }}
        />
      )}
      {split && covered && (
        <div className={cn("absolute inset-y-0 z-20", covered === "main" ? "left-0" : "right-0")} style={{ width: STRIP }}>
          {strip}
        </div>
      )}
    </div>
  );
}

/** A chat covered by the other's side panel: its name and how it's doing. Click brings it back. */
export function CoveredChat({ task, chats, approvals, pane, onShow }: { task: Task; chats: Chat[]; approvals: ApprovalRequest[]; pane: Pane; onShow: () => void }) {
  const unread = useUnread();
  const mine = chats.filter((c) => c.taskId === task.id);
  const wait = task.status === "needs_approval" ? (waitKind(approvals.filter((a) => mine.some((c) => c.id === a.chatId))) ?? "approval") : null;
  const replied = mine.some((c) => unread.has(c.id));
  const [state, icon, tone] = wait
    ? [WAIT[wait].label, <WaitIcon kind={wait} />, cn("ring-1 ring-inset", WAIT[wait].ring, WAIT[wait].text)]
    : task.status === "running"
      ? ["Working", <Loader2 className="size-3.5 animate-spin text-sky-400" />, ""]
      : task.status === "queued"
        ? ["Waiting for a free slot", <Clock className="size-3.5 text-sky-400/70" />, ""]
        : task.status === "error"
          ? ["Stopped with an error", <CircleAlert className="size-3.5 text-red-400" />, "text-red-400"]
          : replied
            ? ["New reply", <UnreadDot />, "bg-sky-500/10 text-sky-300"]
            : [null, <MessageSquare className="size-3.5" />, ""];
  return (
    <button
      onClick={onShow}
      title={`${task.title}${state ? `\n${state}` : ""}\n\nStill open, behind the side panel. Click to bring it back (closes the panel).`}
      aria-label={`Bring back ${task.title}${state ? ` (${state})` : ""}`}
      className={cn(
        "flex h-full w-full flex-col items-center gap-2.5 bg-sidebar py-3.5 text-muted-foreground transition-colors duration-200 hover:bg-sidebar-accent hover:text-foreground",
        pane === "main" ? "border-r" : "border-l",
        tone,
      )}
    >
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="flex min-h-0 items-center gap-2 text-xs whitespace-nowrap [writing-mode:vertical-rl]">
        <span className="min-h-0 truncate font-medium">{task.title}</span>
        {state && <span className="shrink-0 opacity-80">· {state}</span>}
      </span>
    </button>
  );
}

/** Which half of the split a task is in: two panes, its own filled. */
export function SplitIcon({ pane, className }: { pane: Pane; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={cn("size-3.5 shrink-0", className)} aria-hidden>
      <rect x="1.7" y="2.7" width="12.6" height="10.6" rx="2" />
      <path d="M8 2.7v10.6" />
      <rect x={pane === "main" ? 3.2 : 9.3} y="4.2" width="3.5" height="7.6" rx="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}
