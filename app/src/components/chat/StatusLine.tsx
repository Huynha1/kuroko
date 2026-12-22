import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  formatCost,
  formatCountdown,
  formatDuration,
  formatTokens,
  commandOf,
  levelColor,
  textColor,
  usePlanLimits,
  usePortkeyBudget,
  usePortkeyGateways,
  RENEW_SCRIPT,
  periodWord,
  budgetColor,
  useStatusLine,
  type CustomCommand,
  type GaugeStyle,
  type SegmentId,
  type StatusLineSettings,
} from "@/lib/statusLine";
import { cn } from "@/lib/utils";
import { HOUR_MS, WEEK_MS, paceOf, paceText, portkeyWindowMs, resetText, type Pace } from "@/lib/pace";
import { usePortkeyPaceDays } from "@/lib/paceDays";
import { keyBadge, openGateway } from "@/lib/keyBadge";
import { daemon, errorText } from "@/lib/daemon";
import { mcpProblems } from "@/lib/mcp";
import { MCP_STATUS } from "@/components/chat/McpDialog";
import { useGlide } from "@/lib/glide";
import { useTaskGit, type TaskChanges, type TaskGit } from "@/lib/taskChanges";
import { useOpenLink } from "@/lib/links";
import { usageWithPickedWindow } from "@/lib/contextWindows";
import { GitBranch, GitPullRequest, Loader2, TrendingUp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { devUrl, openDevServer, upFor, whereRuns } from "@/lib/devServers";
import type { DevServer } from "@/types";
import type { Chat, ChatUsage, ContextUsage, LimitWindow, McpServer, PlanLimits, PortkeyBudget, PullRequest, Task } from "@/types";

/** Opens Settings at the status line section (handled in App.tsx). */
export function openStatusLineSettings() {
  window.dispatchEvent(new CustomEvent("ao:settings", { detail: "statusline" }));
}

/** The figures about usage: clicking one opens Settings → Usage. */
const USAGE_SEGMENTS = new Set<string>(["cost", "tokens", "cache", "fiveHour", "weekly", "portkey"]);
const USAGE_HINT = "\nClick for Settings → Usage.";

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
  preview,
}: {
  chat: Chat;
  task: Task;
  onShowTerminal?: (session: string) => void;
  /** Opens the chat's /mcp panel. */
  onOpenMcp?: () => void;
  /** Settings' preview: sample limits, MCP servers and command output instead of live ones. */
  preview?: StatusLinePreview;
}) {
  const settings = useStatusLine();
  const liveLimits = usePlanLimits();
  const limits = preview ? preview.limits : liveLimits;
  const liveGit = useTaskGit(task.id);
  const git = preview ? preview.git : liveGit;
  const line = useRef<HTMLDivElement>(null);
  useGlide(line, !!preview);
  const now = useMinuteClock();
  const [details, setDetails] = useState<{ text: string; x: number; y: number; el: Element; pinned: boolean } | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (!settings.visible && !preview) return null;
  const shown = settings.segments
    .map((id) => {
      const cmd = commandOf(settings, id);
      return {
        id,
        node: id.startsWith("cmd:") ? (
          !cmd?.command.trim() ? null : preview ? (
            <span data-tip={`${cmd.command}\n(In a chat, this shows the command's first line of output.)`}>
              <CommandText cmd={cmd} text={preview.scripts[cmd.id] ?? ""} />
            </span>
          ) : (
            <Script chat={chat} task={task} cmd={cmd} onShowTerminal={onShowTerminal} />
          )
        ) : id === "context" && !preview ? (
          <ContextBreakdown chat={chat}>{segment(id, usageWithPickedWindow(chat) ?? freshUsage(chat.model), limits, task, settings, now, git)}</ContextBreakdown>
        ) : id === "mcp" ? (
          <Mcp chat={chat} onOpen={onOpenMcp} sample={preview?.mcp} />
        ) : id === "portkey" ? (
          <Portkey sample={preview ? (preview.portkey ?? null) : undefined} gauge={settings.gauges.portkey} />
        ) : id === "portkeyKey" ? (
          <PortkeyKey now={now} preview={!!preview} />
        ) : id === "dev" ? (
          <DevServers task={task} servers={preview ? (preview.dev ?? []) : (task.devServers ?? [])} onShowTerminal={onShowTerminal} preview={!!preview} />
        ) : (
          segment(id, usageWithPickedWindow(chat) ?? freshUsage(chat.model), limits, task, settings, now, git)
        ),
      };
    })
    .filter((s): s is { id: SegmentId; node: ReactNode } => s.node != null);

  // Each figure's details: on hover only (after a moment). A click does the figure's own thing:
  // a usage figure opens Settings → Usage; MCP and a command to run act on their own.
  const tipOf = (e: React.MouseEvent) => {
    const el = (e.target as Element).closest("[data-tip]");
    return el && el !== e.currentTarget && e.currentTarget.contains(el) ? el : null;
  };
  const open = (el: Element, pinned: boolean) => {
    const r = el.getBoundingClientRect();
    setDetails({ text: el.getAttribute("data-tip") ?? "", x: r.left, y: r.top, el, pinned });
  };
  const clearHover = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  const onOver = (e: React.MouseEvent) => {
    const el = tipOf(e);
    if (!el || details?.el === el) return;
    clearHover();
    if (details?.pinned) return;
    if (details) return open(el, false); // already showing one: move straight across
    hoverTimer.current = setTimeout(() => open(el, false), 400);
  };
  const onOut = (e: React.MouseEvent) => {
    const to = e.relatedTarget as Node | null;
    const el = tipOf(e);
    if (el && to && el.contains(to)) return;
    clearHover();
    if (details && !details.pinned && !(to instanceof Element && to.closest("[data-tip]"))) setDetails(null);
  };
  const onClickTip = (e: React.MouseEvent) => {
    clearHover();
    setDetails(null);
    // A figure that acts on click itself (MCP, a command to run) does just that.
    if ((e.target as Element).closest("button, [role=button]")) return;
    const id = (e.target as Element).closest("[data-seg]")?.getAttribute("data-seg");
    if (!id || !USAGE_SEGMENTS.has(id) || preview) return;
    window.dispatchEvent(new CustomEvent("ao:settings", { detail: "usage" }));
  };

  return (
    <div
      ref={line}
      onClick={onClickTip}
      onMouseOver={onOver}
      onMouseOut={onOut}
      onContextMenu={(e) => {
        e.preventDefault();
        clearHover();
        setDetails(null);
        openStatusLineSettings();
      }}
      // No gear button: even hidden it took the room that keeps the line beside the pickers.
      // (Right-click is mentioned in each figure's details.)
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums",
        // Each figure is a little button: a hover fill, a press, and stays lit while its details are open.
        "[&_[data-tip]]:cursor-default [&_[data-tip]]:rounded-md [&_[data-tip]]:px-1.5 [&_[data-tip]]:py-0.5 [&_[data-tip]]:transition-[background-color,color,transform] [&_[data-tip]]:duration-150",
        "[&_[data-tip]:hover]:bg-muted [&_[data-tip]:hover]:text-foreground [&_[data-open]]:bg-muted [&_[data-open]]:text-foreground",
        // Only figures a click does something with look pressable: usage ones (Settings → Usage) and buttons.
        "[&_[data-clicks]_[data-tip]]:cursor-pointer [&_[data-clicks]_[data-tip]:active]:scale-95 [&_button[data-tip]]:cursor-pointer [&_button[data-tip]:active]:scale-95 [&_[role=button][data-tip]]:cursor-pointer [&_[role=button][data-tip]:active]:scale-95",
      )}
    >
      {!shown.length && <span className="text-muted-foreground/60">No usage yet</span>}
      {shown.map((seg) =>
        preview ? (
          // In the preview, each figure fades in when switched on or changed, and glides when reordered.
          <span key={`${seg.id}:${formatKey(seg.id, settings)}`} data-glide={seg.id} className="flex duration-200 animate-in fade-in-0 zoom-in-95">
            {seg.node}
          </span>
        ) : (
          // "contents": no box of its own, so the line lays out as before.
          <span key={seg.id} data-seg={seg.id} data-clicks={USAGE_SEGMENTS.has(seg.id) ? "" : undefined} className="contents">
            {seg.node}
          </span>
        ),
      )}
      {details && <Details {...details} onClose={() => setDetails(null)} />}
    </div>
  );
}

/** A segment's details, above it, until a click elsewhere, Escape or scrolling. */
function Details({ text, x, y, el, pinned, onClose }: { text: string; x: number; y: number; el: Element; pinned: boolean; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  // Placed above the figure before it's first drawn, so it doesn't jump into place.
  useLayoutEffect(() => {
    const b = box.current;
    if (b) setPos({ left: Math.max(8, Math.min(x, window.innerWidth - b.offsetWidth - 8)), top: Math.max(8, y - b.offsetHeight - 6) });
  }, [x, y]);
  useEffect(() => {
    const b = box.current;
    if (pinned) el.setAttribute("data-open", "");
    const away = (e: Event) => {
      if (!b?.contains(e.target as Node) && !el.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    // The chat stays loaded behind Settings or another tab: close once the figure is out of view.
    const seen = new IntersectionObserver(([e]) => !e.isIntersecting && onClose());
    seen.observe(el);
    return () => {
      seen.disconnect();
      el.removeAttribute("data-open");
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [x, y, el, pinned, onClose]);
  return createPortal(
    <div
      ref={box}
      role="tooltip"
      style={pos ?? { left: x, top: y, visibility: "hidden" }}
      className="pointer-events-none fixed z-50 max-w-80 rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-pre-line text-popover-foreground shadow-md tabular-nums duration-150 animate-in fade-in-0"
    >
      {text}
      <div className="mt-1 text-[11px] text-muted-foreground">Right-click the line to customise it</div>
    </div>,
    document.body,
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
function Mcp({ chat, onOpen, sample }: { chat: Chat; onOpen?: () => void; sample?: McpServer[] }) {
  const [live, setList] = useState<McpServer[] | null>(() => mcpCache.get(chat.id) ?? null);
  const list = sample ?? live;
  const turnAt = chat.usage?.at ?? null;
  useEffect(() => {
    if (sample) return;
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
  }, [chat.id, turnAt, sample]);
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
      data-tip={[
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

/** A command's figure: its label (in its colour), then the first line it printed. */
export function CommandText({ cmd, text }: { cmd: Pick<CustomCommand, "label" | "labelColor" | "color">; text: string }) {
  const label = cmd.label.trim();
  return (
    <span className="inline-flex items-center gap-1">
      {label && (
        <span className="font-medium" style={{ color: textColor(cmd.labelColor) }}>
          {label}
        </span>
      )}
      {text && (
        <span style={{ color: textColor(cmd.color) }}>
          <Ansi text={text} />
        </span>
      )}
    </span>
  );
}

/**
 * One of your commands: run in the task's folder every few minutes and after each
 * turn, with Claude Code's status line JSON on stdin; shows its first line.
 */
function Script({ chat, task, cmd, onShowTerminal }: { chat: Chat; task: Task; cmd: CustomCommand; onShowTerminal?: (session: string) => void }) {
  const { command, everySec, onClick } = cmd;
  const key = `${chat.id}\n${command}`;
  const [result, setResult] = useState(() => scriptCache.get(key) ?? null);
  const turnAt = chat.usage?.at ?? null;
  useEffect(() => {
    let cancelled = false;
    const run = () => {
      const u = usageWithPickedWindow(chat);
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
  }, [key, everySec, turnAt, task.id, chat.model]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!result || (!result.text && result.ok)) return null;
  // Never update-portkey (Kuroko keeps the keys now): such a click opens Settings → Gateway instead.
  const renew = RENEW_SCRIPT.test(onClick);
  const clickable = !!onClick.trim();
  return (
    <span
      role={clickable ? "button" : undefined}
      onClick={
        clickable
          ? () =>
              renew
                ? openGateway({ gateway: "", replace: false })
                : void daemon
                .runInTerminal(task.id, onClick)
                .then((session) => onShowTerminal?.(session))
                .catch(() => {})
          : undefined
      }
      className={cn(!result.ok && "text-red-400/80", clickable && "cursor-pointer hover:underline")}
      data-tip={`${result.ok ? "" : `The command failed: ${result.text}\n`}${command}${clickable ? `\nClick to run: ${onClick}` : ""}\n(Settings → Status line runs it and shows what it prints.)`}
    >
      {result.ok ? <CommandText cmd={cmd} text={result.text} /> : `⚠ ${cmd.label.trim() || cmd.name.trim() || "command"} failed`}
    </span>
  );
}

/** Text with ANSI colours (as status line scripts print them): foreground colours, bold and dim. */
const ANSI_COLORS: Record<number, string> = {
  30: "#71717a", 31: "#f87171", 32: "#34d399", 33: "#facc15", 34: "#60a5fa", 35: "#c084fc", 36: "#22d3ee", 37: "#e4e4e7",
  90: "#a1a1aa", 91: "#fca5a5", 92: "#6ee7b7", 93: "#fde047", 94: "#93c5fd", 95: "#d8b4fe", 96: "#67e8f9", 97: "#fafafa",
};
export function Ansi({ text }: { text: string }) {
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
  _task: Task,
  s: StatusLineSettings,
  now: number,
  git: TaskGit,
): ReactNode {
  const changes = git.changes;
  switch (id) {
    case "branch": {
      // The GitHub branch being worked on: where it's pushed, or else the one it started from.
      if (!git.branches.length) return null;
      const shown = git.branches;
      const same = new Set(shown.map((b) => b.remote)).size === 1;
      const text = same ? shown[0].remote : shown.map((b) => `${b.repo}: ${b.remote}`).join(" · ");
      return (
        <span
          className="flex max-w-80 min-w-0 items-center gap-1"
          data-tip={[
            ...shown.map((b) =>
              b.pushed
                ? `${b.repo}: pushed to ${b.remote}${b.local ? ` (local branch ${b.local})` : ""}`
                : `${b.repo}: not on GitHub yet; started from ${b.remote}${b.local ? ` (local branch ${b.local})` : ""}`,
            ),
            "All of the task's chats share it. A chat can start another branch for a second pull request; Kuroko keeps track of them all.",
          ].join("\n")}
        >
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">{text}</span>
        </span>
      );
    }
    case "prs":
      return git.prs.length ? <PullRequests prs={git.prs} multiRepo={git.multiRepo} /> : null;
    case "changes":
      return changes ? <ChangesFigure c={changes} /> : null;
    case "fiveHour":
      return limits?.fiveHour ? <Limit label="5h" name="5-hour limit" w={limits.fiveHour} windowMs={5 * HOUR_MS} plan={limits.plan} now={now} gauge={s.gauges.fiveHour} /> : null;
    case "weekly":
      return limits?.weekly ? <Limit label="wk" name="Weekly limit (all models)" w={limits.weekly} windowMs={WEEK_MS} plan={limits.plan} now={now} gauge={s.gauges.weekly} /> : null;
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
          data-tip={`This session: ${formatCost(u.costUsd)}\nLast turn: ${formatCost(u.turnCostUsd)}\nAn estimate at API list prices. On a Claude plan it's what the work would cost, not what you pay.${USAGE_HINT}`}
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
          data-tip={[
            "This session:",
            `  ↑ In: ${tokensIn.toLocaleString()} (new ${u.inputTokens.toLocaleString()}, cache read ${u.cacheReadTokens.toLocaleString()}, cache write ${u.cacheWriteTokens.toLocaleString()})`,
            `  ↓ Out: ${u.outputTokens.toLocaleString()}`,
            `Last turn: ${u.turnInputTokens.toLocaleString()} in, ${u.turnOutputTokens.toLocaleString()} out`,
            USAGE_HINT.trim(),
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
        <span data-tip={`Cache reads (cheap) and writes, this session${USAGE_HINT}`}>
          cache {formatTokens(u.cacheReadTokens)} / {formatTokens(u.cacheWriteTokens)}
        </span>
      );
    case "time":
      return (
        <span
          data-tip={`Claude worked ${formatDuration(u.workMs)} over ${u.turns} ${u.turns === 1 ? "turn" : "turns"} (API ${formatDuration(u.apiMs)})\nLast turn: ${formatDuration(u.lastTurnMs)}`}
        >
          {formatDuration(u.workMs)}
        </span>
      );
    case "turns":
      return (
        <span data-tip="Messages Claude has answered in this chat">
          {u.turns} {u.turns === 1 ? "turn" : "turns"}
        </span>
      );
  }
}

/**
 * Where the task's work is: edits not committed (files, lines), commits not pushed,
 * or all pushed (a tick); and, beside it, when the base branch has moved on.
 */
function ChangesFigure({ c }: { c: TaskChanges }) {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const details = [
    c.uncommittedFiles
      ? `Not committed: ${plural(c.uncommittedFiles, "file")}, +${c.uncommittedAdditions} −${c.uncommittedDeletions} lines.`
      : c.unpushed
        ? `${plural(c.unpushed, "commit")} not pushed yet.`
        : "Up to date: everything is committed and on GitHub.",
    ...(c.uncommittedFiles && c.unpushed ? [`Also ${plural(c.unpushed, "commit")} not pushed yet.`] : []),
    ...(c.behind ? [`${c.base} has ${plural(c.behind, "new commit")} this branch doesn't have (as of the last check). Ask Claude to rebase on ${c.base}, or to merge it in, before the pull request.`] : []),
    "",
    `All the branch's changes compared with ${c.base}:`,
    ...c.repos.map((r) => `  ${r.name}: ${plural(r.files, "file")}, +${r.additions} −${r.deletions}`),
    "See them in the side panel: ⌘⇧G.",
  ].join("\n");
  return (
    <span data-tip={details} className="flex items-center gap-1.5">
      {c.uncommittedFiles > 0 ? (
        <span>
          {plural(c.uncommittedFiles, "file")} <span className="text-emerald-400">+{c.uncommittedAdditions}</span>{" "}
          <span className="text-red-400">−{c.uncommittedDeletions}</span>
        </span>
      ) : c.unpushed > 0 ? (
        <span className="text-amber-400">↑ {c.unpushed} to push</span>
      ) : c.files > 0 ? (
        <span className="text-emerald-400">✓ up to date</span>
      ) : null}
      {c.behind > 0 && <span className="text-amber-400">↓ {c.behind} behind {c.base}</span>}
    </span>
  );
}

const PR_COLOR: Record<PullRequest["state"], string> = {
  open: "text-emerald-400",
  draft: "text-muted-foreground",
  merged: "text-violet-400",
  closed: "text-red-400",
};

/**
 * The task's pull requests: the current branch's, and any other still open. Each
 * opens on click; a few at most, then "+N" (named on hover).
 */
function PullRequests({ prs, multiRepo }: { prs: TaskGit["prs"]; multiRepo: boolean }) {
  const openLink = useOpenLink();
  const shown = prs.slice(0, 3);
  const rest = prs.slice(3);
  const label = (p: TaskGit["prs"][number]) => `${p.pr.state === "draft" ? "Draft" : p.pr.state[0].toUpperCase() + p.pr.state.slice(1)} · ${p.pr.title} · ${p.pr.branch}`;
  return (
    <span className="flex items-center gap-0.5">
      {shown.map((p) => (
        <button
          key={p.pr.url}
          onClick={() => openLink(p.pr.url)}
          title={`${label(p)}\nClick to open it`}
          className={cn("flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted active:scale-95", PR_COLOR[p.pr.state])}
        >
          <GitPullRequest className="size-3 shrink-0" />
          {multiRepo && <span className="text-muted-foreground">{p.repo}</span>}#{p.pr.number}
        </button>
      ))}
      {rest.length > 0 && (
        <span className="px-1 text-muted-foreground" title={rest.map((p) => `#${p.pr.number} ${label(p)}`).join("\n")}>
          +{rest.length}
        </span>
      )}
    </span>
  );
}

/**
 * How full something is, as the user chose: a small bar, a ring, or nothing. Coloured by level
 * (`color`, else the usual levels). `tick`: how much of its window has gone by (0–1), marked on
 * the gauge; filled past it is ahead of pace.
 */
function Meter({ percent, style, tick, color }: { percent: number; style: GaugeStyle; tick?: number; color?: { text: string; bar: string } }) {
  if (style === "none") return null;
  const level = color ?? levelColor(percent);
  if (style === "ring") {
    const r = 5;
    const c = 2 * Math.PI * r;
    const shown = Math.max(Math.min(percent, 100), 3) / 100;
    const a = tick != null ? 2 * Math.PI * tick : 0;
    return (
      <svg viewBox="0 0 14 14" className={cn("size-3 shrink-0 -rotate-90", level.text)} aria-hidden>
        <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
        <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${c * shown} ${c}`} />
        {tick != null && (
          <line x1={7 + 3 * Math.cos(a)} y1={7 + 3 * Math.sin(a)} x2={7 + 7 * Math.cos(a)} y2={7 + 7 * Math.sin(a)} className="stroke-foreground/70" strokeWidth="1" />
        )}
      </svg>
    );
  }
  return (
    <span className="relative h-1 w-8 shrink-0 rounded-full bg-muted" aria-hidden>
      <span className={cn("block h-full rounded-full", level.bar)} style={{ width: `${Math.max(Math.min(percent, 100), 3)}%` }} />
      {tick != null && <span className="absolute -top-0.5 h-2 w-px bg-foreground/70" style={{ left: `${Math.min(tick, 1) * 100}%` }} />}
    </span>
  );
}

/** Ahead of pace (and not too early to say): an amber arrow. Nothing when on or under pace. */
function AheadMark({ pace }: { pace: Pace | null }) {
  if (!pace || pace.early || pace.pace !== "ahead") return null;
  return <TrendingUp className="size-3 shrink-0 text-amber-400" aria-label="Ahead of pace" />;
}

function Limit({ label, name, w, windowMs, plan, now, gauge }: { label: string; name: string; w: LimitWindow; windowMs: number; plan: string | null; now: number; gauge: GaugeStyle }) {
  const left = formatCountdown(w.resetsAt, now);
  const pace = paceOf(w.percent, w.resetsAt, windowMs, now);
  const resets = w.resetsAt
    ? new Date(w.resetsAt).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const pct = Math.round(w.percent);
  return (
    <span
      className="flex items-center gap-1.5"
      data-tip={`${name}${plan ? ` · ${plan[0].toUpperCase()}${plan.slice(1)} plan` : ""}: ${pct}% used${resets ? `\nResets ${resets}` : ""}${pace ? `\n${paceText(pace, w.percent)}` : ""}\nAccount-wide: claude.ai and the CLI count too.${USAGE_HINT}`}
    >
      <span className="text-muted-foreground/70">{label}</span>
      <Meter percent={w.percent} style={gauge} tick={pace?.elapsed} />
      <span className={levelColor(w.percent).text}>{pct}%</span>
      <AheadMark pace={pace} />
      {left && <span className="text-muted-foreground/70">{left}</span>}
    </span>
  );
}

/** "$140": whole dollars, cents only under $10. */
export function formatDollars(n: number): string {
  return n < 10 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString()}`;
}

/**
 * Portkey's budget (weekly or monthly, as its policy says), on a Mac whose Claude Code goes through Portkey: "Portkey $140 / $346",
 * amber from 80%, red from 90%. Nothing when it isn't known. `sample`: Settings' preview.
 */
function Portkey({ sample, gauge }: { sample?: PortkeyBudget | null; gauge: GaugeStyle }) {
  const live = usePortkeyBudget();
  // Settings → Usage: the days its pace counts (weekdays only for a work budget).
  const days = usePortkeyPaceDays();
  const b = sample === undefined ? live : sample;
  if (!b) return null;
  if (b.status === "expired")
    return (
      <span className="text-red-400" data-tip="Portkey refused your key: it has expired, been revoked, or can't read the budget. Replace it in Settings → Claude & chats → Gateway.">
        Portkey key expired
      </span>
    );
  if (b.limit == null || b.used == null || b.limit <= 0) return null;
  const pct = (b.used / b.limit) * 100;
  const resets = b.resetsAt
    ? new Date(b.resetsAt).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  const pace = paceOf(pct, b.resetsAt, portkeyWindowMs(b), Date.now(), days);
  const tip = [
    `Portkey budget ${periodWord(b)}: $${b.used.toFixed(2)} of $${b.limit.toLocaleString()} (${Math.round(pct)}%)`,
    resets ? `${resetText(b.resetsAt)} (${resets})` : null,
    pace ? paceText(pace, pct, days) : null,
    "This key's spend only.",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <span className="flex items-center gap-1" data-tip={tip + USAGE_HINT}>
      <span className="text-muted-foreground/70">Portkey</span>
      <Meter percent={pct} style={gauge} tick={pace?.elapsed} color={budgetColor(pct)} />
      <span className={budgetColor(pct).text}>{formatDollars(b.used)}</span>
      <span className="text-muted-foreground/70">/ {formatDollars(b.limit)}</span>
      <AheadMark pace={pace} />
    </span>
  );
}

/** The Portkey key badge: the gateway in use and when its key expires (lib/keyBadge.ts); a click opens Settings → Gateway. */
/**
 * The task's dev servers ("● Dev :7936"): a click lists them, each to open in the side panel,
 * and to show its terminal or (one Claude started in the background) stop it.
 */
function DevServers({ task, servers, onShowTerminal, preview }: { task: Task; servers: DevServer[]; onShowTerminal?: (session: string) => void; preview: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!servers.length) return null;
  const ports = servers.flatMap((s) => s.ports);
  const label = (
    <span className="flex items-center gap-1.5 text-emerald-400">
      <span className="size-1.5 rounded-full bg-emerald-400" />
      Dev {ports.map((p) => `:${p}`).join(" ")}
    </span>
  );
  if (preview) return <span data-tip="A dev server running in this task: click to open it, show its terminal or stop it.">{label}</span>;
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), setError(null))}>
      <PopoverTrigger asChild>
        <span role="button" data-tip={`${servers.map((s) => `${s.ports.map(devUrl).join(", ")}: ${s.command}, ${whereRuns(s)}, up ${upFor(s)}`).join("\n")}\n\nClick to open, show its terminal or stop it.`}>
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 gap-0 p-1.5 text-xs">
        {servers.map((s) => (
          <div key={s.pid} className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <span className="size-1.5 shrink-0 rounded-full bg-emerald-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap gap-x-2 font-mono">
                {s.ports.map((p) => (
                  <button key={p} onClick={() => (openDevServer(task.id, p), setOpen(false))} className="text-sky-400 hover:underline" title="Open it in the side panel">
                    localhost:{p}
                  </button>
                ))}
              </div>
              <div className="truncate text-muted-foreground">
                {s.command} · {s.terminal ? s.terminal.name : "background"} · up {upFor(s)}
              </div>
            </div>
            {s.terminal ? (
              onShowTerminal && (
                <button onClick={() => (onShowTerminal(s.terminal!.session), setOpen(false))} className="shrink-0 rounded px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground">
                  Show terminal
                </button>
              )
            ) : (
              <button
                onClick={() => void daemon.stopDevServer(task.id, s.pid).then(() => setOpen(false), (err) => setError(errorText(err)))}
                className="shrink-0 rounded px-2 py-1 text-muted-foreground hover:bg-red-500/15 hover:text-red-400"
                title="Stop it (as Ctrl-C would)"
              >
                Stop
              </button>
            )}
          </div>
        ))}
        {error && <p className="px-2 py-1 text-red-400">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

function PortkeyKey({ now, preview }: { now: number; preview: boolean }) {
  const { list } = usePortkeyGateways();
  const budget = usePortkeyBudget();
  const b = keyBadge(list, budget, now);
  if (!b) return null;
  return (
    <span
      role="button"
      onClick={preview ? undefined : () => openGateway(b.target)}
      className={cn(b.tone === "bad" ? "text-red-400" : b.tone === "warn" ? "text-amber-400" : undefined)}
      data-tip={b.tip}
    >
      {b.text}
    </span>
  );
}

/**
 * A chat before its first reply: everything at zero, so the line is there from the start
 * rather than appearing after the first prompt. (Through a gateway such as Portkey there
 * are no plan limits, so without this a new chat's line was almost empty.) The context
 * window is known only when the chat names its model; it's filled in after the first turn.
 */
function freshUsage(model: string | null): ChatUsage {
  return {
    model,
    contextTokens: 0,
    contextWindow: model ? (/\[1m\]/i.test(model) ? 1_000_000 : 200_000) : null,
    costUsd: 0,
    turnCostUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turnInputTokens: 0,
    turnOutputTokens: 0,
    turns: 0,
    workMs: 0,
    apiMs: 0,
    lastTurnMs: 0,
    at: "",
  };
}

function Context({ u, s }: { u: ChatUsage; s: StatusLineSettings }) {
  if (u.contextTokens == null) return null;
  // Nothing used yet is 0%, even before the window is known (a new chat on Default).
  const pct = u.contextWindow ? Math.min(100, (u.contextTokens / u.contextWindow) * 100) : u.contextTokens === 0 ? 0 : null;
  const tokens = `${formatTokens(u.contextTokens)}${u.contextWindow ? `/${formatTokens(u.contextWindow)}` : ""}`;
  const percent = pct == null ? null : `${Math.round(pct)}%`;
  const fresh = u.contextTokens === 0 && !u.contextWindow;
  return (
    <span
      className="flex items-center gap-1.5"
      data-tip={fresh ? "Context: nothing used yet. The model's window shows after the first reply.\nClaude Code compacts the conversation when it gets close to full.\nClick for what fills it." : `Context: ${u.contextTokens.toLocaleString()}${u.contextWindow ? ` of ${u.contextWindow.toLocaleString()} tokens` : " tokens"}${percent ? ` (${percent})` : ""}\nClaude Code compacts the conversation when it gets close to full.\nClick for what fills it.`}
    >
      {pct != null && <Meter percent={pct} style={s.gauges.context} />}
      {percent && s.contextFormat !== "tokens" && <span className={levelColor(pct!).text}>{percent}</span>}
      {(s.contextFormat !== "percent" || !percent) && !fresh && (
        <span className={cn(percent && s.contextFormat === "both" && "text-muted-foreground/70")}>
          {tokens}
        </span>
      )}
    </span>
  );
}

// What each kind of context is drawn in: fixed per kind, so a colour always means the same thing.
const CONTEXT_COLOR: Record<string, string> = {
  system_prompt: "bg-sky-400",
  system_tools: "bg-indigo-400",
  mcp_tools: "bg-emerald-400",
  mcp_instructions: "bg-amber-400",
  custom_agents: "bg-orange-400",
  memory_files: "bg-rose-400",
  skills: "bg-teal-400",
  messages: "bg-violet-400",
  autocompact_buffer: "bg-muted-foreground/45",
  compact_buffer: "bg-muted-foreground/45",
  free_space: "bg-muted-foreground/15",
};
const colorOf = (c: ContextUsage["categories"][number]) =>
  CONTEXT_COLOR[c.id ?? ""] ?? (c.kind === "free" ? CONTEXT_COLOR.free_space : c.kind === "buffer" ? CONTEXT_COLOR.autocompact_buffer : "bg-slate-400");

/**
 * The context figure, clickable: what fills the window, as /context shows it (system prompt,
 * tools, MCP tools, memory files, skills, messages, the compaction reserve and what's free),
 * and which MCP servers' tools take the most. Read when opened; sizes only.
 */
function ContextBreakdown({ chat, children }: { chat: Chat; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<ContextUsage | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!children) return null;
  const read = () => {
    setError(null);
    daemon.chatContextUsage(chat.id).then(setData, (err) => setError(errorText(err)));
  };
  const total = data ? data.categories.reduce((n, c) => n + c.tokens, 0) || data.maxTokens : 0;
  const pct = (n: number, of: number) => {
    const p = (n / of) * 100;
    return p > 0 && p < 0.1 ? "<0.1%" : `${p.toFixed(1)}%`;
  };
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) read();
      }}
    >
      <PopoverTrigger asChild>
        <span role="button" className="flex">
          {children}
        </span>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 gap-0 p-3 text-xs tabular-nums">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium">Context usage</span>
          {data && (
            <span className="text-muted-foreground">
              {formatTokens(data.totalTokens)} / {formatTokens(data.maxTokens)} ({Math.round((data.totalTokens / data.maxTokens) * 100)}%)
            </span>
          )}
        </div>
        {error && <p className="rounded-md bg-destructive/10 px-2 py-1.5 text-destructive">{error}</p>}
        {!data && !error && (
          <div className="flex items-center gap-2 py-2 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Asking Claude Code…
          </div>
        )}
        {data && (
          <>
            {/* One bar, each kind its share of the window; a 2px gap between them. */}
            <div className="mb-3 flex h-2 gap-0.5 overflow-hidden rounded-full">
              {data.categories.map((c, i) => (
                <div
                  key={`${c.name}-${i}`}
                  className={cn("h-full first:rounded-l-full last:rounded-r-full", colorOf(c))}
                  style={{ flexGrow: c.tokens, flexBasis: 0, minWidth: c.tokens > 0 ? 2 : 0 }}
                  title={`${c.name}: ${c.tokens.toLocaleString()} tokens`}
                />
              ))}
            </div>
            <table className="w-full">
              <tbody>
                {data.categories.map((c, i) => (
                  <tr key={`${c.name}-${i}`} className={cn(c.kind === "free" && "text-muted-foreground")}>
                    <td className="py-0.5 pr-2">
                      <span className="flex items-center gap-2">
                        <span className={cn("size-2 shrink-0 rounded-full", colorOf(c))} />
                        {c.name}
                      </span>
                    </td>
                    <td className="py-0.5 pr-3 text-right">{formatTokens(c.tokens)}</td>
                    <td className="w-12 py-0.5 text-right text-muted-foreground">{pct(c.tokens, total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data.mcpServers.length > 0 && (
              <div className="mt-3 border-t pt-2">
                <p className="mb-1 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">MCP tools by server</p>
                {data.mcpServers.slice(0, 6).map((s) => (
                  <div key={s.name} className="flex justify-between gap-2 py-0.5">
                    <span className="min-w-0 truncate">{s.name}</span>
                    <span className="text-muted-foreground">{formatTokens(s.tokens)}</span>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-[11px] text-muted-foreground">Claude Code's estimate for {data.model}, as /context shows it.</p>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** One figure on its own, with sample data (Settings' status line editor). Null when it has nothing to show. */
export function PreviewSegment({ id, chat, task, preview }: { id: SegmentId; chat: Chat; task: Task; preview: StatusLinePreview }) {
  const settings = useStatusLine();
  const now = useMinuteClock();
  if (id.startsWith("cmd:")) {
    const cmd = commandOf(settings, id);
    return cmd && (cmd.command.trim() || cmd.label.trim()) ? <CommandText cmd={cmd} text={cmd.command.trim() ? (preview.scripts[cmd.id] ?? "") : ""} /> : null;
  }
  if (id === "mcp") return <Mcp chat={chat} sample={preview.mcp} />;
  if (id === "portkey") return preview.portkey ? <Portkey sample={preview.portkey} gauge={settings.gauges.portkey} /> : null;
  if (id === "portkeyKey") return <PortkeyKey now={now} preview />;
  if (id === "dev") return <DevServers task={task} servers={preview.dev ?? []} preview />;
  return <>{segment(id, chat.usage, preview.limits, task, settings, now, preview.git)}</>;
}

export interface StatusLinePreview {
  limits: PlanLimits;
  /** Sample dev servers. */
  dev?: DevServer[];
  /** A sample Portkey budget (shown in Settings even without Portkey). */
  portkey?: PortkeyBudget | null;
  mcp: McpServer[];
  /** What each of your commands printed when Settings ran it, by command id. */
  scripts: Record<string, string>;
  git: TaskGit;
}

/** What a figure's look depends on, so the preview can replay its fade when that changes. */
function formatKey(id: SegmentId, s: StatusLineSettings): string {
  switch (id) {
    case "context":
      return `${s.contextFormat}-${s.gauges.context}`;
    case "fiveHour":
    case "weekly":
    case "portkey":
      return s.gauges[id];
    case "cost":
      return `${s.costFormat}-${s.costWarn}`;
    default: {
      const c = commandOf(s, id);
      return c ? `${c.command}-${c.label}-${c.labelColor}-${c.color}` : "";
    }
  }
}
