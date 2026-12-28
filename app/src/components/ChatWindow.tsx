import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AppearanceDialog } from "@/components/AppearanceDialog";
import { CompleteTaskDialog } from "@/components/CompleteTaskDialog";
import { RemoveTaskDialog } from "@/components/RemoveTaskDialog";
import { TaskWorkspace } from "@/components/TaskWorkspace";
import { UsageDialog } from "@/components/UsageDialog";
import { useDaemonState } from "@/hooks/useDaemonState";
import { saveBounds } from "@/lib/chatWindows";
import { useDraftTasks } from "@/lib/composerDrafts";
import { daemon } from "@/lib/daemon";
import { giveTask, receiveTask } from "@/lib/handover";
import { openDevServer } from "@/lib/devServers";
import { openSideTab } from "@/lib/sidePanel";
import { typingSomewhere } from "@/lib/typing";
import { adoptUnread, reportViewing } from "@/lib/unread";
import { onWindowMessage, tellWindows, type OpenAsk } from "@/lib/windowBus";

const isPreview = () => !!(window as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__;

const ask = (a: OpenAsk) => void tellWindows({ kind: "open", ask: a });

/**
 * Before this window draws its task: asks the main one for what it had in memory (unsent text,
 * side chats, what's unread). Not answered (the main window is busy or reloading): goes on
 * without after a moment, with what's saved.
 */
export async function startChatWindow(taskId: string): Promise<void> {
  let started: () => void = () => {};
  const answered = new Promise<void>((done) => (started = done));
  let first = true;
  await onWindowMessage((m) => {
    if (m.kind === "unread") adoptUnread(m.ids);
    else if (m.kind === "start" && m.task === taskId && first) {
      first = false;
      receiveTask(taskId, m.state);
      adoptUnread(m.unread);
      started();
    }
  });
  await tellWindows({ kind: "hello", task: taskId });
  await Promise.race([answered, new Promise((r) => setTimeout(r, 1500))]);
  // Late, it would take the place of what's been typed here since.
  first = false;
}

/** A task in its own window: its chat, terminals and side panel, without the sidebar. */
export function ChatWindow({ taskId }: { taskId: string }) {
  const { projects, repos, tasks, chats, approvals, naming, connection, error: connectionError, settings } = useDaemonState();
  const task = tasks.find((t) => t.id === taskId) ?? null;
  const [removing, setRemoving] = useState(false);
  const [appearanceFor, setAppearanceFor] = useState<{ kind: "task" | "project"; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Counts the times it was asked for from the main window: each lights up the window's edge once. */
  const [flash, setFlash] = useState(0);

  const title = task?.title ?? "Kuroko";
  useEffect(() => {
    document.title = title;
    if (!isPreview()) void getCurrentWindow().setTitle(title).catch(() => {});
  }, [title]);

  // The main window's sidebar marks a task with something typed and not sent.
  const hasDraft = useDraftTasks().has(taskId);
  const draftNow = useRef(hasDraft);
  draftNow.current = hasDraft;
  useEffect(() => void tellWindows({ kind: "draft", task: taskId, has: hasDraft }), [taskId, hasDraft]);

  useEffect(() => {
    const off = onWindowMessage((m) => {
      if (m.kind === "mainReady") {
        reportViewing();
        void tellWindows({ kind: "draft", task: taskId, has: draftNow.current });
      } else if (m.kind === "flash" && m.task === taskId) {
        setFlash((n) => n + 1);
      } else if (m.kind === "tab" && m.task === taskId) {
        if (m.tab.what === "agents") openSideTab(taskId, "agents");
        else openDevServer(taskId, m.tab.port);
      }
    });
    return () => void off.then((stop) => stop());
  }, [taskId]);

  // Closing: what's only in memory goes back to the main window first.
  useEffect(() => {
    if (isPreview()) {
      const bye = () => {
        void tellWindows({ kind: "back", task: taskId, state: giveTask(taskId) });
        void tellWindows({ kind: "closed", task: taskId });
      };
      window.addEventListener("pagehide", bye);
      return () => window.removeEventListener("pagehide", bye);
    }
    const w = getCurrentWindow();
    let closing = false;
    const off = w.onCloseRequested(async (e) => {
      e.preventDefault();
      if (closing) return;
      closing = true;
      await tellWindows({ kind: "back", task: taskId, state: giveTask(taskId) });
      await w.destroy().catch(() => (closing = false));
    });
    return () => void off.then((stop) => stop());
  }, [taskId]);

  // Where the window is, for next time.
  useEffect(() => {
    if (isPreview()) return;
    const w = getCurrentWindow();
    let timer: ReturnType<typeof setTimeout>;
    const moved = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        void (async () => {
          // Full screen (or in the Dock) isn't a place to come back to.
          if ((await w.isFullscreen()) || (await w.isMinimized())) return;
          const scale = await w.scaleFactor();
          const at = (await w.outerPosition()).toLogical(scale);
          const size = (await w.innerSize()).toLogical(scale);
          saveBounds(taskId, { x: at.x, y: at.y, width: size.width, height: size.height });
        })().catch(() => {});
      }, 400);
    };
    const offs = [w.onMoved(moved), w.onResized(moved)];
    return () => {
      clearTimeout(timer);
      for (const off of offs) void off.then((stop) => stop());
    };
  }, [taskId]);

  // Its branch, made now if it has new changes (as when it's opened in the main window).
  const there = !!task;
  useEffect(() => {
    if (there && connection === "connected") void daemon.syncBranches(taskId).catch(() => {});
  }, [there, taskId, connection]);

  // Settings are in the main window.
  useEffect(() => {
    const onSettings = (e: Event) => ask({ what: "settings", section: (e as CustomEvent<string>).detail || undefined });
    window.addEventListener("ao:settings", onSettings);
    return () => window.removeEventListener("ao:settings", onSettings);
  }, []);

  // The app's shortcuts that mean something here; a new task opens in the main window.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || e.ctrlKey) return;
      if (e.altKey) {
        if (e.code !== "KeyN" || e.shiftKey) return;
        e.preventDefault();
        ask({ what: "newProject" });
      } else if (e.code === "KeyR" && e.shiftKey) {
        e.preventDefault();
        window.location.reload();
      } else if (e.code === "KeyN" && !e.shiftKey) {
        e.preventDefault();
        ask({ what: "task", projectId: task?.projectId ?? null, quick: false });
      } else if (e.code === "Comma" && !e.shiftKey) {
        e.preventDefault();
        ask({ what: "settings" });
      } else if (e.code === "Backspace" && !e.shiftKey && task && !typingSomewhere()) {
        e.preventDefault();
        setRemoving(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const target = (() => {
    if (appearanceFor?.kind === "task") return task && ({ kind: "task", item: task } as const);
    const item = appearanceFor && projects.find((p) => p.id === appearanceFor.id);
    return item ? ({ kind: "project", item } as const) : null;
  })();

  return (
    <TooltipProvider>
      <div className="relative h-screen w-screen overflow-clip bg-background text-foreground">
        {task ? (
          <TaskWorkspace
            task={task}
            projects={projects}
            repos={repos}
            chats={chats}
            approvals={approvals}
            naming={naming}
            onOpenProject={(id) => ask({ what: "project", id })}
            onEditAppearance={(kind, id) => setAppearanceFor({ kind, id })}
            sideModel={settings.sideModel}
            onRemove={() => setRemoving(true)}
            onNewTask={() => ask({ what: "task", projectId: task.projectId ?? null, quick: true })}
            onError={setError}
          />
        ) : (
          <div className="flex h-full items-center justify-center px-8 text-center text-sm text-muted-foreground">
            {connection === "connected" ? "This task was deleted." : (connectionError ?? "Connecting to the daemon…")}
          </div>
        )}
        {flash > 0 && <div key={flash} aria-hidden className="copied-flash pointer-events-none fixed inset-0 z-50 rounded-[10px] border-2 border-sky-500" />}
        {error && (
          <div className="fixed right-4 bottom-4 z-50 flex max-w-md items-start gap-3 rounded-md border border-destructive/40 bg-background px-4 py-3 text-sm shadow-lg">
            <span className="flex-1 text-destructive">{error}</span>
            <button onClick={() => setError(null)} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
          </div>
        )}
      </div>
      <UsageDialog />
      <AppearanceDialog target={target} onOpenChange={(o) => !o && setAppearanceFor(null)} onError={setError} />
      <RemoveTaskDialog task={removing ? task : null} onOpenChange={(o) => !o && setRemoving(false)} />
      <CompleteTaskDialog tasks={tasks} repos={repos} onError={setError} />
    </TooltipProvider>
  );
}
