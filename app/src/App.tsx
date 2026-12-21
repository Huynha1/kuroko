import { useEffect, useRef, useState } from "react";
import { closeTaskBrowsers } from "@/lib/browserPark";
import { usePanelRef } from "react-resizable-panels";
import { MessageSquarePlus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar, SidebarRail } from "@/components/Sidebar";
import { SettingsView } from "@/components/SettingsView";
import { listen } from "@tauri-apps/api/event";
import { TaskWorkspace } from "@/components/TaskWorkspace";
import { useUnreadWatcher } from "@/lib/unread";
import { ReplyToasts } from "@/components/ReplyToasts";
import { RepoView } from "@/components/RepoView";
import { ProjectView } from "@/components/ProjectView";
import { NewTaskDialog } from "@/components/NewTaskDialog";
import { NewProjectDialog } from "@/components/NewProjectDialog";
import { RemoveTaskDialog } from "@/components/RemoveTaskDialog";
import { CompleteTaskDialog } from "@/components/CompleteTaskDialog";
import { UpdateNotice } from "@/components/UpdateNotice";
import { IssuesView } from "@/components/IssuesView";
import { PullRequestsView } from "@/components/PullRequestsView";
import { useOrderedProjects } from "@/lib/projectOrder";
import { RenameTaskDialog } from "@/components/RenameTaskDialog";
import { AppearanceDialog } from "@/components/AppearanceDialog";
import { UsageDialog } from "@/components/UsageDialog";
import { useDaemonState } from "@/hooks/useDaemonState";
import type { JiraIssueDetail, ProjectFilter, Selection } from "@/types";
import { daemon, errorText } from "@/lib/daemon";
import { NO_PROJECT, isShown, loadFilter, saveFilter } from "@/lib/projectFilter";

const SIDEBAR_KEY = "sidebar:collapsed";
const SIDEBAR_WIDTH_KEY = "sidebar:width";

/** The sidebar's last open width (pixels), so showing it again restores it. */
function savedSidebarWidth(): number {
  try {
    const w = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
    return w >= 200 && w <= 420 ? w : 260;
  } catch {
    return 260;
  }
}

let sidebarAnimationTimer: ReturnType<typeof setTimeout> | undefined;
/** Turns on the panel width transition (index.css) for one hide/show. */
function animateSidebar() {
  const root = document.documentElement;
  root.classList.add("sidebar-animating");
  clearTimeout(sidebarAnimationTimer);
  sidebarAnimationTimer = setTimeout(() => root.classList.remove("sidebar-animating"), 260);
}

const SELECTION_KEY = "kuroko.selection";

/** Whether keys are going to text: a text box, an editable area, or a terminal. */
function typingSomewhere(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.closest(".xterm")) return true;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "range", "color"].includes(el.type);
}

/** The task, repo or project open last time (checked against what still exists once loaded). */
const ISSUES_KEY = "kuroko.issuesOpen";

function loadSelection(): Selection {
  try {
    const v = JSON.parse(localStorage.getItem(SELECTION_KEY) ?? "null");
    return v && (v.kind === "task" || v.kind === "repo" || v.kind === "project") && typeof v.id === "string" ? v : null;
  } catch {
    return null;
  }
}

export default function App() {
  const { projects: unordered, repos, tasks, chats, approvals, naming, connection, error: connectionError, settings: agentSettings, account } = useDaemonState();
  // In the user's order (dragged in the sidebar) or A to Z, everywhere they're listed.
  const projects = useOrderedProjects(unordered);
  // A chat that replies while you're elsewhere is marked unread, with a chime.
  useUnreadWatcher(chats);
  // A deleted task's browser pages (kept hidden while you're elsewhere) close at once.
  const knownTasks = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (connection !== "connected") return;
    const now = new Set(tasks.map((t) => t.id));
    for (const id of knownTasks.current ?? []) if (!now.has(id)) closeTaskBrowsers(id);
    knownTasks.current = now;
  }, [tasks, connection]);
  // What's open survives reloading the interface (⌘⇧R) and restarting the app.
  const [selection, setSelection] = useState<Selection>(loadSelection);
  useEffect(() => {
    try {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(selection));
    } catch {
      // only remembered until the next reload
    }
  }, [selection]);
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>(loadFilter);
  const [newTask, setNewTask] = useState<{ projectId?: string | null; repoIds?: string[]; ticket?: JiraIssueDetail } | null>(null);
  // The Issues page (Jira) or the Pull requests page (GitHub) in place of the open task; choosing
  // anything in the sidebar leaves it. Remembered across reloads, like the open task.
  const [page, setPage] = useState<"issues" | "prs" | null>(() => {
    try {
      const v = localStorage.getItem(ISSUES_KEY);
      return v === "1" ? "issues" : v === "prs" ? "prs" : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(ISSUES_KEY, page === "issues" ? "1" : page === "prs" ? "prs" : "0");
    } catch {
      // only remembered until the next reload
    }
  }, [page]);
  const issuesOpen = page === "issues";
  const setIssuesOpen = (open: boolean) => setPage(open ? "issues" : null);
  const select = (s: Selection) => {
    setIssuesOpen(false);
    setSelection(s);
  };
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

  // Something just created and opened: the list it belongs to may not have it yet.
  const awaiting = useRef<string | null>(null);
  const openNew = (s: NonNullable<Selection>) => {
    awaiting.current = s.id;
    setIssuesOpen(false);
    setSelection(s);
  };

  // Keep a valid selection as tasks and repos come and go.
  useEffect(() => {
    if (task || repo || project) {
      awaiting.current = null;
      return;
    }
    // Wait for it rather than jumping to the first task (a new project's page, then ⌘N,
    // used to land in whatever task that was).
    if (connection !== "connected" || (selection && selection.id === awaiting.current)) return;
    if (tasks.length) setSelection({ kind: "task", id: tasks[0].id });
    else if (repos.length) setSelection({ kind: "repo", id: repos[0].id });
    else setSelection(null);
  }, [task, repo, project, tasks, repos, connection, selection]);

  // Settings cover the whole window; what you had open stays loaded underneath
  // (terminals attached, tabs as they were), so Back (or Esc) is instant.
  // ⌘, comes from the app menu (works wherever focus is), see lib.rs.
  const [settings, setSettings] = useState<{ section?: string; closing?: boolean } | null>(null);
  const showSettings = (section?: string) => setSettings({ section });
  const openSettings = () => showSettings();
  /** Fades out first (150 ms), then goes away. */
  const closeSettings = () => {
    setSettings((s) => (s ? { ...s, closing: true } : s));
    setTimeout(() => setSettings((s) => (s?.closing ? null : s)), 150);
  };
  useEffect(() => {
    const unlisten = listen<string>("open-settings", ({ payload }) => showSettings(payload || undefined));
    return () => void unlisten.then((fn) => fn());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * The New task dialog, starting empty: no project or repos unless the place it was
   * opened from says so (a project's + or page, a repo's page; ⌘N on a project's page).
   * The sidebar's top + doesn't guess from what happens to be selected.
   */
  const openNewTask = (repoId?: string, projectId?: string) => {
    setNewTask({ projectId: projectId ?? null, repoIds: repoId ? [repoId] : undefined });
  };


  /**
   * ⌘T on a task's chat: a new untitled task with no repos, in the same project
   * (or none), opened at once; it's named from its first message.
   */
  const quickTask = async (projectId: string | null) => {
    try {
      const t = await daemon.createTask("", [], projectId);
      reveal(projectId);
      openNew({ kind: "task", id: t.id });
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** ⌘T with no task open: a new untitled chat task with no repos or project. */
  const newChat = async () => {
    try {
      const t = await daemon.createChat();
      // New chats have no project, so make sure "No project" is shown in the sidebar.
      reveal(null);
      openNew({ kind: "task", id: t.id });
    } catch (err) {
      setError(errorText(err));
    }
  };

  // ── Sidebar: hide to a slim rail (button or ⌘B), remembered across restarts ──
  const sidebarRef = usePanelRef();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (sidebarCollapsed) sidebarRef.current?.collapse();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0");
    } catch {
      // storage unavailable: just not remembered
    }
  }, [sidebarCollapsed]);
  /** Hide/show with a short slide (only on toggle, never while dragging the edge). */
  const toggleSidebar = () => {
    const p = sidebarRef.current;
    if (!p) return;
    animateSidebar();
    if (p.isCollapsed()) p.resize(savedSidebarWidth());
    else p.collapse();
  };
  /** Opens the sidebar if needed, then focuses its search (⌘F with the sidebar hidden). */
  const openSearch = () => {
    if (sidebarRef.current?.isCollapsed()) {
      animateSidebar();
      sidebarRef.current.resize(savedSidebarWidth());
    }
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyK", key: "k", metaKey: true, bubbles: true })),
      ),
    );
  };

  // Other parts of the app can open a task (e.g. Settings → Skills, after asking Claude to change one).
  useEffect(() => {
    const onOpen = (e: Event) => {
      closeSettings();
      reveal(null);
      openNew({ kind: "task", id: (e as CustomEvent<string>).detail });
    };
    window.addEventListener("ao:open-task", onOpen);
    return () => window.removeEventListener("ao:open-task", onOpen);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Other parts of the app can open a settings section (e.g. the chat's status line).
  useEffect(() => {
    const onOpen = (e: Event) => showSettings((e as CustomEvent<string>).detail);
    window.addEventListener("ao:settings", onOpen);
    return () => window.removeEventListener("ao:settings", onOpen);
  }, []);

  useEffect(() => {
    // e.code, not e.key: shortcuts pressed inside a browser tab's page arrive as
    // synthetic events that only carry the code.
    const onKey = (e: KeyboardEvent) => {
      // ⌘⌥N: a new project (⌘⇧N is the side panel's notes).
      if (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey && e.code === "KeyN") {
        e.preventDefault();
        setNewProjectOpen(true);
        return;
      }
      if (!e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "KeyT" && !e.shiftKey && !task && connection === "connected") {
        // With a task open, its workspace handles ⌘T (a terminal, or a new task in its project).
        e.preventDefault();
        // On a project's page: a task in that project; elsewhere a chat with no project.
        if (project) void quickTask(project.id);
        else void newChat();
      } else if (e.code === "KeyR" && e.shiftKey) {
        // ⌘⇧R reloads the app's interface (⌘R alone is for reloading a web page tab).
        // Agents keep running: they live in the background process.
        e.preventDefault();
        window.location.reload();
      } else if (e.code === "KeyN" && !e.shiftKey) {
        e.preventDefault();
        // On a project's page, or with one of its tasks open, the new task starts in that project.
        openNewTask(undefined, project?.id ?? task?.projectId ?? undefined);
      } else if (e.code === "Comma" && !e.shiftKey) {
        e.preventDefault();
        openSettings();
      } else if (e.code === "KeyB" && !e.shiftKey) {
        e.preventDefault();
        toggleSidebar();
      } else if (e.code === "Backspace" && !e.shiftKey && selection?.kind === "task" && !typingSomewhere()) {
        // ⌘⌫ removes the open task (after the usual confirmation), as in Finder. Not
        // while typing (there ⌘⌫ deletes to the start of the line) or in a terminal.
        e.preventDefault();
        setRemovingTaskId(selection.id);
      } else if ((e.code === "KeyK" || (e.code === "KeyF" && !task)) && !e.shiftKey && sidebarCollapsed && !document.activeElement?.closest(".xterm")) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <TooltipProvider>
      <div className="relative h-screen w-screen overflow-clip bg-background text-foreground">
        {/* Settings cover the app (which stays loaded underneath) and animate in and out. */}
        {settings && (
          <SettingsView
            connection={connection}
            agentSettings={agentSettings}
            account={account}
            section={settings.section}
            closing={!!settings.closing}
            onBack={closeSettings}
          />
        )}
        {/* No strip along the bottom edge (it read as a grey gap under the black terminal
            tab): the bars at the bottom pad themselves instead, to clear the rounded corners. */}
        <div className="h-full w-full bg-sidebar">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel
            panelRef={sidebarRef}
            defaultSize={savedSidebarWidth()}
            minSize={200}
            maxSize={420}
            collapsible
            collapsedSize={44}
            groupResizeBehavior="preserve-pixel-size"
            className="overflow-hidden"
            onResize={(size) => {
              setSidebarCollapsed(size.inPixels < 100);
              if (size.inPixels >= 200) {
                try {
                  localStorage.setItem(SIDEBAR_WIDTH_KEY, String(Math.round(size.inPixels)));
                } catch {
                  // not remembered
                }
              }
            }}
          >
            {sidebarCollapsed ? (
              <SidebarRail
                connection={connection}
                onExpand={toggleSidebar}
                onNewTask={() => openNewTask()}
                onNewProject={() => setNewProjectOpen(true)}
                onSearch={openSearch}
                onSettings={openSettings}
                onIssues={() => setIssuesOpen(true)}
                onPullRequests={() => setPage("prs")}
              />
            ) : (
            <Sidebar
              naming={naming}
              chats={chats}
              approvals={approvals}
              onToggleSidebar={toggleSidebar}
              onOpenSettings={openSettings}
              projects={projects}
              repos={repos}
              tasks={tasks}
              projectFilter={projectFilter}
              onProjectFilter={setProjectFilter}
              onNewProject={() => setNewProjectOpen(true)}
              connection={connection}
              connectionError={connectionError}
              selection={page ? null : selection}
              onSelect={select}
              issuesOpen={issuesOpen}
              onOpenIssues={() => setIssuesOpen(true)}
              prsOpen={page === "prs"}
              onOpenPullRequests={() => setPage("prs")}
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
            )}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel minSize={400}>
                {issuesOpen ? (
                  <IssuesView
                    tasks={tasks}
                    onOpenTask={(id) => select({ kind: "task", id })}
                    onStartTask={(ticket) => setNewTask({ projectId: null, ticket })}
                  />
                ) : page === "prs" ? (
                  <PullRequestsView tasks={tasks} onOpenTask={(id) => select({ kind: "task", id })} />
                ) : task ? (
                  <TaskWorkspace
                    task={task}
                    sidebarOpen={!sidebarCollapsed}
                    projects={projects}
                    repos={repos}
                    chats={chats}
                    approvals={approvals}
                    naming={naming}
                    onOpenProject={(id) => setSelection({ kind: "project", id })}
                    onEditAppearance={editAppearance}
                    active={!settings}
                    sideModel={agentSettings.sideModel}
                    onRemove={() => setRemovingTaskId(task.id)}
                    onNewTask={() => void quickTask(task.projectId ?? null)}
                    onError={setError}
                  />
                ) : project ? (
                  <ProjectView
                    project={project}
                    repos={repos}
                    tasks={tasks}
                    onOpenTask={(id) => setSelection({ kind: "task", id })}
                    onOpenRepo={(id) => setSelection({ kind: "repo", id })}
                    onNewTask={() => openNewTask(undefined, project.id)}
                    onRemoved={() => setSelection(null)}
                    onEditAppearance={() => editAppearance("project", project.id)}
                    onError={setError}
                  />
                ) : repo ? (
                  <RepoView
                    repo={repo}
                    tasks={tasks}
                    onOpenTask={(id) => setSelection({ kind: "task", id })}
                    onNewTask={() => openNewTask(repo.id)}
                    onRemoved={() => setSelection(null)}
                    onError={setError}
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center duration-300 animate-in fade-in-0">
                    {connection === "connected" ? (
                      <>
                        <MessageSquarePlus className="size-7 text-muted-foreground/60" />
                        <p className="text-sm font-medium">{tasks.length ? "Pick a task, or start a new one" : "Start a task to get going"}</p>
                        <p className="max-w-72 text-xs leading-relaxed text-muted-foreground">
                          A task is a chat with Claude, with its own copy of any repos you give it.
                        </p>
                        <Button size="sm" onClick={() => openNewTask()} className="mt-1 gap-1.5">
                          <Plus className="size-3.5" /> New task
                          <kbd className="ml-1 font-sans text-[11px] opacity-60">⌘N</kbd>
                        </Button>
                      </>
                    ) : (
                      <p className="text-sm text-muted-foreground">Connecting to the daemon…</p>
                    )}
                  </div>
                )}
          </ResizablePanel>
        </ResizablePanelGroup>
        </div>

        {error && (
          <div className="fixed right-4 bottom-4 z-50 flex max-w-md items-start gap-3 rounded-md border border-destructive/40 bg-background px-4 py-3 text-sm shadow-lg">
            <span className="flex-1 text-destructive">{error}</span>
            <button onClick={() => setError(null)} className="text-muted-foreground hover:text-foreground">
              <X className="size-4" />
            </button>
          </div>
        )}
      </div>

      <UsageDialog />
      <NewTaskDialog
        open={newTask !== null}
        onOpenChange={(o) => !o && setNewTask(null)}
        projects={projects}
        repos={repos}
        defaultProjectId={newTask?.projectId}
        defaultRepoIds={newTask?.repoIds}
        ticket={newTask?.ticket}
        onCreated={(t) => {
          reveal(t.projectId);
          openNew({ kind: "task", id: t.id });
        }}
      />
      <NewProjectDialog
        open={newProjectOpen}
        onOpenChange={setNewProjectOpen}
        onCreated={(p) => {
          reveal(p.id);
          openNew({ kind: "project", id: p.id });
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
      <CompleteTaskDialog tasks={tasks} repos={repos} onError={setError} />
      <UpdateNotice chats={chats} />
      {/* The sidebar hidden: replies show as cards instead of its unread markers. */}
      <ReplyToasts
        active={sidebarCollapsed}
        tasks={tasks}
        chats={chats}
        onOpen={(taskId) => {
          if (sidebarRef.current?.isCollapsed()) toggleSidebar();
          closeSettings();
          reveal(tasks.find((t) => t.id === taskId)?.projectId ?? null);
          openNew({ kind: "task", id: taskId });
        }}
      />
    </TooltipProvider>
  );
}
