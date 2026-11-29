// The status line under each chat: which segments it shows, in what order,
// their formats and warning levels. Kept in this browser's storage, like the
// app's other view preferences; every chat updates when it changes.

import { useSyncExternalStore } from "react";
import type { PlanLimits } from "@/types";

export type SegmentId = "context" | "fiveHour" | "weekly" | "cost" | "tokens" | "cache" | "time" | "turns" | "branch" | "changes" | "prs" | "script" | "mcp";

export const SEGMENTS: { id: SegmentId; label: string; description: string }[] = [
  { id: "context", label: "Context", description: "How full the context window is, with a small bar" },
  { id: "fiveHour", label: "5-hour limit", description: "Your Claude plan's 5-hour window: how much is used, and when it resets" },
  { id: "weekly", label: "Weekly limit", description: "Your Claude plan's weekly limit (all models), and when it resets" },
  { id: "cost", label: "Cost", description: "Estimated cost of this Claude session (list prices)" },
  { id: "tokens", label: "Tokens", description: "Tokens in (including cache) and out, this session" },
  { id: "cache", label: "Cache", description: "Cache reads and writes, this session" },
  { id: "time", label: "Time", description: "Time Claude spent working in this chat" },
  { id: "turns", label: "Turns", description: "Messages Claude has answered in this chat" },
  { id: "branch", label: "Branch", description: "The branch being worked on now, in each of the task's repos" },
  { id: "prs", label: "Pull requests", description: "The current branch's pull request and any others still open; click one to open it" },
  { id: "changes", label: "Changes", description: "Files changed in the task's repos, with lines added and removed" },
  { id: "mcp", label: "MCP servers", description: "Whether this chat's MCP servers are working: names the one that's down or needs a login; click for /mcp" },
  { id: "script", label: "Custom command", description: "The first line your own command prints (set it up below), e.g. how long an API key has left" },
];

export type ContextFormat = "percent" | "tokens" | "both";

/** How a filling segment draws its level: a small bar, a ring, or nothing (just the numbers). */
export type GaugeStyle = "bar" | "ring" | "none";
/** The segments that have a gauge. */
export type GaugeSegment = "context" | "fiveHour" | "weekly";
export const GAUGE_SEGMENTS: { id: GaugeSegment; label: string }[] = [
  { id: "context", label: "Context" },
  { id: "fiveHour", label: "5-hour limit" },
  { id: "weekly", label: "Weekly limit" },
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
  /** The custom command segment. */
  script: ScriptSettings;
}

export interface ScriptSettings {
  /** Shell command; its first line of output is shown (ANSI colours work). Empty: the segment shows nothing. */
  command: string;
  /** Run again every this many seconds (and after each turn). */
  everySec: number;
  /** Optional: clicking the segment runs this in one of the task's terminals (e.g. renewing a key). */
  onClick: string;
}

export const DEFAULT_STATUS_LINE: StatusLineSettings = {
  visible: true,
  // The task's git state lives in the strip under the chat; Changes, Branch and Pull
  // requests can still be switched on here.
  segments: ["context", "fiveHour", "weekly", "cost", "tokens", "time", "mcp"],
  contextFormat: "both",
  costFormat: "session",
  costWarn: 5,
  gauges: { context: "bar", fiveHour: "bar", weekly: "bar" },
  script: { command: "", everySec: 300, onClick: "" },
};

/** Every segment the saved settings knew about, so segments added later show up by default. */
const KNOWN_KEY = "statusLine.known";

const KEY = "statusLine";
const listeners = new Set<() => void>();
let current = load();

function load(): StatusLineSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<StatusLineSettings> | null;
    if (!saved) return DEFAULT_STATUS_LINE;
    const known = new Set(SEGMENTS.map((s) => s.id));
    const seen = new Set(JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "null") ?? ["context", "cost", "tokens", "cache", "time", "turns", "model", "branch"]);
    const segments = (saved.segments ?? DEFAULT_STATUS_LINE.segments).filter((s) => known.has(s));
    // New default segments go in after the context one.
    const added = DEFAULT_STATUS_LINE.segments.filter((s) => !seen.has(s) && !segments.includes(s));
    const at = segments[0] === "context" ? 1 : 0;
    const merged = [...segments.slice(0, at), ...added, ...segments.slice(at)];
    return {
      ...DEFAULT_STATUS_LINE,
      ...saved,
      gauges: { ...DEFAULT_STATUS_LINE.gauges, ...saved.gauges },
      script: { ...DEFAULT_STATUS_LINE.script, ...saved.script },
      segments: merged,
    };
  } catch {
    return DEFAULT_STATUS_LINE;
  }
}

export function setStatusLine(change: Partial<StatusLineSettings>) {
  current = { ...current, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
    localStorage.setItem(KNOWN_KEY, JSON.stringify(SEGMENTS.map((s) => s.id)));
  } catch {
    // Not saved; still applies until the app restarts.
  }
  for (const l of listeners) l();
}

export function resetStatusLine() {
  setStatusLine(DEFAULT_STATUS_LINE);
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
