import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, GripVertical, Loader2, Pencil, Play, Plus, RotateCcw, X } from "lucide-react";
import { Ansi, PreviewSegment, StatusLine, type StatusLinePreview } from "@/components/chat/StatusLine";
import { daemon, errorText } from "@/lib/daemon";
import { ChoiceRow, NumberRow, TextRow } from "@/components/SettingsList";
import { useGlide } from "@/lib/glide";
import {
  DEFAULT_STATUS_LINE,
  SEGMENTS,
  resetStatusLine,
  setStatusLine,
  useStatusLine,
  type ContextFormat,
  type CostFormat,
  type GaugeStyle,
  type SegmentId,
  type StatusLineSettings,
} from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import type { Chat, Task } from "@/types";

// Sample figures: a chat part-way through, with limits in different colours, so
// every format and colour shows whatever the user's own usage is.
const SAMPLE_TASK = { id: "preview", name: "Preview", branch: "agent/fix-login", folderPath: "~/tasks/preview" } as unknown as Task;
const SAMPLE_CHAT = {
  id: "preview",
  taskId: "preview",
  model: "opus",
  usage: {
    model: "claude-opus-5-5",
    contextTokens: 312_400,
    contextWindow: 1_000_000,
    costUsd: 2.86,
    turnCostUsd: 0.34,
    inputTokens: 1_284_000,
    outputTokens: 18_600,
    cacheReadTokens: 1_102_000,
    cacheWriteTokens: 96_000,
    turnInputTokens: 64_000,
    turnOutputTokens: 2_100,
    turns: 12,
    workMs: 754_000,
    apiMs: 512_000,
    lastTurnMs: 41_000,
    at: "2026-01-01T00:00:00Z",
  },
} as unknown as Chat;
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
const samplePreview = (): StatusLinePreview => ({
  limits: { plan: "pro", fiveHour: { percent: 64, resetsAt: inMinutes(83) }, weekly: { percent: 31, resetsAt: inMinutes(4 * 24 * 60) }, at: new Date().toISOString() },
  mcp: [
    { name: "github", status: "connected", error: null, scope: "user", target: null, tools: 12 },
    { name: "context7", status: "connected", error: null, scope: "user", target: null, tools: 2 },
    { name: "vercel", status: "connected", error: null, scope: "plugin", target: null, tools: 9 },
  ],
  script: "\u001b[33mPK: 11d\u001b[0m",
  git: {
    changes: {
      files: 4, additions: 128, deletions: 37,
      uncommittedFiles: 2, uncommittedAdditions: 31, uncommittedDeletions: 6,
      unpushed: 0, behind: 3, base: "main",
      repos: [{ name: "web-app", files: 4, additions: 128, deletions: 37, uncommitted: 2, unpushed: 0, behind: 3, base: "main" }],
    },
    branches: [{ repo: "web-app", remote: "origin/agent/fix-login", pushed: true, local: "agent/fix-login", url: null }],
    prs: [{ repo: "web-app", current: true, pr: { number: 128, url: "https://github.com/you/web-app/pull/128", state: "open", title: "Fix the login redirect", branch: "agent/fix-login" } }],
    multiRepo: false,
  },
});

// ── The custom command, tried for real ──────────────────────────────────────
// Settings runs your command (in your home folder) and shows what it prints, or why it
// failed, both in the preview and under the command. (It used to show sample output,
// which looked fine whatever the command did.)
type Trial = { command: string; running: boolean; result: { text: string; ok: boolean; ms: number } | null };
let trial: Trial = { command: "", running: false, result: null };
const trialListeners = new Set<() => void>();
const setTrial = (t: Trial) => {
  trial = t;
  trialListeners.forEach((l) => l());
};
function runTrial(command: string) {
  if (!command.trim()) return setTrial({ command, running: false, result: null });
  setTrial({ command, running: true, result: trial.command === command ? trial.result : null });
  const started = Date.now();
  const input = { session_id: "settings", cwd: "~", model: { id: null, display_name: null }, workspace: { current_dir: "~", project_dir: "~" }, cost: { total_cost_usd: 0 }, context_window: {} };
  void daemon
    .runScript(null, command, input)
    .catch((err) => ({ text: errorText(err), ok: false }))
    .then((r) => trial.command === command && setTrial({ command, running: false, result: { ...r, ms: Date.now() - started } }));
}
function useTrial(command: string): Trial {
  const t = useSyncExternalStore(
    (l) => (trialListeners.add(l), () => void trialListeners.delete(l)),
    () => trial,
  );
  useEffect(() => {
    if (trial.command !== command) runTrial(command);
  }, [command]);
  return t;
}

const labelOf = (id: SegmentId) => SEGMENTS.find((x) => x.id === id)?.label ?? id;

/**
 * Settings → Status line: the line itself, edited in place. Edit turns each
 * figure into a chip: drag to reorder, drag down (or ✕) to hide, drag or click
 * one from "Hidden" to add it, click one to set how it looks. Dragging uses
 * pointer events (the webview's file-drop handling blocks HTML drag and drop).
 */
export function StatusLineEditor() {
  const s = useStatusLine();
  const [sample] = useState(samplePreview);
  const tried = useTrial(s.script.command);
  // Your command's real first line in the preview (or its error), once it has run.
  const preview = useMemo<StatusLinePreview>(() => {
    const r = tried.result;
    if (!r) return sample;
    return { ...sample, script: r.ok ? r.text || "\u001b[2m(prints nothing)\u001b[0m" : `\u001b[31m⚠ ${r.text}\u001b[0m` };
  }, [sample, tried.result]);
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<SegmentId | null>(null);
  /** The order while dragging, committed on release. */
  const [live, setLive] = useState<SegmentId[] | null>(null);
  const [drag, setDrag] = useState<{ id: SegmentId; x: number; y: number } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const trayRef = useRef<HTMLDivElement>(null);
  useGlide(root, editing);

  const line = live ?? s.segments;
  const hidden = SEGMENTS.map((x) => x.id).filter((id) => !line.includes(id));
  const isDefault = JSON.stringify(s) === JSON.stringify(DEFAULT_STATUS_LINE);

  const hide = (id: SegmentId) => {
    setStatusLine({ segments: s.segments.filter((x) => x !== id) });
    if (selected === id) setSelected(null);
  };
  /** Moves a figure one place left or right in the line. */
  const nudge = (id: SegmentId, by: -1 | 1) => {
    const list = [...s.segments];
    const i = list.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setStatusLine({ segments: list });
  };

  // Keys while editing: Tab / ⇧Tab select the next / previous figure; with one
  // selected, ← → move it, Delete hides it, Enter or Esc lets go. Not while typing
  // in an option.
  const keys = useRef({ selected, segments: s.segments, nudge, hide });
  keys.current = { selected, segments: s.segments, nudge, hide };
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      const { selected: sel, segments, nudge: move, hide: drop } = keys.current;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]")) return;
      if (e.key === "Tab" && segments.length) {
        e.preventDefault();
        const i = sel ? segments.indexOf(sel) : -1;
        const next = e.shiftKey ? (i <= 0 ? segments.length - 1 : i - 1) : (i + 1) % segments.length;
        setSelected(segments[next]);
        return;
      }
      if (!sel || !segments.includes(sel)) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        move(sel, e.key === "ArrowLeft" ? -1 : 1);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        drop(sel);
      } else if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  const show = (id: SegmentId) => {
    setStatusLine({ segments: [...s.segments.filter((x) => x !== id), id] });
    setSelected(id);
  };

  /** Where the dragged figure would land: in the line (before the figure under the pointer) or hidden. */
  const placeAt = (id: SegmentId, x: number, y: number, current: SegmentId[]): SegmentId[] => {
    const others = current.filter((v) => v !== id);
    const tray = trayRef.current?.getBoundingClientRect();
    if (tray && y > tray.top - 6) return others;
    const box = lineRef.current;
    if (!box) return current;
    const at = box.getBoundingClientRect();
    let index = others.length;
    for (let i = 0; i < others.length; i++) {
      const el = box.querySelector<HTMLElement>(`[data-chip="${others[i]}"]`);
      if (!el) continue;
      // Layout positions, not on-screen ones: chips gliding mid-animation shouldn't move the target.
      const left = at.left + el.offsetLeft;
      const top = at.top + el.offsetTop;
      const sameRow = y >= top - 4 && y <= top + el.offsetHeight + 4;
      if (y < top - 4 || (sameRow && x < left + el.offsetWidth / 2)) {
        index = i;
        break;
      }
    }
    return [...others.slice(0, index), id, ...others.slice(index)];
  };

  const press = (e: React.PointerEvent<HTMLElement>, id: SegmentId, from: "line" | "hidden") => {
    if (!editing || e.button !== 0 || (e.target as Element).closest("[data-nodrag]")) return;
    e.preventDefault(); // no text selection while dragging
    const start = { x: e.clientX, y: e.clientY };
    const r = e.currentTarget.getBoundingClientRect();
    const grab = { x: start.x - r.left, y: start.y - r.top };
    let dragging = false;
    let order = [...s.segments];
    const move = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
        dragging = true;
        document.body.style.cursor = "grabbing";
      }
      setDrag({ id, x: ev.clientX - grab.x, y: ev.clientY - grab.y });
      const next = placeAt(id, ev.clientX, ev.clientY, order);
      if (next.join() !== order.join()) {
        order = next;
        setLive(next);
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      document.body.style.cursor = "";
      if (dragging) {
        setStatusLine({ segments: order });
        setLive(null);
        setDrag(null);
        // A figure moved within the line becomes the selected one; one hidden only clears its own selection.
        if (order.includes(id)) setSelected(id);
        else setSelected((cur) => (cur === id ? null : cur));
      } else if (from === "line") setSelected((cur) => (cur === id ? null : id));
      else show(id);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  };

  const chip = (id: SegmentId, place: "line" | "hidden") => (
    <span
      key={id}
      data-chip={place === "line" ? id : undefined}
      data-glide={id}
      onPointerDown={(e) => press(e, id, place)}
      title={place === "hidden" ? `Add ${labelOf(id)}` : undefined}
      className={cn(
        "group/chip relative flex cursor-grab items-center gap-1 rounded-md border border-dashed px-1.5 py-0.5 transition-[background-color,border-color,opacity] duration-150 select-none",
        place === "line" ? "border-border hover:border-foreground/40 hover:bg-muted/50" : "border-border/70 text-muted-foreground hover:bg-muted/50 hover:text-foreground",
        selected === id && place === "line" && "border-solid border-sky-500/70 bg-sky-500/10 hover:border-sky-500/70 hover:bg-sky-500/10",
        drag?.id === id && "opacity-30",
      )}
    >
      {place === "hidden" ? (
        <>
          <Plus className="size-3" />
          {labelOf(id)}
        </>
      ) : (
        <>
          {selected === id && (
            <NudgeButton title="Move left (←)" disabled={s.segments.indexOf(id) <= 0} onClick={() => nudge(id, -1)}>
              <ChevronLeft className="size-3" />
            </NudgeButton>
          )}
          <span className="peer pointer-events-none flex items-center gap-1.5 empty:hidden">
            <PreviewSegment id={id} chat={SAMPLE_CHAT} task={SAMPLE_TASK} preview={preview} />
          </span>
          {/* A figure with nothing to show in the sample (e.g. no command set yet) shows its name. */}
          <span className="hidden text-muted-foreground/80 italic peer-empty:inline">{labelOf(id)}</span>
          {selected === id && (
            <NudgeButton title="Move right (→)" disabled={s.segments.indexOf(id) >= s.segments.length - 1} onClick={() => nudge(id, 1)}>
              <ChevronRight className="size-3" />
            </NudgeButton>
          )}
          <button
            data-nodrag
            onClick={() => hide(id)}
            title={`Hide ${labelOf(id)}`}
            className="absolute -top-1.5 -right-1.5 hidden size-4 items-center justify-center rounded-full border bg-background text-muted-foreground group-hover/chip:flex hover:text-foreground"
          >
            <X className="size-2.5" />
          </button>
        </>
      )}
    </span>
  );

  return (
    // Focus sits on the editor itself while editing, so keys never land on its buttons.
    <div ref={root} tabIndex={-1} className="mb-6 rounded-lg border text-sm outline-none">
      <div className="flex items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
        <span className="flex-1">
          {editing
            ? selected
              ? "← → move it · Delete hides it · Enter or Esc lets go · Tab selects the next"
              : "Drag to reorder · drag down or ✕ to hide · click one (or Tab) to change how it looks"
            : "Sample figures · hover one for its details"}
        </span>
        {editing && !isDefault && (
          <button
            onClick={() => {
              resetStatusLine();
              setSelected(null);
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 transition-colors hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-3" /> Reset
          </button>
        )}
        <button
          onClick={() => {
            setEditing((v) => !v);
            setSelected(null);
            root.current?.focus({ preventScroll: true });
          }}
          className={cn(
            "flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
            editing ? "bg-sky-500/90 text-white hover:bg-sky-500" : "border text-foreground hover:bg-muted",
          )}
        >
          {editing ? "Done" : (
            <>
              <Pencil className="size-3" /> Edit
            </>
          )}
        </button>
      </div>

      <div className={cn("px-3 py-3", !s.visible && "opacity-50")}>
        {/* The line's real width in a chat (the message box is max-w-3xl, the line inset by px-1.5): 756px. */}
        <div className="rounded-md border bg-background px-1.5 py-1.5">
          {editing ? (
            <div
              ref={lineRef}
              className="relative flex min-h-6 flex-wrap items-center gap-1.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
            >
              {line.map((id) => chip(id, "line"))}
              {line.length === 0 && <span className="text-muted-foreground/60 italic">Empty: drag figures up from Hidden</span>}
            </div>
          ) : (
            <StatusLine chat={SAMPLE_CHAT} task={SAMPLE_TASK} preview={preview} />
          )}
        </div>
        {!s.visible && <p className="mt-1.5 text-xs text-muted-foreground">Hidden in chats: turn on "Show the status line" above.</p>}
      </div>

      {editing && (
        <div className="duration-200 animate-in fade-in-0">
          <div ref={trayRef} className="border-t px-3 py-2.5">
            <div className="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Hidden</div>
            <div className="flex min-h-6 flex-wrap items-center gap-1.5 text-[11px]">
              {hidden.map((id) => chip(id, "hidden"))}
              {hidden.length === 0 && <span className="text-xs text-muted-foreground/60 italic">Every figure is shown. Drag one here to hide it.</span>}
            </div>
          </div>
          <div className="border-t">
            {selected ? (
              <Options key={selected} id={selected} s={s} />
            ) : (
              <p className="flex items-center gap-1.5 px-3 py-3 text-xs text-muted-foreground">
                <GripVertical className="size-3.5" /> Click a figure in the line to see what it shows and change how it looks.
              </p>
            )}
          </div>
        </div>
      )}

      {drag &&
        createPortal(
          <div
            style={{ left: drag.x, top: drag.y }}
            className="pointer-events-none fixed z-50 flex scale-105 items-center gap-1.5 rounded-md border border-sky-500/70 bg-popover px-1.5 py-0.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums shadow-lg"
          >
            <PreviewSegment id={drag.id} chat={SAMPLE_CHAT} task={SAMPLE_TASK} preview={preview} />
            {drag.id === "script" && !s.script.command.trim() && labelOf(drag.id)}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** What a figure shows, and its settings. */
function Options({ id, s }: { id: SegmentId; s: StatusLineSettings }) {
  const seg = SEGMENTS.find((x) => x.id === id)!;
  const gauge = (g: "context" | "fiveHour" | "weekly") => (
    <ChoiceRow<GaugeStyle>
      label="Gauge"
      value={s.gauges[g]}
      options={[
        ["bar", "Bar"],
        ["ring", "Ring"],
        ["none", "None"],
      ]}
      onChange={(v) => setStatusLine({ gauges: { ...s.gauges, [g]: v } })}
    />
  );
  const colours = (
    <div className="flex gap-4 px-3 py-2.5">
      <span className="w-32 shrink-0 text-muted-foreground">Colours</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          <span className="text-emerald-400">● under 35%</span>
          <span className="text-yellow-400">● 35%</span>
          <span className="text-orange-400">● 60%</span>
          <span className="text-red-400">● 85%+</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">Like the CLI's status line. With no gauge, the % keeps the colour.</p>
      </div>
    </div>
  );
  let rows: React.ReactNode = null;
  if (id === "context") {
    rows = (
      <>
        <ChoiceRow<ContextFormat>
          label="Shows"
          value={s.contextFormat}
          options={[
            ["both", "% and tokens"],
            ["percent", "%"],
            ["tokens", "Tokens"],
          ]}
          onChange={(v) => setStatusLine({ contextFormat: v })}
        />
        {gauge("context")}
        {colours}
      </>
    );
  } else if (id === "fiveHour" || id === "weekly") {
    rows = (
      <>
        {gauge(id)}
        {colours}
      </>
    );
  } else if (id === "cost") {
    rows = (
      <>
        <ChoiceRow<CostFormat>
          label="Shows"
          value={s.costFormat}
          options={[
            ["session", "Session"],
            ["both", "Session + last turn"],
          ]}
          onChange={(v) => setStatusLine({ costFormat: v })}
        />
        <NumberRow
          label="Warn from"
          prefix="$"
          note="The session's cost turns orange from here. 0 turns it off."
          value={s.costWarn}
          min={0}
          max={1000}
          onChange={(v) => setStatusLine({ costWarn: v })}
        />
      </>
    );
  } else if (id === "script") {
    rows = (
      <>
        <TextRow
          label="Command"
          placeholder="e.g. ~/bin/key-days-left"
          value={s.script.command}
          onSave={(command) => setStatusLine({ script: { ...s.script, command } })}
        />
        <TrialRow command={s.script.command} />
        <NumberRow
          label="Run every"
          suffix="seconds"
          value={s.script.everySec}
          min={10}
          max={86400}
          onChange={(everySec) => setStatusLine({ script: { ...s.script, everySec } })}
        />
        <TextRow
          label="On click"
          placeholder="optional, e.g. update-portkey"
          value={s.script.onClick}
          onSave={(onClick) => setStatusLine({ script: { ...s.script, onClick } })}
        />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Runs in the task's folder through your login shell, at the interval and after each of Claude's turns, and shows the
          first line it prints. ANSI colours work. Like Claude Code's own status line command, it gets JSON on stdin (session,
          model, folder, cost, context), so a script written for that can be reused. On click runs its command in one of the
          task's terminals, e.g. to renew a key. Here it's tried in your home folder.
        </p>
      </>
    );
  } else if (id === "mcp") {
    rows = (
      <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
        Green with a count when every server is connected; otherwise names the one that's down (red) or needs a login (amber).
        In a chat, click it to open /mcp.
      </p>
    );
  }
  return (
    <div className="duration-150 animate-in fade-in-0">
      <div className="px-3 pt-2.5 pb-1">
        <div className="font-medium">{seg.label}</div>
        <p className="text-xs text-muted-foreground">{seg.description}</p>
      </div>
      {rows ? <div className="divide-y">{rows}</div> : <p className="px-3 pb-2.5 text-xs text-muted-foreground">Nothing to set for this one.</p>}
    </div>
  );
}

/** The ‹ › on the selected figure: moves it one place. */
/** What the command prints when run now (or why it failed), with a button to run it again. */
function TrialRow({ command }: { command: string }) {
  const t = useTrial(command);
  if (!command.trim()) return null;
  const r = t.command === command ? t.result : null;
  return (
    <div className="flex min-h-10 items-center gap-3 px-3 py-2 text-xs">
      <span className="w-28 shrink-0 text-muted-foreground">Prints</span>
      <span className="min-w-0 flex-1 truncate font-mono">
        {t.running && !r ? (
          <span className="flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Running…
          </span>
        ) : !r ? null : r.ok ? (
          r.text ? <Ansi text={r.text} /> : <span className="text-amber-400">Nothing: the status line will leave it out</span>
        ) : (
          <span className="text-red-400" title={r.text}>⚠ {r.text}</span>
        )}
      </span>
      {r && <span className="shrink-0 text-muted-foreground/70 tabular-nums">{(r.ms / 1000).toFixed(1)}s</span>}
      <button
        onClick={() => runTrial(command)}
        disabled={t.running}
        className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
      >
        {t.running ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />} Run again
      </button>
    </div>
  );
}

function NudgeButton({ title, disabled, onClick, children }: { title: string; disabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      data-nodrag
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="-my-0.5 flex size-4 items-center justify-center rounded text-sky-300 transition-colors duration-150 animate-in fade-in-0 hover:bg-sky-500/20 disabled:opacity-30"
    >
      {children}
    </button>
  );
}
