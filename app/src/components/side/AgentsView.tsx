import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bot, ChevronRight, Eye, Loader2, Square, SquareTerminal } from "lucide-react";
import { cn } from "@/lib/utils";
import { AgentCard, SubagentContext, startsOf } from "@/components/chat/ChatView";
import { elapsedSince, useNow } from "@/lib/elapsed";
import { buildTimeline, type ToolItem } from "@/components/chat/timeline";
import { kindOf } from "@/lib/background";
import { daemon, errorText } from "@/lib/daemon";
import { fetchHistory } from "@/lib/chatHistory";
import { takePendingAgent } from "@/lib/sidePanel";
import type { ApprovalDecision, ApprovalRequest, BackgroundTask, Chat, ChatEntry, DaemonEvent, Task } from "@/types";

/**
 * Agents: every subagent the task's chats have started, running ones first, each
 * as its card (what it was asked, every step, any approval, its report). Follows
 * the chats live, so a subagent can be watched while the chat moves on.
 */
export function AgentsView({ task, chats, approvals, active }: { task: Task; chats: Chat[]; approvals: ApprovalRequest[]; active: boolean }) {
  // Nothing is loaded until the tab is first shown: a tab left in the background shouldn't fetch
  // every chat's history each time the task opens.
  const [shown, setShown] = useState(active);
  useEffect(() => {
    if (active) setShown(true);
  }, [active]);
  const entries = useChatEntries(shown ? chats.map((c) => c.id) : []);
  const [error, setError] = useState<string | null>(null);

  // Each chat's subagents (top level: a subagent's own subagents show inside its card).
  const runs = useMemo(
    () =>
      chats.flatMap((chat) =>
        buildTimeline(entries.get(chat.id) ?? [])
          .filter((i): i is ToolItem => i.kind === "tool" && !!(i.agent || i.name === "Agent" || i.name === "Task"))
          .map((item, n) => ({ chat, item, n })),
      ),
    [chats, entries],
  );
  const busyOf = (chat: Chat) => chat.status === "running" || chat.status === "queued" || chat.status === "needs_approval";
  // Still listed by Claude Code (when the list is known): a run whose end was never reported isn't left "working".
  const listed = (chat: Chat, item: ToolItem) =>
    item.agent?.taskId && chat.background ? chat.background.some((b) => b.taskId === item.agent!.taskId) : (chat.backgroundTasks ?? 0) > 0;
  const isRunning = (chat: Chat, item: ToolItem) => (item.agent?.status ?? (item.result ? "completed" : "running")) === "running" && (busyOf(chat) || listed(chat, item));
  // Shell commands and Monitors still running: not subagents, but they keep going after the turn too.
  const commands = chats.flatMap((chat) => (chat.background ?? []).filter((b) => kindOf(b) !== "subagent").map((b) => ({ chat, b })));
  // Running first, then newest first.
  const sorted = [...runs].sort((a, b) => Number(isRunning(b.chat, b.item)) - Number(isRunning(a.chat, a.item)) || b.n - a.n);
  const working = sorted.filter((r) => isRunning(r.chat, r.item)).length;

  const respond = (request: ApprovalRequest, decision: ApprovalDecision, message?: string, answers?: Record<string, string>) =>
    void daemon.respondToApproval(request.chatId, request.requestId, decision, message, answers).catch((err) => setError(errorText(err)));

  // A card asked for from the chat ("Watch it in the side panel"): open it and bring it into view.
  const [focus, setFocus] = useState<string | null>(null);
  const [askTick, setAskTick] = useState(0);
  useEffect(() => {
    const onAsk = (e: Event) => (e as CustomEvent<{ taskId: string }>).detail.taskId === task.id && setAskTick((n) => n + 1);
    window.addEventListener("ao:show-agent", onAsk);
    return () => window.removeEventListener("ao:show-agent", onAsk);
  }, [task.id]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active || !runs.length) return;
    const id = takePendingAgent(task.id);
    if (!id) return;
    setFocus(id);
    requestAnimationFrame(() => scroller.current?.querySelector(`[data-agent-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }, [active, runs.length, askTick, task.id]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {runs.length === 0 ? "No subagents yet" : `${runs.length} ${runs.length === 1 ? "subagent" : "subagents"}${working ? ` · ${working} working` : ""}`}
          {commands.length > 0 && ` · ${commands.length} background ${commands.length === 1 ? "command" : "commands"} running`}
        </span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {error && <p className="mb-2 text-xs text-red-400">{error}</p>}
        {commands.length > 0 && (
          <div className="mb-3 space-y-1">
            <div className="px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Background commands</div>
            {commands.map(({ chat, b }) => (
              <BackgroundRow key={`${chat.id}:${b.taskId}`} chatId={chat.id} task={b} onError={setError} />
            ))}
          </div>
        )}
        {runs.length === 0 && commands.length > 0 ? null : runs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center duration-200 animate-in fade-in-0">
            <Bot className="size-6 text-muted-foreground/60" />
            <p className="text-sm font-medium">The task's subagents</p>
            <p className="max-w-72 text-xs leading-relaxed text-muted-foreground">
              When Claude starts subagents (to research or work in parallel), you can follow each one here: what it was asked, every step, and its report.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {sorted.map(({ chat, item }) => (
              <div key={`${chat.id}:${item.toolUseId}`} className="space-y-1">
                {chats.length > 1 && <div className="px-1 text-[11px] text-muted-foreground">{chat.title ?? "Chat"}</div>}
                <SubagentContext.Provider
                  value={{
                    waiting: approvals.filter((a) => a.chatId === chat.id),
                    backgroundActive: (chat.backgroundTasks ?? 0) > 0,
                    live: chat.background ? new Set(chat.background.map((b) => b.taskId)) : null,
                    liveStart: startsOf(chat.background),
                    chatId: chat.id,
                  }}
                >
                  <AgentCard
                    key={focus === item.toolUseId ? "focus" : "card"}
                    item={item}
                    root={task.folderPath}
                    busy={busyOf(chat)}
                    onRespond={respond}
                    defaultOpen={focus === item.toolUseId || isRunning(chat, item)}
                  />
                </SubagentContext.Provider>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A shell command or Monitor Claude left running in the background, with a button to stop it. */
function BackgroundRow({ chatId, task, onError }: { chatId: string; task: BackgroundTask; onError: (m: string) => void }) {
  const [stopping, setStopping] = useState(false);
  const [open, setOpen] = useState(false);
  const monitor = kindOf(task) === "monitor";
  const Icon = monitor ? Eye : SquareTerminal;
  const canShow = !!task.outputFile;
  return (
    <div className="overflow-hidden rounded-lg border bg-muted/20 text-xs">
    <div className="flex items-center gap-2 py-1.5 pr-1.5 pl-3">
      <Icon className="size-3.5 shrink-0 text-sky-400" aria-label={monitor ? "Monitor" : "Shell command"} />
      <button
        onClick={() => canShow && setOpen(!open)}
        disabled={!canShow}
        title={canShow ? (open ? "Hide its output" : "Show its output") : task.description}
        className="flex min-w-0 flex-1 items-center gap-1 text-left disabled:cursor-default"
      >
        {canShow && <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} />}
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-foreground/90">{task.description}</span>
      </button>
      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">{monitor ? "monitor" : "command"}</span>
      <Elapsed startedAt={task.startedAt} />
      <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" />
      <button
        disabled={stopping}
        onClick={() => {
          setStopping(true);
          void daemon.stopTask(chatId, task.taskId).catch((err) => {
            onError(errorText(err));
            setStopping(false);
          });
        }}
        title={stopping ? "Stopping…" : "Stop it (the chat carries on, and Claude is told it stopped)"}
        aria-label="Stop it"
        className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border/70 text-muted-foreground transition-[background-color,border-color,color,transform] hover:border-red-500/50 hover:bg-red-500/10 hover:text-red-400 active:scale-90 disabled:opacity-60"
      >
        {stopping ? <Loader2 className="size-3 animate-spin" /> : <Square className="size-2 fill-current" />}
      </button>
    </div>
    {open && <CommandOutput chatId={chatId} taskId={task.taskId} />}
    </div>
  );
}

/** A background command's output as it runs (its last 64 KB, read every second), kept scrolled to the end. */
function CommandOutput({ chatId, taskId }: { chatId: string; taskId: string }) {
  const [out, setOut] = useState<string | null>(null);
  const box = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    let stop = false;
    const read = () =>
      void daemon
        .taskOutput(chatId, taskId)
        .then((o) => !stop && setOut(o ? o.text : ""))
        .catch(() => {});
    read();
    const timer = setInterval(read, 1000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [chatId, taskId]);
  // Follow new output unless you've scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [out]);
  return (
    <pre
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="max-h-72 overflow-auto border-t bg-[#09090b] px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-300"
    >
      {out === null ? "Reading…" : out || "No output yet."}
    </pre>
  );
}

/** Each chat's stored entries, kept current from the daemon's `chat` events. */
function useChatEntries(chatIds: string[]): Map<string, ChatEntry[]> {
  const [byChat, setByChat] = useState<Map<string, ChatEntry[]>>(new Map());
  const key = chatIds.join(",");
  const add = useCallback((chatId: string, more: ChatEntry[]) => {
    setByChat((m) => {
      const have = m.get(chatId) ?? [];
      const last = have.length ? have[have.length - 1].seq : 0;
      const fresh = more.filter((e) => e.seq > last);
      if (!fresh.length) return m;
      return new Map(m).set(chatId, [...have, ...fresh]);
    });
  }, []);
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    // In pieces, like the chat's own: one long chat's whole history in a single answer froze the window.
    let gone = false;
    for (const id of ids) void fetchHistory(id, 0, () => !gone).then((h) => h && add(id, h)).catch(() => {});
    const un = listen<DaemonEvent>("daemon-event", ({ payload }) => {
      if (payload.event === "chat" && ids.includes(payload.chatId)) add(payload.chatId, [payload.entry]);
    });
    return () => {
      gone = true;
      void un.then((f) => f());
    };
  }, [key, add]);
  return byChat;
}

/** How long it's been running, ticking once a second. */
function Elapsed({ startedAt }: { startedAt?: number }) {
  const text = elapsedSince(startedAt, useNow(!!startedAt));
  return text ? <span className="shrink-0 text-muted-foreground tabular-nums" title="Running for">{text}</span> : null;
}
