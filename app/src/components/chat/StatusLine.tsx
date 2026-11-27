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
import { daemon, errorText } from "@/lib/daemon";
import { mcpProblems } from "@/lib/mcp";
import { MCP_STATUS } from "@/components/chat/McpDialog";
import type { Chat, ChatUsage, LimitWindow, McpServer, PlanLimits, Task } from "@/types";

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
export function StatusLine({
  chat,
  task,
  onShowTerminal,
  onOpenMcp,
}: {
  chat: Chat;
  task: Task;
  onShowTerminal?: (session: string) => void;
  /** Opens the chat's /mcp panel. */
  onOpenMcp?: () => void;
}) {
  const settings = useStatusLine();
  const limits = usePlanLimits();
  const now = useMinuteClock();
  if (!settings.visible) return null;
  const shown = settings.segments
    .map((id) => ({
      id,
      node: id === "mcp" ? <Mcp chat={chat} onOpen={onOpenMcp} /> : id === "script" ? (settings.script.command.trim() ? <Script chat={chat} task={task} s={settings} onShowTerminal={onShowTerminal} /> : null) : segment(id, chat.usage, limits, task, settings, now),
    }))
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

/** Last MCP state per chat, so switching tabs doesn't start blank. */
const mcpCache = new Map<string, McpServer[]>();

/**
 * MCP servers at a glance: a green "MCP 4" when all is well, otherwise the one
 * that failed (red) or needs a login (amber), or how many. Read from the chat's
 * running Claude process only (none is started for this), every 30 s and after
 * each turn. Click: the chat's /mcp panel.
 */
function Mcp({ chat, onOpen }: { chat: Chat; onOpen?: () => void }) {
  const [list, setList] = useState<McpServer[] | null>(() => mcpCache.get(chat.id) ?? null);
  const turnAt = chat.usage?.at ?? null;
  useEffect(() => {
    let cancelled = false;
    const read = () =>
      daemon
        .chatMcpIfRunning(chat.id)
        .then((l) => {
          if (cancelled || !l) return;
          mcpCache.set(chat.id, l);
          setList(l);
        })
        .catch(() => {});
    read();
    const id = setInterval(read, 30_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [chat.id, turnAt]);
  if (!list || list.length === 0) return null;
  const { failed, login } = mcpProblems(list);
  const active = list.filter((s) => s.status !== "disabled");
  const bad = [...failed, ...login];
  const color = failed.length ? "text-red-400" : login.length ? "text-amber-400" : "text-muted-foreground";
  const dot = failed.length ? "bg-red-400" : login.length ? "bg-amber-400" : "bg-emerald-400";
  const text = !bad.length
    ? `MCP ${active.filter((s) => s.status === "connected").length}`
    : bad.length === 1
      ? `${bad[0].name} ${failed.length ? "down" : "needs login"}`
      : `${bad.length} MCP ${failed.length ? "down" : "need login"}`;
  return (
    <button
      onClick={onOpen}
      className={cn("flex items-center gap-1.5 hover:underline", color)}
      title={[
        ...list.map((s) => `${s.name}: ${MCP_STATUS[s.status]?.label ?? s.status}${s.error ? ` (${s.error})` : ""}`),
        "",
        "Click to manage (/mcp)",
      ].join("\n")}
    >
      <span className={cn("size-1.5 rounded-full", dot)} />
      <span className="max-w-40 truncate">{text}</span>
    </button>
  );
}

/** Last output per chat and command, so a re-render (or another tab) doesn't start blank. */
const scriptCache = new Map<string, { text: string; ok: boolean; at: number }>();

/**
 * The custom command: run in the task's folder every few minutes and after each
 * turn, with Claude Code's status line JSON on stdin; shows its first line.
 */
function Script({ chat, task, s, onShowTerminal }: { chat: Chat; task: Task; s: StatusLineSettings; onShowTerminal?: (session: string) => void }) {
  const { command, everySec, onClick } = s.script;
  const key = `${chat.id}\n${command}`;
  const [result, setResult] = useState(() => scriptCache.get(key) ?? null);
  const turnAt = chat.usage?.at ?? null;
  useEffect(() => {
    let cancelled = false;
    const run = () => {
      const u = chat.usage;
      // The fields Claude Code's own status line command gets, as far as we know them.
      const input = {
        session_id: chat.sessionId,
        cwd: task.folderPath,
        model: { id: u?.model ?? chat.model, display_name: u?.model ?? chat.model },
        workspace: { current_dir: task.folderPath, project_dir: task.folderPath },
        cost: { total_cost_usd: u?.costUsd ?? 0, total_duration_ms: u?.workMs ?? 0, total_api_duration_ms: u?.apiMs ?? 0 },
        context_window: { used_tokens: u?.contextTokens ?? null, context_window_size: u?.contextWindow ?? null },
      };
      daemon
        .runScript(task.id, command, input)
        .catch((err) => ({ text: errorText(err), ok: false }))
        .then((r) => {
          if (cancelled) return;
          const next = { ...r, at: Date.now() };
          scriptCache.set(key, next);
          setResult(next);
        });
    };
    const cached = scriptCache.get(key);
    if (!cached || Date.now() - cached.at > 5_000) run();
    const id = setInterval(run, Math.max(10, everySec) * 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [key, everySec, turnAt, task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!result || (!result.text && result.ok)) return null;
  const clickable = !!onClick.trim();
  return (
    <span
      role={clickable ? "button" : undefined}
      onClick={
        clickable
          ? () =>
              void daemon
                .runInTerminal(task.id, onClick)
                .then((session) => onShowTerminal?.(session))
                .catch(() => {})
          : undefined
      }
      className={cn(!result.ok && "text-red-400/80", clickable && "cursor-pointer hover:underline")}
      title={`${result.ok ? "" : "The command failed: "}${command}${clickable ? `\nClick to run: ${onClick}` : ""}`}
    >
      {result.ok ? <Ansi text={result.text} /> : "⚠ command failed"}
    </span>
  );
}

/** Text with ANSI colours (as status line scripts print them): foreground colours, bold and dim. */
const ANSI_COLORS: Record<number, string> = {
  30: "#71717a", 31: "#f87171", 32: "#34d399", 33: "#facc15", 34: "#60a5fa", 35: "#c084fc", 36: "#22d3ee", 37: "#e4e4e7",
  90: "#a1a1aa", 91: "#fca5a5", 92: "#6ee7b7", 93: "#fde047", 94: "#93c5fd", 95: "#d8b4fe", 96: "#67e8f9", 97: "#fafafa",
};
function Ansi({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let style: { color?: string; fontWeight?: number; opacity?: number } = {};
  let i = 0;
  for (const piece of text.split(/(\x1b\[[0-9;]*m)/)) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(piece);
    if (m) {
      const codes = m[1] ? m[1].split(";").map(Number) : [0];
      for (let k = 0; k < codes.length; k++) {
        const c = codes[k];
        if (c === 0) style = {};
        else if (c === 1) style = { ...style, fontWeight: 600 };
        else if (c === 2) style = { ...style, opacity: 0.7 };
        else if (c === 22) style = { ...style, fontWeight: undefined, opacity: undefined };
        else if (c === 39) style = { ...style, color: undefined };
        else if (ANSI_COLORS[c]) style = { ...style, color: ANSI_COLORS[c] };
        else if (c === 38 && codes[k + 1] === 2) {
          style = { ...style, color: `rgb(${codes[k + 2]},${codes[k + 3]},${codes[k + 4]})` };
          k += 4;
        } else if (c === 38 && codes[k + 1] === 5) k += 2; // 256 colours: not mapped, left as is
      }
    } else if (piece) parts.push(<span key={i++} style={style}>{piece.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")}</span>);
  }
  return <>{parts}</>;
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
