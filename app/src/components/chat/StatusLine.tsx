import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  formatCost,
  formatCountdown,
  formatDuration,
  formatTokens,
  levelColor,
  usePlanLimits,
  useStatusLine,
  type GaugeStyle,
  type SegmentId,
  type StatusLineSettings,
} from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import type { Chat, ChatUsage, LimitWindow, PlanLimits, Task } from "@/types";

/** Opens Settings at the status line section (handled in App.tsx). */
export function openStatusLineSettings() {
  window.dispatchEvent(new CustomEvent("ao:settings", { detail: "statusline" }));
}

/**
 * The line under the message box: context used, the plan's 5-hour and weekly
 * limits, cost, tokens, time and more. Chat figures come from the usage the
 * daemon stores at the end of each turn; the limits are account-wide. Which
 * segments show, and their formats, are set in Settings → Status line (or
 * right-click here).
 */
export function StatusLine({ chat, task }: { chat: Chat; task: Task }) {
  const settings = useStatusLine();
  const limits = usePlanLimits();
  const now = useMinuteClock();
  if (!settings.visible) return null;
  const shown = settings.segments
    .map((id) => ({ id, node: segment(id, chat.usage, limits, task, settings, now) }))
    .filter((s): s is { id: SegmentId; node: ReactNode } => s.node != null);

  return (
    <div
      onContextMenu={(e) => {
        e.preventDefault();
        openStatusLineSettings();
      }}
      // No gear button: even hidden it took the room that keeps the line beside the pickers.
      title="Right-click to customise the status line"
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
    >
      {!shown.length && <span className="text-muted-foreground/60">No usage yet</span>}
      {shown.map((s) => (
        <Fragment key={s.id}>{s.node}</Fragment>
      ))}
    </div>
  );
}

/** Re-renders every minute, so reset countdowns stay current. */
function useMinuteClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

function segment(
  id: SegmentId,
  u: ChatUsage | null,
  limits: PlanLimits | null,
  task: Task,
  s: StatusLineSettings,
  now: number,
): ReactNode {
  switch (id) {
    case "branch":
      return task.branch ? <span title="The task's branch">{task.branch}</span> : null;
    case "fiveHour":
      return limits?.fiveHour ? <Limit label="5h" name="5-hour limit" w={limits.fiveHour} plan={limits.plan} now={now} gauge={s.gauges.fiveHour} /> : null;
    case "weekly":
      return limits?.weekly ? <Limit label="wk" name="Weekly limit (all models)" w={limits.weekly} plan={limits.plan} now={now} gauge={s.gauges.weekly} /> : null;
  }
  if (!u) return null;
  switch (id) {
    case "context":
      return <Context u={u} s={s} />;
    case "cost": {
      const warn = s.costWarn > 0 && u.costUsd >= s.costWarn;
      return (
        <span
          className={cn(warn && "text-orange-400")}
          title={`This session: ${formatCost(u.costUsd)}\nLast turn: ${formatCost(u.turnCostUsd)}\nAn estimate at API list prices. On a Claude plan it's what the work would cost, not what you pay.`}
        >
          {formatCost(u.costUsd)}
          {s.costFormat === "both" && <span className="text-muted-foreground/70"> (+{formatCost(u.turnCostUsd)})</span>}
        </span>
      );
    }
    case "tokens": {
      const tokensIn = u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens;
      return (
        <span
          title={[
            "This session:",
            `  ↑ In: ${tokensIn.toLocaleString()} (new ${u.inputTokens.toLocaleString()}, cache read ${u.cacheReadTokens.toLocaleString()}, cache write ${u.cacheWriteTokens.toLocaleString()})`,
            `  ↓ Out: ${u.outputTokens.toLocaleString()}`,
            `Last turn: ${u.turnInputTokens.toLocaleString()} in, ${u.turnOutputTokens.toLocaleString()} out`,
          ].join("\n")}
        >
          <span className="text-sky-400">↑</span>
          {formatTokens(tokensIn)} <span className="text-violet-400">↓</span>
          {formatTokens(u.outputTokens)}
        </span>
      );
    }
    case "cache":
      return (
        <span title="Cache reads (cheap) and writes, this session">
          cache {formatTokens(u.cacheReadTokens)} / {formatTokens(u.cacheWriteTokens)}
        </span>
      );
    case "time":
      return (
        <span
          title={`Claude worked ${formatDuration(u.workMs)} over ${u.turns} ${u.turns === 1 ? "turn" : "turns"} (API ${formatDuration(u.apiMs)})\nLast turn: ${formatDuration(u.lastTurnMs)}`}
        >
          {formatDuration(u.workMs)}
        </span>
      );
    case "turns":
      return (
        <span title="Messages Claude has answered in this chat">
          {u.turns} {u.turns === 1 ? "turn" : "turns"}
        </span>
      );
  }
}

/** How full something is, as the user chose: a small bar, a ring, or nothing. Coloured by level. */
function Meter({ percent, style }: { percent: number; style: GaugeStyle }) {
  if (style === "none") return null;
  if (style === "ring") {
    const r = 5;
    const c = 2 * Math.PI * r;
    const shown = Math.max(Math.min(percent, 100), 3) / 100;
    return (
      <svg viewBox="0 0 14 14" className={cn("size-3 shrink-0 -rotate-90", levelColor(percent).text)} aria-hidden>
        <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
        <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${c * shown} ${c}`} />
      </svg>
    );
  }
  return (
    <span className="h-1 w-8 shrink-0 overflow-hidden rounded-full bg-muted" aria-hidden>
      <span className={cn("block h-full rounded-full", levelColor(percent).bar)} style={{ width: `${Math.max(Math.min(percent, 100), 3)}%` }} />
    </span>
  );
}

function Limit({ label, name, w, plan, now, gauge }: { label: string; name: string; w: LimitWindow; plan: string | null; now: number; gauge: GaugeStyle }) {
  const left = formatCountdown(w.resetsAt, now);
  const resets = w.resetsAt
    ? new Date(w.resetsAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const pct = Math.round(w.percent);
  return (
    <span
      className="flex items-center gap-1.5"
      title={`${name}${plan ? ` · ${plan[0].toUpperCase()}${plan.slice(1)} plan` : ""}: ${pct}% used${resets ? `\nResets ${resets}` : ""}\nAccount-wide: claude.ai and the CLI count too.`}
    >
      <span className="text-muted-foreground/70">{label}</span>
      <Meter percent={w.percent} style={gauge} />
      <span className={levelColor(w.percent).text}>{pct}%</span>
      {left && <span className="text-muted-foreground/70">{left}</span>}
    </span>
  );
}

function Context({ u, s }: { u: ChatUsage; s: StatusLineSettings }) {
  if (u.contextTokens == null) return null;
  const pct = u.contextWindow ? Math.min(100, (u.contextTokens / u.contextWindow) * 100) : null;
  const tokens = `${formatTokens(u.contextTokens)}${u.contextWindow ? `/${formatTokens(u.contextWindow)}` : ""}`;
  const percent = pct == null ? null : `${Math.round(pct)}%`;
  return (
    <span
      className="flex items-center gap-1.5"
      title={`Context: ${u.contextTokens.toLocaleString()}${u.contextWindow ? ` of ${u.contextWindow.toLocaleString()} tokens` : " tokens"}${percent ? ` (${percent})` : ""}\nClaude Code compacts the conversation when it gets close to full.`}
    >
      {pct != null && <Meter percent={pct} style={s.gauges.context} />}
      {percent && s.contextFormat !== "tokens" && <span className={levelColor(pct!).text}>{percent}</span>}
      {(s.contextFormat !== "percent" || !percent) && (
        <span className={cn(percent && s.contextFormat === "both" && "text-muted-foreground/70")}>
          {tokens}
        </span>
      )}
    </span>
  );
}
