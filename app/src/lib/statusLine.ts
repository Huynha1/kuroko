// The status line under each chat: which segments it shows, in what order,
// their formats and warning levels. Kept in this browser's storage, like the
// app's other view preferences; every chat updates when it changes.

import { onSavedElsewhere } from "@/lib/savedElsewhere";
import { useSyncExternalStore } from "react";
import type { PlanLimits, PortkeyBudget, PortkeyGateway } from "@/types";

export type BuiltinSegment = "context" | "fiveHour" | "weekly" | "portkey" | "portkeyKey" | "cost" | "tokens" | "cache" | "time" | "turns" | "branch" | "changes" | "prs" | "mcp" | "dev";
/** A built-in figure, or one of your commands ("cmd:" and its id). */
export type SegmentId = BuiltinSegment | `cmd:${string}`;

export const cmdSegment = (id: string): SegmentId => `cmd:${id}`;
/** The command a segment shows, if it's one of yours. */
export function commandOf(s: Pick<StatusLineSettings, "commands">, id: SegmentId): CustomCommand | null {
  return id.startsWith("cmd:") ? (s.commands.find((c) => c.id === id.slice(4)) ?? null) : null;
}

export const SEGMENTS: { id: BuiltinSegment; label: string; description: string }[] = [
  { id: "context", label: "Context", description: "How full the context window is, with a small bar" },
  { id: "fiveHour", label: "5-hour limit", description: "Your Claude plan's 5-hour window: how much is used, when it resets, and whether you're on pace" },
  { id: "weekly", label: "Weekly limit", description: "Your Claude plan's weekly limit (all models): when it resets, and whether you're on pace" },
  { id: "portkey", label: "Portkey budget", description: "Your Portkey spend limit, weekly or monthly (when Claude Code goes through Portkey): spent of the cap, when it resets, and whether you're on pace" },
  { id: "portkeyKey", label: "Portkey key", description: "The gateway in use and when its key expires (e.g. \"Main · key expires in 29 days\"), or that the key was changed outside Kuroko; click for Settings → Gateway" },
  { id: "cost", label: "Cost", description: "Estimated cost of this Claude session (list prices)" },
  { id: "tokens", label: "Tokens", description: "Tokens in (including cache) and out, this session" },
  { id: "cache", label: "Cache", description: "Cache reads and writes, this session" },
  { id: "time", label: "Time", description: "Time Claude spent working in this chat" },
  { id: "turns", label: "Turns", description: "Messages Claude has answered in this chat" },
  { id: "branch", label: "Branch", description: "The branch being worked on now, in each of the task's repos" },
  { id: "prs", label: "Pull requests", description: "The current branch's pull request and any others still open; click one to open it" },
  { id: "changes", label: "Changes", description: "Files changed in the task's repos, with lines added and removed" },
  { id: "dev", label: "Dev server", description: "The task's dev servers (anything listening on a local port from its folder, in a terminal or the background): click to open one in the side panel, show its terminal, or stop it" },
  { id: "mcp", label: "MCP servers", description: "Whether this chat's MCP servers are working: names the one that's down or needs a login; click for /mcp" },
];

export type ContextFormat = "percent" | "tokens" | "both";

/** How a filling segment draws its level: a small bar, a ring, or nothing (just the numbers). */
export type GaugeStyle = "bar" | "ring" | "none";
/** The segments that have a gauge. */
export type GaugeSegment = "context" | "fiveHour" | "weekly" | "portkey";
export const GAUGE_SEGMENTS: { id: GaugeSegment; label: string }[] = [
  { id: "context", label: "Context" },
  { id: "fiveHour", label: "5-hour limit" },
  { id: "weekly", label: "Weekly limit" },
  { id: "portkey", label: "Portkey budget" },
];
export type CostFormat = "session" | "both";

export interface StatusLineSettings {
  /** Show the status line at all. */
  visible: boolean;
  /** Shown segments, in order. */
  segments: SegmentId[];
  contextFormat: ContextFormat;
  costFormat: CostFormat;
  /** Session cost turns amber at this many dollars; 0 = never. */
  costWarn: number;
  /** Bar, ring or nothing, per gauge segment. */
  gauges: Record<GaugeSegment, GaugeStyle>;
  /** Your own commands, each a figure of its own ("cmd:<id>" in segments). */
  commands: CustomCommand[];
  /** The chat's Compact button shows once the context is this full (%): 0 always, over 100 never. */
  compactButtonAt: number;
}

/** Colours for a command's label and text. */
export const TEXT_COLORS = {
  default: { label: "Default", hex: null },
  gray: { label: "Gray", hex: "#a1a1aa" },
  red: { label: "Red", hex: "#f87171" },
  orange: { label: "Orange", hex: "#fb923c" },
  yellow: { label: "Yellow", hex: "#facc15" },
  green: { label: "Green", hex: "#34d399" },
  teal: { label: "Teal", hex: "#2dd4bf" },
  blue: { label: "Blue", hex: "#60a5fa" },
  purple: { label: "Purple", hex: "#c084fc" },
  pink: { label: "Pink", hex: "#f472b6" },
} as const;
export type TextColor = keyof typeof TEXT_COLORS;
export const textColor = (c: string | undefined): string | undefined => TEXT_COLORS[c as TextColor]?.hex ?? undefined;

export interface CustomCommand {
  id: string;
  /** What it is, in Settings (e.g. "Portkey key"). */
  name: string;
  /** Shown before the output, e.g. "PK". */
  label: string;
  labelColor: TextColor;
  /** The output's colour, where the command doesn't colour it itself (ANSI). */
  color: TextColor;
  /** Shell command; its first line of output is shown (ANSI colours work). Empty: the figure shows nothing. */
  command: string;
  /** Run again every this many seconds (and after each turn). */
  everySec: number;
  /** Optional: clicking the figure runs this in one of the task's terminals (e.g. renewing a key). */
  onClick: string;
}

export function newCommand(change: Partial<CustomCommand> = {}): CustomCommand {
  return { id: Math.random().toString(36).slice(2, 8), name: "", label: "", labelColor: "default", color: "default", command: "", everySec: 300, onClick: "", ...change };
}

/** A command never set up: no name, label, command or click action, and the default colours. */
export function isBlankCommand(c: CustomCommand): boolean {
  return !c.name.trim() && !c.label.trim() && !c.command.trim() && !c.onClick.trim() && c.labelColor === "default" && c.color === "default";
}

/**
 * Blank commands are only kept while they're in the line: "New command" adds one there to
 * set up, and hiding it untouched throws it away instead of leaving a "New command" in Hidden.
 */
function dropBlankHidden<T extends Pick<StatusLineSettings, "commands" | "segments">>(s: T): T {
  const keep = s.commands.filter((c) => !isBlankCommand(c) || s.segments.includes(cmdSegment(c.id)));
  return keep.length === s.commands.length ? s : { ...s, commands: keep };
}

/** What a command is called in Settings. */
export const commandName = (c: CustomCommand) => c.name.trim() || c.label.trim() || "New command";

export const DEFAULT_STATUS_LINE: StatusLineSettings = {
  visible: true,
  // The task's git state lives in the strip under the chat; Changes, Branch and Pull
  // requests can still be switched on here.
  segments: ["context", "dev", "fiveHour", "weekly", "portkey", "portkeyKey", "cost", "tokens", "time", "mcp"],
  contextFormat: "both",
  costFormat: "session",
  costWarn: 5,
  gauges: { context: "bar", fiveHour: "bar", weekly: "bar", portkey: "none" },
  commands: [],
  compactButtonAt: 64,
};

/** Every segment the saved settings knew about, so segments added later show up by default. */
const KNOWN_KEY = "statusLine.known";

const KEY = "statusLine";
const listeners = new Set<() => void>();
let current = load();

function load(): StatusLineSettings {
  try {
    return parseStatusLine(localStorage.getItem(KEY), localStorage.getItem(KNOWN_KEY));
  } catch {
    return DEFAULT_STATUS_LINE;
  }
}
onSavedElsewhere([KEY], () => {
  current = load();
  listeners.forEach((l) => l());
});

/**
 * Saved settings as stored (`saved`), brought up to date: an old single command becomes the
 * first of your commands, figures that no longer exist go, and figures added since they were
 * saved (not in `known`, what that version knew about) are switched on after Context.
 */
/** A key-renewal script Kuroko no longer runs (it manages Portkey keys itself). */
export const RENEW_SCRIPT = /\bupdate-portkey\b/;

export function parseStatusLine(raw: string | null, knownRaw: string | null): StatusLineSettings {
  try {
    const saved = JSON.parse(raw ?? "null") as (Partial<StatusLineSettings> & { script?: { command?: string; everySec?: number; onClick?: string } }) | null;
    if (!saved) return DEFAULT_STATUS_LINE;
    // Before there could be several: one "script", now the first of your commands.
    let commands = (saved.commands ?? []).map((c) => newCommand(c));
    let savedSegments = (saved.segments ?? DEFAULT_STATUS_LINE.segments) as string[];
    if (!saved.commands) {
      const old = saved.script;
      if (old?.command?.trim()) {
        const c = newCommand({ name: "Custom command", command: old.command, everySec: old.everySec ?? 300, onClick: old.onClick ?? "" });
        commands = [c];
        savedSegments = savedSegments.map((x) => (x === "script" ? cmdSegment(c.id) : x));
      }
    }
    delete saved.script;
    // A command whose click ran update-portkey (a key-renewal script that knows nothing of
    // Kuroko's gateways and swapped in a key that can't read the budget): Kuroko keeps the keys
    // now, so that figure becomes the built-in Portkey key one, and the click is dropped.
    const renewing = commands.filter((c) => RENEW_SCRIPT.test(c.onClick));
    if (renewing.length) {
      commands = commands.map((c) => (RENEW_SCRIPT.test(c.onClick) ? { ...c, onClick: "" } : c));
      const ids = new Set(renewing.map((c) => cmdSegment(c.id) as string));
      const at = savedSegments.findIndex((x) => ids.has(x));
      savedSegments = savedSegments.filter((x) => !ids.has(x));
      if (!savedSegments.includes("portkeyKey")) savedSegments.splice(Math.max(0, at), 0, "portkeyKey");
    }
    const known = new Set<string>([...SEGMENTS.map((s) => s.id), ...commands.map((c) => cmdSegment(c.id))]);
    const seen = new Set(JSON.parse(knownRaw ?? "null") ?? ["context", "cost", "tokens", "cache", "time", "turns", "model", "branch"]);
    const segments = savedSegments.filter((s): s is SegmentId => known.has(s));
    // New default segments go in after the context one.
    const added = DEFAULT_STATUS_LINE.segments.filter((s) => !seen.has(s) && !segments.includes(s));
    const at = segments[0] === "context" ? 1 : 0;
    const merged = [...segments.slice(0, at), ...added, ...segments.slice(at)];
    return dropBlankHidden({
      ...DEFAULT_STATUS_LINE,
      ...saved,
      gauges: { ...DEFAULT_STATUS_LINE.gauges, ...saved.gauges },
      commands,
      segments: merged,
    });
  } catch {
    return DEFAULT_STATUS_LINE;
  }
}

export function setStatusLine(change: Partial<StatusLineSettings>) {
  current = dropBlankHidden({ ...current, ...change });
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
    localStorage.setItem(KNOWN_KEY, JSON.stringify(SEGMENTS.map((s) => s.id)));
  } catch {
    // Not saved; still applies until the app restarts.
  }
  for (const l of listeners) l();
}

/** Back to the defaults; your commands are kept (hidden), so their setup isn't lost. */
export function resetStatusLine() {
  setStatusLine({ ...DEFAULT_STATUS_LINE, commands: current.commands });
}

/** Changes one of your commands. */
export function updateCommand(id: string, change: Partial<CustomCommand>) {
  setStatusLine({ commands: current.commands.map((c) => (c.id === id ? { ...c, ...change } : c)) });
}

/** Deletes one of your commands (and its figure). */
export function removeCommand(id: string) {
  setStatusLine({ commands: current.commands.filter((c) => c.id !== id), segments: current.segments.filter((x) => x !== cmdSegment(id)) });
}

export function useStatusLine(): StatusLineSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

// ── The plan's limits (account-wide; fed from the daemon's snapshots) ───────

let limits: PlanLimits | null = null;
const limitListeners = new Set<() => void>();

export function setPlanLimits(next: PlanLimits | null) {
  if (JSON.stringify(next) === JSON.stringify(limits)) return;
  limits = next;
  for (const l of limitListeners) l();
}

export function usePlanLimits(): PlanLimits | null {
  return useSyncExternalStore(
    (l) => {
      limitListeners.add(l);
      return () => limitListeners.delete(l);
    },
    () => limits,
  );
}

// ── Colours ─────────────────────────────────────────────────────────────────

/** How full a bar is, as a colour: green, yellow from 35%, orange from 60%, red from 85% (like the CLI's status line). */
export function levelColor(percent: number): { text: string; bar: string } {
  if (percent >= 85) return { text: "text-red-400", bar: "bg-red-400" };
  if (percent >= 60) return { text: "text-orange-400", bar: "bg-orange-400" };
  if (percent >= 35) return { text: "text-yellow-400", bar: "bg-yellow-400" };
  return { text: "text-emerald-400", bar: "bg-emerald-400" };
}

// ── The Portkey gateways (Settings → Claude & chats), from the daemon's snapshots ──

/** The gateways, and Claude Code's gateway address when it isn't one of them yet. */
let gateways: { list: PortkeyGateway[]; toAdd: string | null } = { list: [], toAdd: null };
const gatewayListeners = new Set<() => void>();

export function setPortkeyGateways(list: PortkeyGateway[], toAdd: string | null) {
  const next = { list, toAdd };
  if (JSON.stringify(next) === JSON.stringify(gateways)) return;
  gateways = next;
  for (const l of gatewayListeners) l();
}

export function usePortkeyGateways(): { list: PortkeyGateway[]; toAdd: string | null } {
  return useSyncExternalStore(
    (l) => {
      gatewayListeners.add(l);
      return () => gatewayListeners.delete(l);
    },
    () => gateways,
  );
}

/** "this week" / "this month". */
export function periodWord(b: PortkeyBudget): string {
  return b.period === "monthly" ? "this month" : b.period === "weekly" ? "this week" : "this period";
}

// ── Portkey's budget (fed from the daemon's snapshots) ─────────────────────────

let portkey: PortkeyBudget | null = null;
const portkeyListeners = new Set<() => void>();

export function setPortkeyBudget(next: PortkeyBudget | null) {
  if (JSON.stringify(next) === JSON.stringify(portkey)) return;
  portkey = next;
  for (const l of portkeyListeners) l();
}

export function usePortkeyBudget(): PortkeyBudget | null {
  return useSyncExternalStore(
    (l) => {
      portkeyListeners.add(l);
      return () => portkeyListeners.delete(l);
    },
    () => portkey,
  );
}

/** A budget's colour: amber from 80% used, red from 90%. */
export function budgetColor(percent: number): { text: string; bar: string } {
  if (percent >= 90) return { text: "text-red-400", bar: "bg-red-400" };
  if (percent >= 80) return { text: "text-amber-400", bar: "bg-amber-400" };
  return { text: "text-emerald-400", bar: "bg-emerald-400" };
}

// ── Formatting ──────────────────────────────────────────────────────────────

/** Time left until `iso`: "3d", "4h", "45m", "<1m"; null if past or unknown. */
export function formatCountdown(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const left = (new Date(iso).getTime() - now) / 1000;
  if (!(left > 0)) return null;
  if (left >= 86400) return `${Math.floor(left / 86400)}d`;
  if (left >= 3600) return `${Math.floor(left / 3600)}h`;
  if (left >= 60) return `${Math.floor(left / 60)}m`;
  return "<1m";
}

/** 950, 12.3k, 450k, 1.2M */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 100_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** $0.004, $0.42, $12.30 */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

/** 8s, 4m 12s, 1h 05m */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}
