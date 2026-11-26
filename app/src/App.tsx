import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar } from "@/components/Sidebar";
import { TaskWorkspace } from "@/components/TaskWorkspace";
import { RepoView } from "@/components/RepoView";
import { ProjectView } from "@/components/ProjectView";
import { NewTaskDialog } from "@/components/NewTaskDialog";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { RemoveTaskDialog } from "@/components/RemoveTaskDialog";
import { RenameTaskDialog } from "@/components/RenameTaskDialog";
import { AppearanceDialog } from "@/components/AppearanceDialog";
import { useDaemonState } from "@/hooks/useDaemonState";
import type { ProjectFilter, Selection } from "@/types";
import { daemon, errorText } from "@/lib/daemon";
import { NO_PROJECT, isShown, loadFilter, saveFilter, singleProject } from "@/lib/projectFilter";

export default function App() {
  const { projects, repos, tasks, connection, error: connectionError } = useDaemonState();
  const [selection, setSelection] = useState<Selection>(null);
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>(loadFilter);
  const [newTask, setNewTask] = useState<{ projectId?: string | null; repoIds?: string[] } | null>(null);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [removingTaskId, setRemovingTaskId] = useState<string | null>(null);
  const [renamingTaskId, setRenamingTaskId] = useState<string | null>(null);
  const [appearanceFor, setAppearanceFor] = useState<{ kind: "task" | "project"; id: string } | null>(null);
  const editAppearance = (kind: "task" | "project", id: string) => setAppearanceFor({ kind, id });
  // Resolved from live state, so the dialog shows changes as soon as they apply.
  const appearanceTarget = (() => {
    if (appearanceFor?.kind === "task") {
      const item = tasks.find((t) => t.id === appearanceFor.id);
      return item ? ({ kind: "task", item } as const) : null;
    }
    if (appearanceFor?.kind === "project") {
      const item = projects.find((p) => p.id === appearanceFor.id);
      return item ? ({ kind: "project", item } as const) : null;
    }
    return null;
  })();
  const [error, setError] = useState<string | null>(null);

  const task = selection?.kind === "task" ? (tasks.find((t) => t.id === selection.id) ?? null) : null;
  const repo = selection?.kind === "repo" ? (repos.find((r) => r.id === selection.id) ?? null) : null;
  const project = selection?.kind === "project" ? (projects.find((p) => p.id === selection.id) ?? null) : null;

  // Remember the filter, and drop projects from it once they're removed.
  useEffect(() => saveFilter(projectFilter), [projectFilter]);
  useEffect(() => {
    if (!projectFilter || connection !== "connected") return;
    const kept = projectFilter.filter((k) => k === NO_PROJECT || projects.some((p) => p.id === k));
    if (kept.length !== projectFilter.length) setProjectFilter(kept.length ? kept : null);
  }, [projectFilter, projects, connection]);

  /** Makes sure tasks of this project (null = no project) are visible in the sidebar. */
  const reveal = (projectId: string | null) =>
    setProjectFilter((f) => (isShown(f, projectId) || !f ? f : [...f, projectId ?? NO_PROJECT]));

  // Opening a task: create its branch now if it has new changes (instead of within 10 s).
  const selectedTaskId = selection?.kind === "task" ? selection.id : null;
  useEffect(() => {
    if (selectedTaskId && connection === "connected") void daemon.syncBranches(selectedTaskId).catch(() => {});
  }, [selectedTaskId, connection]);

  // Keep a valid selection as tasks and repos come and go.
  useEffect(() => {
    if (task || repo || project || connection !== "connected") return;
    if (tasks.length) setSelection({ kind: "task", id: tasks[0].id });
    else if (repos.length) setSelection({ kind: "repo", id: repos[0].id });
    else setSelection(null);
  }, [task, repo, project, tasks, repos, connection]);

  const openNewTask = (repoId?: string, projectId?: string) => {
    if (!repos.length) return;
    const filterProject = singleProject(projectFilter);
    setNewTask({
      projectId: projectId ?? project?.id ?? task?.projectId ?? filterProject,
      repoIds: repoId ? [repoId] : repo ? [repo.id] : undefined,
    });
  };


  /** ⌘T with no task open: a new untitled chat task with no repos or project. */
  const newChat = async () => {
    try {
      const t = await daemon.createChat();
      // New chats have no project, so make sure "No project" is shown in the sidebar.
      reveal(null);
      setSelection({ kind: "task", id: t.id });
    } catch (err) {
      setError(errorText(err));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey) return;
      const key = e.key.toLowerCase();
      if (key === "t" && !task && connection === "connected") {
        // With a task open, its workspace handles ⌘T (terminal or chat, depending on focus).
        e.preventDefault();
        void newChat();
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
              projects={projects}
              repos={repos}
              tasks={tasks}
              projectFilter={projectFilter}
              onProjectFilter={setProjectFilter}
              onNewProject={() => setNewProjectOpen(true)}
              connection={connection}
              connectionError={connectionError}
              selection={selection}
              onSelect={setSelection}
              onNewTask={() => openNewTask()}
              onNewTaskWithRepo={(repoId) => openNewTask(repoId)}
              onNewTaskInProject={(projectId) => openNewTask(undefined, projectId)}
              onRenameTask={setRenamingTaskId}
              onRemoveTask={setRemovingTaskId}
              onEditAppearance={editAppearance}
              onProjectRemoved={(id) => {
                if (selection?.kind === "project" && selection.id === id) setSelection(null);
              }}
              onError={setError}
            />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel minSize={400}>
                {task ? (
                  <TaskWorkspace
                    task={task}
                    projects={projects}
                    repos={repos}
                    onOpenProject={(id) => setSelection({ kind: "project", id })}
                    onEditAppearance={editAppearance}
                    onRemove={() => setRemovingTaskId(task.id)}
                    onError={setError}
                  />
                ) : project ? (
                  <ProjectView
                    project={project}
                    repos={repos}
                    tasks={tasks}
                    onOpenTask={(id) => setSelection({ kind: "task", id })}
                    onNewTask={() => openNewTask()}
                    onRemoved={() => setSelection(null)}
                    onError={setError}
                  />
                ) : repo ? (
                  <RepoView
                    repo={repo}
                    tasks={tasks}
                    onOpenTask={(id) => setSelection({ kind: "task", id })}
                    onNewTask={() => openNewTask()}
                    onRemoved={() => setSelection(null)}
                    onError={setError}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    {connection === "connected" ? "Add a repo to get started" : "Connecting to the daemon…"}
                  </div>
                )}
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
        projects={projects}
        repos={repos}
        defaultProjectId={newTask?.projectId}
        defaultRepoIds={newTask?.repoIds}
        onCreated={(t) => {
          reveal(t.projectId);
          setSelection({ kind: "task", id: t.id });
        }}
      />
      <NewProjectDialog
        open={newProjectOpen}
        onOpenChange={setNewProjectOpen}
        repos={repos}
        onCreated={(p) => {
          reveal(p.id);
          setSelection({ kind: "project", id: p.id });
        }}
      />
      <AppearanceDialog
        target={appearanceTarget}
        onOpenChange={(o) => !o && setAppearanceFor(null)}
        onError={setError}
      />
      <RenameTaskDialog
        task={tasks.find((t) => t.id === renamingTaskId) ?? null}
        onOpenChange={(o) => !o && setRenamingTaskId(null)}
      />
      <RemoveTaskDialog
        task={tasks.find((t) => t.id === removingTaskId) ?? null}
        onOpenChange={(o) => !o && setRemovingTaskId(null)}
      />
    </TooltipProvider>
  );
}
