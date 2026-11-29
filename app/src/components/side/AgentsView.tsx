import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bot } from "lucide-react";
import { AgentCard, SubagentContext } from "@/components/chat/ChatView";
import { buildTimeline, type ToolItem } from "@/components/chat/timeline";
import { daemon, errorText } from "@/lib/daemon";
import { takePendingAgent } from "@/lib/sidePanel";
import type { ApprovalDecision, ApprovalRequest, Chat, ChatEntry, DaemonEvent, Task } from "@/types";

/**
 * Agents: every subagent the task's chats have started, running ones first, each
 * as its card (what it was asked, every step, any approval, its report). Follows
 * the chats live, so a subagent can be watched while the chat moves on.
 */
export function AgentsView({ task, chats, approvals, active }: { task: Task; chats: Chat[]; approvals: ApprovalRequest[]; active: boolean }) {
  const entries = useChatEntries(chats.map((c) => c.id));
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
  const isRunning = (chat: Chat, item: ToolItem) => (item.agent?.status ?? (item.result ? "completed" : "running")) === "running" && (busyOf(chat) || (chat.backgroundTasks ?? 0) > 0);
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
        </span>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
        {error && <p className="mb-2 text-xs text-red-400">{error}</p>}
        {runs.length === 0 ? (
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
                <SubagentContext.Provider value={{ waiting: approvals.filter((a) => a.chatId === chat.id), backgroundActive: (chat.backgroundTasks ?? 0) > 0, chatId: chat.id }}>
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
    for (const id of ids) void daemon.chatHistory(id, 0).then((h) => add(id, h)).catch(() => {});
    const un = listen<DaemonEvent>("daemon-event", ({ payload }) => {
      if (payload.event === "chat" && ids.includes(payload.chatId)) add(payload.chatId, [payload.entry]);
    });
    return () => void un.then((f) => f());
  }, [key, add]);
  return byChat;
}
