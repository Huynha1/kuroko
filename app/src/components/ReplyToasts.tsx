import { useSidebarCollapsed } from "@/lib/sidebarState";
import { useEffect, useRef, useState } from "react";
import { AlertCircle, CircleHelp, MessageSquareReply, X } from "lucide-react";
import { onNewUnread, useUnread } from "@/lib/unread";
import { cn } from "@/lib/utils";
import type { Chat, Task } from "@/types";

/** How long a card stays (unless the pointer is on it). */
const STAYS_MS = 9000;
/** At most this many at once: the newest replace the oldest. */
const MAX = 3;

interface Toast {
  key: string;
  chatId: string;
  taskId: string;
  kind: "replied" | "needs" | "error";
  at: number;
}

const KIND = {
  replied: { label: "Replied", icon: MessageSquareReply, tone: "text-sky-400" },
  needs: { label: "Needs you", icon: CircleHelp, tone: "text-amber-400" },
  error: { label: "Stopped with an error", icon: AlertCircle, tone: "text-red-400" },
} as const;

/**
 * With the sidebar hidden, its unread markers can't be seen: a chat that replies (or asks
 * something, or fails) while you're elsewhere shows a card at the bottom left instead.
 * Clicking it opens the sidebar and goes to that chat's task. Cards leave on their own, when
 * the chat is read, or when the sidebar comes back.
 */
export function ReplyToasts({ tasks, chats, onOpen }: { tasks: Task[]; chats: Chat[]; onOpen: (taskId: string) => void }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const active = useSidebarCollapsed();
  const activeRef = useRef(active);
  activeRef.current = active;
  const unread = useUnread();

  useEffect(
    () =>
      onNewUnread((fresh) => {
        if (!activeRef.current) return;
        const now = Date.now();
        setToasts((list) => {
          const add: Toast[] = fresh.map((c) => ({
            key: `${c.id}:${now}`,
            chatId: c.id,
            taskId: c.taskId,
            kind: c.status === "needs_approval" ? "needs" : c.status === "error" ? "error" : "replied",
            at: now,
          }));
          // One card per chat: a newer reply replaces its card.
          return [...list.filter((t) => !add.some((a) => a.chatId === t.chatId)), ...add].slice(-MAX);
        });
      }),
    [],
  );
  // The sidebar back: it shows them itself. A chat read (opened some other way): its card goes.
  useEffect(() => {
    if (!active) setToasts([]);
  }, [active]);
  useEffect(() => {
    setToasts((list) => (list.some((t) => !unread.has(t.chatId)) ? list.filter((t) => unread.has(t.chatId)) : list));
  }, [unread]);

  const dismiss = (key: string) => setToasts((list) => list.filter((t) => t.key !== key));
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 left-16 z-50 flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <ReplyToast
          key={t.key}
          toast={t}
          task={tasks.find((x) => x.id === t.taskId)}
          chat={chats.find((c) => c.id === t.chatId)}
          onOpen={() => {
            dismiss(t.key);
            onOpen(t.taskId);
          }}
          onDismiss={() => dismiss(t.key)}
        />
      ))}
    </div>
  );
}

function ReplyToast({ toast, task, chat, onOpen, onDismiss }: { toast: Toast; task?: Task; chat?: Chat; onOpen: () => void; onDismiss: () => void }) {
  const [hover, setHover] = useState(false);
  // Leaves on its own, but not while the pointer is on it.
  useEffect(() => {
    if (hover) return;
    const t = setTimeout(onDismiss, STAYS_MS);
    return () => clearTimeout(t);
  }, [hover]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = KIND[toast.kind];
  const Icon = kind.icon;
  const chatTitle = chat?.title && chat.title !== task?.title ? chat.title : null;
  return (
    <div
      role="button"
      tabIndex={0}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onOpen}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onOpen()}
      title="Open it (shows the sidebar)"
      className="group pointer-events-auto flex cursor-pointer items-start gap-2.5 rounded-xl border bg-popover/95 p-3 text-sm shadow-lg shadow-black/30 backdrop-blur duration-300 animate-in fade-in-0 slide-in-from-left-2 hover:border-sky-500/50"
    >
      <Icon className={cn("mt-0.5 size-4 shrink-0", kind.tone)} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{task?.title ?? "A chat"}</p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          <span className={kind.tone}>{kind.label}</span>
          {chatTitle && <> · {chatTitle}</>}
        </p>
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onDismiss();
        }}
        aria-label="Dismiss"
        className="-m-1 rounded p-1 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:bg-muted hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}
