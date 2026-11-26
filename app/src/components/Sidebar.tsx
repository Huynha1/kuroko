import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderGit2, Layers, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { STATUS_ORDER, StatusDot, statusLabel } from "@/components/StatusBadge";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Connection } from "@/hooks/useDaemonState";
import type { Project, ProjectFilter, Repo, Selection, Task } from "@/types";

interface Props {
  projects: Project[];
  repos: Repo[];
  tasks: Task[];
  projectFilter: ProjectFilter;
  onProjectFilter: (f: ProjectFilter) => void;
  connection: Connection;
  connectionError: string | null;
  selection: Selection;
  onSelect: (s: Selection) => void;
  onNewTask: () => void;
  onNewProject: () => void;
  onError: (message: string) => void;
}

const NEW_PROJECT = "__new__";

export function Sidebar({
  projects,
  repos,
  tasks: allTasks,
  projectFilter,
  onProjectFilter,
  connection,
  connectionError,
  selection,
  onSelect,
  onNewTask,
  onNewProject,
  onError,
}: Props) {
  const repoName = (id: string) => repos.find((r) => r.id === id)?.name ?? "?";
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.title;
  const tasks = allTasks.filter((t) =>
    projectFilter === "all" ? true : projectFilter === "none" ? !t.projectId : t.projectId === projectFilter,
  );
  const activeProject = projects.find((p) => p.id === projectFilter);

  const addRepo = async () => {
    const dir = await openDialog({ directory: true, title: "Choose a git repository" });
    if (typeof dir !== "string") return;
    try {
      const repo = await daemon.addRepo(dir);
      onSelect({ kind: "repo", id: repo.id });
    } catch (err) {
      onError(errorText(err));
    }
  };

  const groups = STATUS_ORDER.map((status) => ({ status, tasks: tasks.filter((t) => t.status === status) })).filter(
    (g) => g.tasks.length > 0,
  );

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-11 shrink-0 items-center border-b px-3">
        <span className="truncate text-sm font-semibold">Agent Orchestrator</span>
      </div>

      {/* Project picker: filters the task list below */}
      <div className="flex shrink-0 items-center gap-1 border-b p-2">
        <Select
          value={projectFilter}
          onValueChange={(v) => (v === NEW_PROJECT ? onNewProject() : onProjectFilter(v))}
        >
          <SelectTrigger size="sm" className="min-w-0 flex-1 gap-1.5 text-xs">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All tasks</SelectItem>
            <SelectItem value="none">Tasks without a project</SelectItem>
            {projects.length > 0 && <SelectSeparator />}
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.title}
              </SelectItem>
            ))}
            <SelectSeparator />
            <SelectItem value={NEW_PROJECT}>
              <Plus className="size-3.5" /> New project…
            </SelectItem>
          </SelectContent>
        </Select>
        {activeProject && (
          <Button
            variant={selection?.kind === "project" && selection.id === activeProject.id ? "secondary" : "ghost"}
            size="icon"
            className="size-7 shrink-0"
            title="Project instructions and settings"
            onClick={() => onSelect({ kind: "project", id: activeProject.id })}
          >
            <Settings2 className="size-3.5" />
          </Button>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-2">
          {/* Tasks, grouped by what needs attention */}
          <section>
            <SectionHeader
              title="Tasks"
              action={{
                label: repos.length ? "New task (⌘N)" : "Add a repo first",
                disabled: !repos.length,
                onClick: onNewTask,
              }}
            />
            {connection === "connected" && tasks.length === 0 && (
              <p className="px-2 py-1 text-xs text-muted-foreground/70">
                {!repos.length
                  ? "Add a repo below, then create a task."
                  : activeProject
                    ? `No tasks in ${activeProject.title} yet. Press + to start one.`
                    : "No tasks yet. Press + to start one."}
              </p>
            )}
            <div className="space-y-2">
              {groups.map((group) => (
                <div key={group.status}>
                  <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">
                    {statusLabel(group.status)} · {group.tasks.length}
                  </div>
                  <ul className="space-y-0.5">
                    {group.tasks.map((task) => (
                      <li key={task.id}>
                        <button
                          onClick={() => onSelect({ kind: "task", id: task.id })}
                          className={cn(
                            "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent",
                            selection?.kind === "task" && selection.id === task.id &&
                              "bg-sidebar-accent text-sidebar-accent-foreground",
                          )}
                        >
                          <StatusDot status={task.status} className="mt-1.5" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{task.title}</span>
                            <span className="mt-0.5 flex flex-wrap gap-1">
                              {projectFilter === "all" && task.projectId && (
                                <span className="rounded bg-primary/15 px-1 text-[10px] text-primary">
                                  {projectName(task.projectId)}
                                </span>
                              )}
                              {task.repos.map((r) => (
                                <span
                                  key={r.repoId}
                                  className="rounded bg-muted px-1 font-mono text-[10px] text-muted-foreground"
                                >
                                  {repoName(r.repoId)}
                                </span>
                              ))}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Repos registered with the app */}
          <section>
            <SectionHeader title="Repos" action={{ label: "Add repo", onClick: addRepo }} />
            {connection === "connected" && repos.length === 0 && (
              <div className="px-2 py-2">
                <Button size="sm" variant="outline" onClick={addRepo} className="w-full gap-1.5">
                  <FolderGit2 className="size-3.5" /> Add a git repo
                </Button>
              </div>
            )}
            <ul className="space-y-0.5">
              {repos.map((repo) => {
                const count = tasks.filter((t) => t.repos.some((r) => r.repoId === repo.id)).length;
                return (
                  <li key={repo.id}>
                    <button
                      onClick={() => onSelect({ kind: "repo", id: repo.id })}
                      title={repo.repoPath}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent",
                        selection?.kind === "repo" && selection.id === repo.id &&
                          "bg-sidebar-accent text-sidebar-accent-foreground",
                      )}
                    >
                      <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate">{repo.name}</span>
                      {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </ScrollArea>

      <div
        className="flex h-8 shrink-0 items-center gap-2 border-t px-3 text-xs text-muted-foreground"
        title={connectionError ?? undefined}
      >
        <span
          className={cn(
            "size-1.5 rounded-full",
            connection === "connected" && "bg-emerald-500",
            connection === "connecting" && "animate-pulse bg-amber-500",
            connection === "error" && "bg-red-500",
          )}
        />
        {connection === "connected" ? "Daemon connected" : connection === "connecting" ? "Connecting…" : "Daemon unreachable, retrying"}
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  action,
}: {
  title: string;
  action: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <div className="flex items-center justify-between px-2 pb-1">
      <span className="text-xs font-semibold text-muted-foreground">{title}</span>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        title={action.label}
        disabled={action.disabled}
        onClick={action.onClick}
      >
        <Plus className="size-3.5" />
      </Button>
    </div>
  );
}
