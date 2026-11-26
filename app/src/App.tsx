import { useEffect, useState } from "react";
import { usePanelRef } from "react-resizable-panels";
import { X } from "lucide-react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { TaskView } from "@/components/TaskView";
import { RepoView } from "@/components/RepoView";
import { TerminalDrawer } from "@/components/TerminalDrawer";
import { NewTaskDialog } from "@/components/NewTaskDialog";
import { RemoveTaskDialog } from "@/components/RemoveTaskDialog";
import { useDaemonState } from "@/hooks/useDaemonState";
import type { Selection } from "@/types";

export default function App() {
  const { repos, tasks, connection, error: connectionError } = useDaemonState();
  const [selection, setSelection] = useState<Selection>(null);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [newTask, setNewTask] = useState<{ repoIds?: string[] } | null>(null);
  const [removingTaskId, setRemovingTaskId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const terminalRef = usePanelRef();

  const task = selection?.kind === "task" ? (tasks.find((t) => t.id === selection.id) ?? null) : null;
  const repo = selection?.kind === "repo" ? (repos.find((r) => r.id === selection.id) ?? null) : null;

  // Keep a valid selection as tasks and repos come and go.
  useEffect(() => {
    if (task || repo || connection !== "connected") return;
    if (tasks.length) setSelection({ kind: "task", id: tasks[0].id });
    else if (repos.length) setSelection({ kind: "repo", id: repos[0].id });
    else setSelection(null);
  }, [task, repo, tasks, repos, connection]);

  const openNewTask = () => {
    if (!repos.length) return;
    setNewTask({ repoIds: repo ? [repo.id] : undefined });
  };

  const toggleTerminal = () => {
    const panel = terminalRef.current;
    if (!panel) return;
    if (panel.isCollapsed()) panel.expand();
    else panel.collapse();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === "j") {
        e.preventDefault();
        toggleTerminal();
      } else if (key === "n") {
        e.preventDefault();
        openNewTask();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <TooltipProvider>
      <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize={260} minSize={200} maxSize={420} groupResizeBehavior="preserve-pixel-size">
            <Sidebar
              repos={repos}
              tasks={tasks}
              connection={connection}
              connectionError={connectionError}
              selection={selection}
              onSelect={setSelection}
              onNewTask={openNewTask}
              onError={setError}
            />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel minSize={400}>
            <ResizablePanelGroup orientation="vertical">
              <ResizablePanel minSize={200}>
                {task ? (
                  <TaskView
                    task={task}
                    repos={repos}
                    terminalOpen={terminalOpen}
                    onToggleTerminal={toggleTerminal}
                    onRemove={() => setRemovingTaskId(task.id)}
                    onError={setError}
                  />
                ) : repo ? (
                  <RepoView
                    repo={repo}
                    tasks={tasks}
                    onOpenTask={(id) => setSelection({ kind: "task", id })}
                    onNewTask={openNewTask}
                    onRemoved={() => setSelection(null)}
                    onError={setError}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    {connection === "connected" ? "Add a repo to get started" : "Connecting to the daemon…"}
                  </div>
                )}
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel
                panelRef={terminalRef}
                defaultSize="35"
                minSize={120}
                collapsible
                collapsedSize={0}
                onResize={() => setTerminalOpen(!terminalRef.current?.isCollapsed())}
              >
                <TerminalDrawer task={task} />
              </ResizablePanel>
            </ResizablePanelGroup>
          </ResizablePanel>
        </ResizablePanelGroup>

        {error && (
          <div className="fixed right-4 bottom-4 z-50 flex max-w-md items-start gap-3 rounded-md border border-destructive/40 bg-background px-4 py-3 text-sm shadow-lg">
            <span className="flex-1 text-destructive">{error}</span>
            <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
          </div>
        )}
      </div>

      <NewTaskDialog
        open={newTask !== null}
        onOpenChange={(o) => !o && setNewTask(null)}
        repos={repos}
        defaultRepoIds={newTask?.repoIds}
        onCreated={(t) => setSelection({ kind: "task", id: t.id })}
      />
      <RemoveTaskDialog
        task={tasks.find((t) => t.id === removingTaskId) ?? null}
        onOpenChange={(o) => !o && setRemovingTaskId(null)}
      />
    </TooltipProvider>
  );
}
