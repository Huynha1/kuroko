import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, GripVertical, Loader2, Pencil, Play, Plus, RotateCcw, Sparkles, Trash2, X } from "lucide-react";
import { Ansi, CommandText, PreviewSegment, StatusLine, type StatusLinePreview } from "@/components/chat/StatusLine";
import { daemon, errorText } from "@/lib/daemon";
import { ChoiceRow, NumberRow, TextRow } from "@/components/SettingsList";
import { useGlide } from "@/lib/glide";
import {
  DEFAULT_STATUS_LINE,
  SEGMENTS,
  TEXT_COLORS,
  cmdSegment,
  commandName,
  commandOf,
  newCommand,
  removeCommand,
  resetStatusLine,
  setStatusLine,
  updateCommand,
  useStatusLine,
  type CustomCommand,
  type TextColor,
  type ContextFormat,
  type CostFormat,
  type GaugeSegment,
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
  portkey: { status: "ok", period: "weekly", limit: 346, used: 139.64, resetsAt: inMinutes(5 * 24 * 60), periodStart: inMinutes(-2 * 24 * 60), points: [], at: new Date().toISOString() },
  mcp: [
    { name: "github", status: "connected", error: null, scope: "user", target: null, tools: 12 },
    { name: "context7", status: "connected", error: null, scope: "user", target: null, tools: 2 },
    { name: "vercel", status: "connected", error: null, scope: "plugin", target: null, tools: 9 },
  ],
  scripts: {},
  dev: [{ pid: 1, ports: [5173], command: "node", terminal: { session: "sample", name: "Terminal" }, since: inMinutes(-12) }],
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
    prsKnown: true,
    leftOut: [],
  },
});

// ── The custom command, tried for real ──────────────────────────────────────
// Settings runs your command (in your home folder) and shows what it prints, or why it
// failed, both in the preview and under the command. (It used to show sample output,
// which looked fine whatever the command did.)
// One run per command text, shared by the preview and each command's "Prints" row.
type TrialResult = { text: string; ok: boolean; ms: number };
type Trial = { running: boolean; result: TrialResult | null };
const trials = new Map<string, Trial>();
let trialsVersion = 0;
const trialListeners = new Set<() => void>();
const setTrial = (command: string, t: Trial) => {
  trials.set(command, t);
  trialsVersion++;
  trialListeners.forEach((l) => l());
};
function runTrial(command: string) {
  if (!command.trim()) return;
  setTrial(command, { running: true, result: trials.get(command)?.result ?? null });
  const started = Date.now();
  const input = { session_id: "settings", cwd: "~", model: { id: null, display_name: null }, workspace: { current_dir: "~", project_dir: "~" }, cost: { total_cost_usd: 0 }, context_window: {} };
  void daemon
    .runScript(null, command, input)
    .catch((err) => ({ text: errorText(err), ok: false }))
    .then((r) => setTrial(command, { running: false, result: { ...r, ms: Date.now() - started } }));
}
/** Each command's latest run here (run once when first seen). */
function useTrials(commands: string[]): Map<string, Trial> {
  useSyncExternalStore(
    (l) => (trialListeners.add(l), () => void trialListeners.delete(l)),
    () => trialsVersion,
  );
  const key = commands.join("\n");
  useEffect(() => {
    for (const c of commands) if (c.trim() && !trials.has(c)) runTrial(c);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return trials;
}

const builtinLabel = (id: SegmentId) => SEGMENTS.find((x) => x.id === id)?.label ?? id;

/**
 * Settings → Status line: the line itself, edited in place. Edit turns each
 * figure into a chip: drag to reorder, drag down (or ✕) to hide, drag or click
 * one from "Hidden" to add it, click one to set how it looks. Dragging uses
 * pointer events (the webview's file-drop handling blocks HTML drag and drop).
 */
export function StatusLineEditor() {
  const s = useStatusLine();
  const [sample] = useState(samplePreview);
  const labelOf = (id: SegmentId) => {
    const c = commandOf(s, id);
    return c ? commandName(c) : builtinLabel(id);
  };
  const tried = useTrials(s.commands.map((c) => c.command));
  // Your commands' real first lines in the preview (or their errors), once they've run.
  const scripts = s.commands.map((c) => {
    const r = tried.get(c.command)?.result;
    return [c.id, !r ? "\u001b[2m…\u001b[0m" : r.ok ? r.text || "\u001b[2m(prints nothing)\u001b[0m" : `\u001b[31m⚠ ${r.text}\u001b[0m`] as const;
  });
  const scriptsKey = JSON.stringify(scripts);
  const preview = useMemo<StatusLinePreview>(() => ({ ...sample, scripts: Object.fromEntries(scripts) }), [sample, scriptsKey]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const hidden = [...SEGMENTS.map((x) => x.id), ...s.commands.map((c) => cmdSegment(c.id))].filter((id) => !line.includes(id));
  /** A new command, straight into the line and selected, ready to set up. */
  const addCommand = () => {
    const c = newCommand();
    setStatusLine({ commands: [...s.commands, c], segments: [...s.segments, cmdSegment(c.id)] });
    setSelected(cmdSegment(c.id));
  };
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
            // Bigger than it looks: an invisible 4px margin round the circle also catches the click.
            className="absolute -top-2 -right-2 z-10 hidden size-5 items-center justify-center rounded-full border bg-background text-muted-foreground group-hover/chip:flex before:absolute before:-inset-1 before:content-[''] hover:bg-muted hover:text-foreground"
          >
            <X className="size-3" />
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
              <button
                onClick={addCommand}
                title="Your own command: shows what it prints, e.g. how long an API key has left"
                className="flex items-center gap-1 rounded-md border border-dashed border-sky-500/50 px-1.5 py-0.5 text-sky-400 transition-colors hover:bg-sky-500/10"
              >
                <Plus className="size-3" /> New command
              </button>
            </div>
          </div>
          <div className="border-t">
            {selected ? (
              <Options key={selected} id={selected} s={s} onRemoved={() => setSelected(null)} />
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
            {drag.id.startsWith("cmd:") && !commandOf(s, drag.id)?.command.trim() && labelOf(drag.id)}
          </div>,
          document.body,
        )}
    </div>
  );
}

/** What a figure shows, and its settings. */
function Options({ id, s, onRemoved }: { id: SegmentId; s: StatusLineSettings; onRemoved: () => void }) {
  const cmd = commandOf(s, id);
  if (cmd) return <CommandOptions cmd={cmd} onRemoved={onRemoved} />;
  const seg = SEGMENTS.find((x) => x.id === id);
  if (!seg) return null;
  const gauge = (g: GaugeSegment) => (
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
        <NumberRow
          label="Compact button"
          prefix="from"
          suffix="% full"
          note="Shows a Compact button beside the model once the context is this full: it tells Claude to compact the conversation (/compact). 0 shows it always; over 100, never."
          value={s.compactButtonAt}
          min={0}
          max={101}
          onChange={(v) => setStatusLine({ compactButtonAt: v })}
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
        <div className="flex gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 text-muted-foreground">Pace</span>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            The gauge's tick marks how much of the window has gone by. An amber arrow shows when you're using it faster than that; hover it for when it runs out at that rate.
          </p>
        </div>
      </>
    );
  } else if (id === "portkey") {
    rows = (
      <>
        {gauge("portkey")}
        <div className="flex gap-4 px-3 py-2.5">
          <span className="w-32 shrink-0 text-muted-foreground">Pace</span>
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">
            An amber arrow shows when you're spending faster than the week or month is going by. Hover it for when the budget runs out at that rate.
          </p>
        </div>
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

/** What the command prints when run now (or why it failed), with a button to run it again. */
function TrialRow({ command }: { command: string }) {
  const t = useTrials([command]).get(command);
  if (!command.trim()) return null;
  const r = t?.result ?? null;
  return (
    <div className="flex min-h-10 items-center gap-3 px-3 py-2 text-xs">
      <span className="w-28 shrink-0 text-muted-foreground">Prints</span>
      <span className="min-w-0 flex-1 truncate font-mono">
        {t?.running && !r ? (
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
        disabled={t?.running}
        className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
      >
        {t?.running ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />} Run again
      </button>
    </div>
  );
}

/** One of your commands: describe it for Claude to write, or set it up by hand. */
function CommandOptions({ cmd, onRemoved }: { cmd: CustomCommand; onRemoved: () => void }) {
  const set = (change: Partial<CustomCommand>) => updateCommand(cmd.id, change);
  const last = useTrials([cmd.command]).get(cmd.command)?.result;
  const sampleText = last?.ok ? last.text : cmd.command.trim() ? "…" : "";
  return (
    <div className="duration-150 animate-in fade-in-0">
      <div className="flex items-start gap-2 px-3 pt-2.5 pb-1">
        <div className="min-w-0 flex-1">
          <div className="font-medium">{commandName(cmd)}</div>
          <p className="text-xs text-muted-foreground">Your own command: the status line shows its label and the first line it prints.</p>
        </div>
        <button
          onClick={() => {
            removeCommand(cmd.id);
            onRemoved();
          }}
          title="Delete this command"
          className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-red-500/10 px-2 text-xs text-red-400 transition-colors hover:bg-red-500/20 hover:text-red-300"
        >
          <Trash2 className="size-3" /> Delete
        </button>
      </div>
      <div className="divide-y">
        <DescribeRow cmd={cmd} onFill={set} />
        <TextRow label="Name" placeholder="e.g. Battery" value={cmd.name} onSave={(name) => set({ name })} />
        <div className="flex items-center gap-4 px-3 py-2">
          <span className="w-32 shrink-0 text-muted-foreground">Label</span>
          <LabelInput value={cmd.label} onSave={(label) => set({ label })} />
          <ColorPicker value={cmd.labelColor} onChange={(labelColor) => set({ labelColor })} />
        </div>
        <TextRow label="Command" placeholder="e.g. ~/bin/key-days-left" value={cmd.command} onSave={(command) => set({ command })} />
        <div className="flex items-center gap-4 px-3 py-2">
          <span className="w-32 shrink-0 text-muted-foreground">Text colour</span>
          <ColorPicker value={cmd.color} onChange={(color) => set({ color })} />
          {(cmd.label.trim() || cmd.command.trim()) && (
            <span className="ml-auto rounded-md border bg-background px-2 py-0.5 text-[11px] text-muted-foreground tabular-nums">
              <CommandText cmd={cmd} text={sampleText} />
            </span>
          )}
        </div>
        <TrialRow command={cmd.command} />
        <NumberRow label="Run every" suffix="seconds" value={cmd.everySec} min={10} max={86400} onChange={(everySec) => set({ everySec })} />
        <TextRow label="On click" placeholder="optional, e.g. open -a 'Activity Monitor'" value={cmd.onClick} onSave={(onClick) => set({ onClick })} />
        <p className="px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
          Runs in the task's folder through your login shell, at the interval and after each of Claude's turns, and shows the
          first line it prints after the label. ANSI colours in its output win over the text colour. Like Claude Code's own
          status line command, it gets JSON on stdin (session, model, folder, cost, context), so a script written for that can
          be reused. On click runs its command in one of the task's terminals, e.g. to renew a key. Here it's tried in your
          home folder.
        </p>
      </div>
    </div>
  );
}

/** "Describe it": Claude writes the command, label and on-click from what you ask (it can look in your home folder). */
function DescribeRow({ cmd, onFill }: { cmd: CustomCommand; onFill: (c: Partial<CustomCommand>) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const ask = () => {
    const request = text.trim();
    if (!request || busy) return;
    setBusy(true);
    setNote(null);
    const last = trials.get(cmd.command)?.result;
    const current = cmd.command.trim()
      ? { name: cmd.name, label: cmd.label, labelColor: cmd.labelColor, color: cmd.color, command: cmd.command, everySec: cmd.everySec, onClick: cmd.onClick, lastOutput: last ? (last.ok ? last.text : `failed: ${last.text}`) : undefined }
      : null;
    daemon
      .suggestScript(request, current)
      .then((r) => {
        const { note: why, ...fields } = r;
        onFill({ ...fields, labelColor: fields.labelColor as TextColor, color: fields.color as TextColor });
        setText("");
        setNote({ text: why || "Filled in below. Check what it prints.", error: false });
      })
      .catch((err) => setNote({ text: errorText(err), error: true }))
      .finally(() => setBusy(false));
  };
  return (
    <div className="px-3 py-2.5">
      <div className="flex items-start gap-2">
        <Sparkles className="mt-1.5 size-3.5 shrink-0 text-violet-400" />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              ask();
            }
          }}
          rows={2}
          disabled={busy}
          placeholder={
            cmd.command.trim()
              ? "Describe a change, e.g. “show it as PK 7 days left, PK in yellow” or “it fails, fix it”"
              : "Describe what to show, e.g. “battery percentage, labelled ⚡ in yellow; clicking opens Activity Monitor”"
          }
          className="min-h-12 flex-1 resize-none rounded-md border bg-background px-2 py-1.5 text-xs outline-none placeholder:text-muted-foreground/70 focus:border-violet-400/60 disabled:opacity-60"
        />
        <button
          onClick={ask}
          disabled={busy || !text.trim()}
          className="flex h-7 shrink-0 items-center gap-1 rounded-md bg-violet-500/90 px-2.5 text-xs text-white transition-colors hover:bg-violet-500 disabled:opacity-40"
        >
          {busy ? <Loader2 className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
          {busy ? "Writing…" : cmd.command.trim() ? "Change" : "Write it"}
        </button>
      </div>
      {(busy || note) && (
        <p className={cn("mt-1.5 pl-5.5 text-xs", note?.error ? "text-red-400" : "text-muted-foreground")}>
          {busy ? "Claude is looking at your scripts and writing the command…" : note?.text}
        </p>
      )}
    </div>
  );
}

/** The label typed in place: saved as you type, it's short. */
function LabelInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  return (
    <input
      value={value}
      maxLength={12}
      onChange={(e) => onSave(e.target.value)}
      placeholder="e.g. PK"
      className="h-7 w-24 rounded-md border bg-background px-2 text-xs outline-none focus:border-sky-500/60"
    />
  );
}

/** A row of colour dots; Default follows the status line's own grey. */
function ColorPicker({ value, onChange }: { value: TextColor; onChange: (c: TextColor) => void }) {
  return (
    <div className="flex items-center gap-1">
      {(Object.keys(TEXT_COLORS) as TextColor[]).map((c) => (
        <button
          key={c}
          type="button"
          title={TEXT_COLORS[c].label}
          aria-label={TEXT_COLORS[c].label}
          onClick={() => onChange(c)}
          className={cn(
            "flex size-5 items-center justify-center rounded-full border transition-transform hover:scale-110",
            value === c ? "border-foreground/70 ring-2 ring-foreground/20" : "border-transparent",
          )}
        >
          <span
            className={cn("size-3 rounded-full", c === "default" && "border border-muted-foreground/60 bg-transparent")}
            style={{ backgroundColor: TEXT_COLORS[c].hex ?? undefined }}
          />
        </button>
      ))}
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
