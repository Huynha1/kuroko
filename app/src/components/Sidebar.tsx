import { Fragment, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { JiraIcon } from "@/components/JiraIcon";
import { SpotifyIcon } from "@/components/SpotifyIcon";
import { SpotifyPlayer } from "@/components/SpotifyPlayer";
import { sidebarCollapsed } from "@/lib/sidebarState";
import { openSideTab } from "@/lib/sidePanel";
import { useNowPlaying, useSpotifySettings } from "@/lib/spotify";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { AppWindow, ArrowRight, BarChart3, ChevronRight, Clock, SquareTerminal, FolderGit2, FolderPlus, GitPullRequest, Loader2, PanelLeftClose, Pencil, PanelLeftOpen, Plus, RotateCcw, Search, Settings, Settings2, X } from "lucide-react";
import { ItemIcon } from "@/lib/appearance";
import { LabelPill, UrgentMark } from "@/lib/labels";
import { LabelQuickPicker } from "@/components/LabelQuickPicker";
import { NO_PROJECT, isShown, singleProject } from "@/lib/projectFilter";
import { moveProject, useProjectSort } from "@/lib/projectOrder";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { OffscreenGlow } from "@/components/OffscreenGlow";
import { ProjectPicker } from "@/components/ProjectPicker";
import { ProjectMenu, RepoMenu, TaskMenu } from "@/components/SidebarMenus";
import { useLastSent } from "@/lib/recent";
import { STATUS_ORDER, StatusDot, statusLabel } from "@/components/StatusBadge";
import { SplitIcon } from "@/components/SplitPanes";
import { canOpenBeside, paneOf, type Split } from "@/lib/splitView";
import type { TabAsk } from "@/lib/windowBus";
import { UnreadDot } from "@/components/UnreadDot";
import { useUnread } from "@/lib/unread";
import { useDraftTasks } from "@/lib/composerDrafts";
import { kindOf } from "@/lib/background";
import { devUrl, openDevServer, upFor, whereRuns } from "@/lib/devServers";
import { leaveAnimation, useLeaving } from "@/lib/leaving";
import { chatWorkingSince, formatShort, useElapsed } from "@/lib/duration";
import { WAIT, WaitIcon, waitKind, type WaitKind } from "@/lib/waiting";
import { daemon, deletesIn, errorText } from "@/lib/daemon";
import { openUsage } from "@/components/UsageDialog";
import { cn } from "@/lib/utils";
import { GatewaySwitcher } from "@/components/GatewaySwitcher";
import type { Connection } from "@/hooks/useDaemonState";
import type { ApprovalRequest, Chat, Project, ProjectFilter, Repo, Selection, Task } from "@/types";

const COLLAPSED_KEY = "sidebar:collapsedProjects";
const COMPLETED_OPEN_KEY = "sidebar:completedOpen";
const REPOS_OPEN_KEY = "sidebar:reposOpen";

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
  /** The two tasks side by side, if there's a split view. */
  split: Split | null;
  onOpenBeside: (taskId: string) => void;
  onCloseSplit: () => void;
  /** The tasks in their own windows, not shown here. */
  windows: ReadonlySet<string>;
  /** The task whose window just closed (`n`: a new number each time). */
  landed: { id: string; n: number } | null;
  onOpenWindow: (id: string) => void;
  onBringBack: (id: string) => void;
  /** Closes its window without opening the task here. */
  onCloseWindow: (id: string) => void;
  /** Opens something in the side panel of a task in its own window. */
  onShowTabThere: (id: string, tab: TabAsk) => void;
  onNewTask: () => void;
  onNewProject: () => void;
  onNewTaskWithRepo: (repoId: string) => void;
  onNewTaskInProject: (projectId: string) => void;
  onRenameTask: (id: string) => void;
  onRemoveTask: (id: string) => void;
  onProjectRemoved: (id: string) => void;
  onEditAppearance: (kind: "task" | "project", id: string) => void;
  onToggleSidebar: () => void;
  onOpenSettings: () => void;
  /** The Issues page (Jira): open now, and how to open it. */
  issuesOpen?: boolean;
  onOpenIssues?: () => void;
  prsOpen?: boolean;
  onOpenPullRequests?: () => void;
  onError: (message: string) => void;
  /** Task ids whose title is being generated (shown shimmering). */
  naming?: string[];
  /** To tell what a waiting task is waiting for. */
  chats?: Chat[];
  approvals?: ApprovalRequest[];
}

export function Sidebar({
  projects,
  repos,
  tasks: liveTasks,
  projectFilter,
  onProjectFilter,
  connection,
  connectionError,
  selection,
  onSelect,
  split,
  onOpenBeside,
  onCloseSplit,
  windows,
  landed,
  onOpenWindow,
  onBringBack,
  onCloseWindow,
  onShowTabThere,
  onNewTask,
  onNewProject,
  onNewTaskWithRepo,
  onNewTaskInProject,
  onRenameTask,
  onRemoveTask,
  onProjectRemoved,
  onEditAppearance,
  onToggleSidebar,
  onOpenSettings,
  issuesOpen,
  onOpenIssues,
  prsOpen,
  onOpenPullRequests,
  onError,
  naming = [],
  chats = [],
  approvals = [],
}: Props) {
  // Removed tasks linger a moment to animate out (lib/leaving.ts).
  const { items: allTasks, leaving } = useLeaving(liveTasks);
  const repoName = (id: string) => repos.find((r) => r.id === id)?.name ?? "?";
  const projectName = (id: string | null) => projects.find((p) => p.id === id)?.title;
  const activeProject = projects.find((p) => p.id === singleProject(projectFilter));

  // Spotify opens in a task's side panel: the one you're in, else the latest (shown first).
  const spotify = useSpotifySettings();
  const nowPlaying = useNowPlaying();
  const spotifyTask = selection?.kind === "task" ? selection.id : (liveTasks.find((t) => !t.completedAt)?.id ?? null);
  const openSpotify = () => {
    if (!spotifyTask) return;
    if (!(selection?.kind === "task" && selection.id === spotifyTask)) onSelect({ kind: "task", id: spotifyTask });
    openSideTab(spotifyTask, "spotify");
  };

  // Search: matches title, ticket, task name, branch, project and repo names.
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const q = query.trim().toLowerCase();
  const matches = (t: Task) =>
    !q ||
    [t.title, t.name, t.ticketKey ?? "", t.branch, projectName(t.projectId) ?? "", ...t.repos.map((r) => repoName(r.repoId))]
      .some((v) => v.toLowerCase().includes(q));

  const shownTasks = allTasks.filter((t) => isShown(projectFilter, t.projectId)).filter(matches);
  // Completed tasks live in their own section at the bottom, newest first.
  const tasks = shownTasks.filter((t) => !t.completedAt);
  const completedTasks = shownTasks
    .filter((t) => t.completedAt)
    .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  const [completedOpen, setCompletedOpen] = useState(() => {
    try {
      return localStorage.getItem(COMPLETED_OPEN_KEY) === "1";
    } catch {
      return false;
    }
  });
  // The Repositories list folds away too (open unless you've folded it).
  const [reposOpen, setReposOpen] = useState(() => {
    try {
      return localStorage.getItem(REPOS_OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const toggleReposOpen = () =>
    setReposOpen((o) => {
      try {
        localStorage.setItem(REPOS_OPEN_KEY, o ? "0" : "1");
      } catch {
        // not remembered
      }
      return !o;
    });
  const toggleCompletedOpen = () =>
    setCompletedOpen((o) => {
      try {
        localStorage.setItem(COMPLETED_OPEN_KEY, o ? "0" : "1");
      } catch {
        // not remembered
      }
      return !o;
    });

  const visibleRepos = repos.filter((r) => !q || r.name.toLowerCase().includes(q));

  // ⌘K focuses search; so does ⌘F when no task is open (in a task, ⌘F finds in the chat,
  // terminal or page, and the task stops it reaching here). Not while a terminal has focus.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!e.metaKey || e.shiftKey || (k !== "f" && k !== "k") || e.defaultPrevented || document.activeElement?.closest(".xterm")) return;
      if (sidebarCollapsed()) return; // App shows the sidebar first, then sends the key again.
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Project groups the user folded away in the All tasks view.
  // Dragging a task onto a project's group moves it there ("none": out of any project).
  // Done with pointer events, not HTML drag and drop: Tauri's own file-drop handling
  // (used to attach files in chats) keeps HTML drag events from reaching the page.
  const [dragged, setDragged] = useState<Task | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [dragAt, setDragAt] = useState<{ x: number; y: number } | null>(null);
  const startDrag = (e: React.PointerEvent, task: Task) => {
    if (e.button !== 0 || !byProject) return;
    const from = { x: e.clientX, y: e.clientY };
    let moving = false;
    let target: string | null = null;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
      if (!moving) {
        moving = true;
        setDragged(task);
        document.documentElement.classList.add("no-select");
      }
      setDragAt({ x: ev.clientX, y: ev.clientY });
      const zone = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-drop-project]");
      const key = zone?.dataset.dropProject ?? null;
      target = key && key !== (task.projectId ?? "none") ? key : null;
      setDropOn(target);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moving) return;
      document.documentElement.classList.remove("no-select");
      // The release would also click the task: swallow that one click.
      // (Released elsewhere, there's no click: the listener goes after this event.)
      const swallow = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      setDragged(null);
      setDropOn(null);
      setDragAt(null);
      if (target) {
        const projectId = target === "none" ? null : target;
        void daemon.setTaskProject(task.id, projectId).catch((err) => onError(errorText(err)));
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  // Dragging a project's heading moves the project (its order is kept on this Mac).
  // Off while projects are sorted A to Z, and while searching (not every group shows).
  const projectSort = useProjectSort();
  const [movingProject, setMovingProject] = useState<Project | null>(null);
  /** Where it would land: before the shown group with this index (the count: after the last). */
  const [projectSlot, setProjectSlot] = useState<number | null>(null);
  const startProjectDrag = (e: React.PointerEvent, project: Project, groups: Project[]) => {
    if (e.button !== 0 || projectSort === "alphabetical" || q) return;
    const from = { x: e.clientX, y: e.clientY };
    const at = groups.findIndex((p) => p.id === project.id);
    let moving = false;
    let slot: number | null = null;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
      if (!moving) {
        moving = true;
        setMovingProject(project);
        document.documentElement.classList.add("no-select");
      }
      setDragAt({ x: ev.clientX, y: ev.clientY });
      const rects = [...document.querySelectorAll<HTMLElement>("[data-project-group]")].map((el) => el.getBoundingClientRect());
      // Above the middle of a group's heading: before that group.
      let i = rects.findIndex((r) => ev.clientY < r.top + 14);
      if (i === -1) i = rects.length;
      // Before or just after itself changes nothing: no line.
      slot = i === at || i === at + 1 ? null : i;
      setProjectSlot(slot);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (!moving) return;
      document.documentElement.classList.remove("no-select");
      const swallow = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      setMovingProject(null);
      setProjectSlot(null);
      setDragAt(null);
      if (slot == null) return;
      // Place it among all projects (some may be filtered out): before the group it was
      // dropped above, or just after the last shown one.
      const rest = projects.filter((p) => p.id !== project.id);
      const index = slot < groups.length ? rest.findIndex((p) => p.id === groups[slot!].id) : rest.findIndex((p) => p.id === groups[groups.length - 1].id) + 1;
      moveProject(projects, project.id, index);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const slotLine = <div className="pointer-events-none -my-1 h-0.5 rounded-full bg-sky-500 duration-100 animate-in fade-in-0" />;

  /**
   * A group a task can be dropped on. While a task is dragged, the others it could go to
   * get a faint dashed outline; the one under the pointer lights up and swells a touch.
   */
  const dropZone = (projectId: string | null, className?: string) => {
    const key = projectId ?? "none";
    const can = !!dragged && key !== (dragged.projectId ?? "none");
    return {
      "data-drop-project": key,
      className: cn(
        "rounded-md outline outline-1 outline-offset-2 outline-transparent transition-[background-color,outline-color,scale,box-shadow] duration-200 ease-out",
        can && "outline-dashed outline-sky-500/30",
        dropOn === key && "scale-[1.02] bg-sky-500/10 shadow-[0_0_0_1px_rgb(14_165_233/0.7),0_4px_16px_-4px_rgb(14_165_233/0.35)] outline-transparent",
        className,
      ),
    };
  };
  // Where the dragged task would land, for its label.
  const dropProject = dropOn && dropOn !== "none" ? projects.find((p) => p.id === dropOn) : null;

  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const toggleCollapsed = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        // storage unavailable: folding just isn't remembered
      }
      return next;
    });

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

  // Urgent tasks first, then by what needs attention.
  // Tasks that notified you (a reply you haven't seen) go to the top of their group.
  // Opening one marks it read: it keeps its place while it's open, so it doesn't jump
  // away under the pointer, and settles back once you move to another task.
  const unread = useUnread();
  const drafts = useDraftTasks();
  const unreadTasks = new Set(chats.filter((c) => unread.has(c.id)).map((c) => c.taskId));
  // The list (for its edge glow), and what changes which rows want a look.
  const listRoot = useRef<HTMLDivElement>(null);
  const attnKey = tasks.map((t) => `${t.id}:${t.status}:${unreadTasks.has(t.id) ? 1 : 0}`).join(",");
  const openTaskId = selection?.kind === "task" ? selection.id : null;
  // Decided on the render the task opens, before anything marks it read.
  const held = useRef<{ open: string | null; top: boolean }>({ open: null, top: false });
  if (held.current.open !== openTaskId) held.current = { open: openTaskId, top: !!openTaskId && unreadTasks.has(openTaskId) };
  const notified = (t: Task) => unreadTasks.has(t.id) || (held.current.top && held.current.open === t.id);

  // When you last sent each task a message (any of its chats; never: when it was made).
  const lastSent = useLastSent();
  const recency = new Map<string, number>();
  for (const t of tasks) recency.set(t.id, Date.parse(t.createdAt) || 0);
  for (const c of chats) {
    const at = lastSent[c.id];
    if (at && at > (recency.get(c.taskId) ?? 0)) recency.set(c.taskId, at);
  }
  // Then urgent tasks, then ones waiting on you or stopped with an error, then the ones
  // you've worked with most recently.
  const pressing = (t: Task) => t.status === "needs_approval" || t.status === "error";
  const byStatus = (a: Task, b: Task) =>
    Number(notified(b)) - Number(notified(a)) ||
    Number(b.urgent) - Number(a.urgent) ||
    Number(pressing(b)) - Number(pressing(a)) ||
    (recency.get(b.id) ?? 0) - (recency.get(a.id) ?? 0);

  // Several projects shown: one group per project (then tasks without one), most
  // urgent first. Just one project, or only "No project": grouped by status.
  const shownProjects = projects.filter((p) => isShown(projectFilter, p.id));
  const byProject = shownProjects.length + (isShown(projectFilter, null) ? 1 : 0) > 1;
  const projectGroups = byProject
    ? shownProjects
        .map((p) => ({ project: p, tasks: tasks.filter((t) => t.projectId === p.id).sort(byStatus) }))
        .filter((g) => !q || g.tasks.length > 0 || g.project.title.toLowerCase().includes(q))
    : [];
  const looseTasks = byProject ? tasks.filter((t) => !t.projectId).sort(byStatus) : [];
  const statusGroups = byProject
    ? []
    : STATUS_ORDER.map((status) => ({ status, tasks: tasks.filter((t) => t.status === status).sort(byStatus) })).filter(
        (g) => g.tasks.length > 0,
      );


  /** What a task waiting on you is waiting for: a question, a plan, or an approval. */
  const waitOf = (task: Task) =>
    task.status === "needs_approval"
      ? (waitKind(approvals.filter((a) => chats.find((c) => c.id === a.chatId)?.taskId === task.id)) ?? "approval")
      : null;

  const taskItem = (task: Task) => {
    const wait = waitOf(task);
    const done = !!task.completedAt;
    const splitPane = paneOf(split, task.id);
    const ownWindow = windows.has(task.id);
    // A chat of this task replied while you were elsewhere (lib/unread.ts).
    const unreadChats = chats.filter((c) => c.taskId === task.id && unread.has(c.id));
    const isUnread = unreadChats.length > 0;
    // Replied and not seen yet (not while a chat is working or waiting on you, which show
    // themselves). Subagents still running in the background don't hide a reply.
    const chatBusy = chats.some((c) => c.taskId === task.id && (c.status === "running" || c.status === "queued"));
    const replied = isUnread && !wait && !chatBusy;
    // Commands Claude left running (a dev server, a build): shown so you know something's going on.
    const allCommands = chats.filter((c) => c.taskId === task.id).flatMap((c) => (c.background ?? []).filter((b) => kindOf(b) !== "subagent"));
    // Dev servers (anything listening on a port from the task's folder): their own line. A
    // background command that is one of them isn't listed again as a command.
    const servers = done ? [] : (task.devServers ?? []);
    const backgroundServers = servers.filter((s) => !s.terminal).length;
    const commands = backgroundServers && allCommands.length <= backgroundServers ? [] : allCommands;
    // What it wants from you, for the list's edge glow when it's scrolled out of sight.
    const attn = wait ? "needs" : isUnread && task.status === "error" ? "error" : replied ? "replied" : undefined;
    return (
    <li
      key={task.id}
      data-attn={attn}
      ref={leaving.has(task.id) ? leaveAnimation : undefined}
      // Only while the sidebar shows projects: drop it on one to move the task there.
      onPointerDown={(e) => startDrag(e, task)}
      className={cn(
        "group/task relative",
        landed?.id === task.id && (landed.n % 2 ? "row-landed-a" : "row-landed-b"),
        leaving.has(task.id) && "pointer-events-none",
        done && "opacity-60 transition-opacity hover:opacity-100",
        dragged?.id === task.id && "opacity-40",
      )}
    >
      {/* Its window just closed: the row lights up as it settles back in the list. */}
      {landed?.id === task.id && <span key={landed.n} aria-hidden className="row-landed-glow pointer-events-none absolute inset-0 z-10 rounded-md" />}
      <TaskMenu
        task={task}
        projects={projects}
        chats={chats.filter((c) => c.taskId === task.id)}
        onOpen={() => onSelect({ kind: "task", id: task.id })}
        onOpenBeside={!ownWindow && canOpenBeside({ selection, split }, task.id) ? () => onOpenBeside(task.id) : undefined}
        onCloseSplit={onCloseSplit}
        splitPane={splitPane}
        ownWindow={ownWindow}
        onOpenWindow={() => onOpenWindow(task.id)}
        onBringBack={() => onBringBack(task.id)}
        onRename={() => onRenameTask(task.id)}
        onRemove={() => onRemoveTask(task.id)}
        onError={onError}
      >
        <button
          onClick={() => onSelect({ kind: "task", id: task.id })}
          // Hover: its full name first (the row cuts long ones short), then where it stands.
          title={[task.title, ownWindow ? "In its own window (click to go to it)" : null, wait ? WAIT[wait].label : statusLabel(task.status), task.repos.length ? `Repos: ${task.repos.map((r) => repoName(r.repoId)).join(", ")}` : null, task.repos.length && task.branch ? `Branch: ${task.branch}` : null].filter(Boolean).join("\n")}
          className={cn(
            // On hover the title makes room for the label button instead of running under it.
            done ? "group-hover/task:pr-10 group-focus-within/task:pr-10" : "group-hover/task:pr-8",
            "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors duration-200 hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent/60 data-[state=open]:ring-1 data-[state=open]:ring-sky-500/70",
            selection?.kind === "task" && selection.id === task.id && "bg-sidebar-accent text-sidebar-accent-foreground",
            // On screen too, in the other half of the split view.
            splitPane && selection?.kind === "task" && selection.id !== task.id && "bg-sidebar-accent/45",
            // Waiting on you: hard to miss.
            wait && cn("ring-1 ring-inset", WAIT[wait].ring),
            // A reply you haven't seen: tinted, with an edge, so it stands out in a long list.
            replied && "bg-sky-500/[0.08] shadow-[inset_2px_0_0_0] shadow-sky-400/80 hover:bg-sky-500/15",
          )}
        >
          {wait ? (
            <WaitIcon kind={wait} className="mt-0.5" />
          ) : isUnread && task.status !== "running" && task.status !== "queued" ? (
            <UnreadDot className="mt-0.5" />
          ) : (
            <TaskStatusIcon status={task.status} />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              {task.urgent && <UrgentMark />}
              <span key={task.title} className={cn("truncate duration-300 animate-in fade-in-0", naming.includes(task.id) && "shimmer-text", isUnread && "font-semibold text-foreground")}>
                {task.title}
              </span>
              {/* Something typed in its message box and not sent (not on the open task: you can see it). */}
              {drafts.has(task.id) && !(selection?.kind === "task" && (selection.id === task.id || splitPane)) && (
                <span title="Unsent message" className="flex shrink-0 items-center text-orange-400">
                  <Pencil className="size-3" />
                </span>
              )}
              {splitPane && (
                <span title={`In the split view, on the ${splitPane === "main" ? "left" : "right"}`} className="ml-auto flex shrink-0 items-center text-sky-400">
                  <SplitIcon pane={splitPane} />
                </span>
              )}
              {ownWindow && (
                // The row pointed at: a ✕ in the icon's place (always showing, it would read as deleting the task).
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={`Close the window of ${task.title}`}
                  title="Close its window (the task stays here, and its agent keeps running)"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseWindow(task.id);
                  }}
                  className="-my-0.5 ml-auto flex size-5 shrink-0 items-center justify-center rounded text-sky-400 transition-colors group-hover/task:text-muted-foreground hover:bg-muted hover:text-foreground!"
                >
                  <AppWindow className="size-3.5 group-hover/task:hidden" />
                  <X className="hidden size-3.5 group-hover/task:block" />
                </span>
              )}
            </span>
            {/* Its ticket, under the title so the title keeps the row's width (tasks started from
                Issues keep it apart from the title; older titles that lead with it show it there). */}
            {task.ticketKey && !task.title.toUpperCase().startsWith(task.ticketKey) && (
              <span title={`Jira ticket ${task.ticketKey}`} className="block truncate font-mono text-[10px] leading-4 text-muted-foreground">
                {task.ticketKey}
              </span>
            )}
            {wait && <span className={cn("mt-0.5 block text-[11px] font-medium", WAIT[wait].text)}>{WAIT[wait].label}</span>}
            {replied && <RepliedAgo chats={unreadChats} />}
            {commands.length > 0 && (
              <span
                role="button"
                tabIndex={-1}
                title={`Running in the background:\n${commands.map((c) => c.description).join("\n")}\n\nClick to see the output`}
                onClick={(e) => {
                  // Opens the task with its Agents tab, where the output and Stop are.
                  e.stopPropagation();
                  onSelect({ kind: "task", id: task.id });
                  if (ownWindow) onShowTabThere(task.id, { what: "agents" });
                  else openSideTab(task.id, "agents");
                }}
                className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-sky-400/90 hover:text-sky-300"
              >
                <SquareTerminal className="size-3 shrink-0" />
                <span className="truncate font-mono">{commands[0].description}</span>
                {commands.length > 1 && <span className="shrink-0">+{commands.length - 1}</span>}
              </span>
            )}
            {servers.length > 0 && (
              <span
                role="button"
                tabIndex={-1}
                title={`${servers.map((s) => `${s.ports.map((p) => devUrl(p)).join(", ")}: ${s.command}, ${whereRuns(s)}, up ${upFor(s)}`).join("\n")}\n\nClick to open it in the side panel`}
                onClick={(e) => {
                  // Opens the task with the page in its side panel.
                  e.stopPropagation();
                  onSelect({ kind: "task", id: task.id });
                  if (ownWindow) onShowTabThere(task.id, { what: "devServer", port: servers[0].ports[0] });
                  else openDevServer(task.id, servers[0].ports[0]);
                }}
                className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-emerald-400/90 hover:text-emerald-300"
              >
                <span className="size-1.5 shrink-0 rounded-full bg-emerald-400" />
                <span className="truncate font-mono">{servers.flatMap((s) => s.ports).map((p) => `localhost:${p}`).join(" ")}</span>
              </span>
            )}
            {done && <span className="mt-0.5 block text-[11px] text-muted-foreground">{deletesIn(task.completedAt!)}</span>}
            {task.status === "running" && <WorkingFor chats={chats.filter((c) => c.taskId === task.id)} />}
            {task.status === "queued" && <span className="mt-0.5 block text-[11px] text-muted-foreground">Waiting for a free slot</span>}
            {!done && task.status !== "running" && task.status !== "queued" && <GitTodo task={task} />}
            {/* The task's repos aren't listed here (long names made every row two or three lines
                tall): its header has them, and so does this row's tooltip. */}
            {task.label && (
              <span className="mt-0.5 flex flex-wrap items-center gap-1">
                <LabelPill label={task.label} />
              </span>
            )}
          </span>
        </button>
      </TaskMenu>
      {done ? (
        <button
          title="Reopen"
          onClick={() => void daemon.setTaskCompleted(task.id, false).catch((err) => onError(errorText(err)))}
          // Shown on hover (or keyboard focus), so the title has the whole row the rest of the time.
          className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within/task:opacity-100 group-hover/task:opacity-100 hover:bg-sidebar-accent hover:text-foreground focus-visible:opacity-100"
        >
          <RotateCcw className="size-4" />
        </button>
      ) : (
        <LabelQuickPicker task={task} onError={onError} className="absolute top-1 right-1" />
      )}
    </li>
  );
  };

  const nothingShown =
    tasks.length === 0 && projectGroups.length === 0 && connection === "connected";

  return (
    <div className="flex h-full min-w-[200px] flex-col bg-sidebar text-sidebar-foreground duration-200 animate-in fade-in-0">
      <div className="flex h-11 shrink-0 items-center border-b pr-1.5 pl-3">
        <span className="flex-1 truncate text-sm font-semibold">Kuroko</span>
        <IconButton title="Hide sidebar (⌘B)" onClick={onToggleSidebar}>
          <PanelLeftClose className="size-4" />
        </IconButton>
      </div>

      {/* One bar: project filter | search, then New project. */}
      <div className="flex shrink-0 items-center gap-1 border-b p-2">
        <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-input shadow-xs transition-colors focus-within:border-sky-500/70 dark:bg-input/30">
          <ProjectPicker
            projects={projects}
            tasks={liveTasks}
            value={projectFilter}
            onChange={onProjectFilter}
            onOpenProject={(id) => onSelect({ kind: "project", id })}
            onNewTaskInProject={onNewTaskInProject}
            onNewProject={onNewProject}
            onProjectRemoved={onProjectRemoved}
            onError={onError}
          />
          <Search className="ml-2 size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setQuery("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search  ⌘K"
            className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-xs outline-none placeholder:text-muted-foreground/70"
          />
          {query && (
            <button
              onClick={() => setQuery("")}
              title="Clear search (Esc)"
              className="mr-1 flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <Tooltip delayDuration={300}>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" className="size-8 shrink-0" aria-label="New project" onClick={onNewProject}>
              <FolderPlus className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            New project <kbd className="font-sans opacity-60">⌘⌥N</kbd>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Pages: Issues (Jira) and Pull requests (GitHub), as rows under search, out of the footer. */}
      {(onOpenIssues || onOpenPullRequests) && (
        <nav className="flex shrink-0 flex-col gap-px border-b px-1.5 py-1.5" aria-label="Pages">
          {onOpenIssues && (
            <PageRow icon={<JiraIcon className="size-3.5" />} label="Issues" title="Your Jira tickets" active={!!issuesOpen} onClick={onOpenIssues} />
          )}
          {onOpenPullRequests && (
            <PageRow
              icon={<GitPullRequest className="size-3.5" />}
              label="Pull requests"
              title="Yours on GitHub, and those waiting on your review"
              active={!!prsOpen}
              onClick={onOpenPullRequests}
            />
          )}
        </nav>
      )}

      {/* What the project filter shows when it's narrowed to one (or nothing): the
          filter button is icon-only. With several, the group headings already say. */}
      {projectFilter && projectFilter.length <= 1 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-2 py-1.5 text-xs">
          <span className="mr-0.5 text-muted-foreground">Showing</span>
          {projectFilter.length === 0 && <span className="text-muted-foreground/70">nothing</span>}
          {[...projects.filter((p) => isShown(projectFilter, p.id)), ...(isShown(projectFilter, null) ? [null] : [])].map(
            (p) => (
              <span
                key={p?.id ?? "none"}
                className="flex max-w-full min-w-0 items-center gap-1 rounded-md bg-sidebar-accent py-0.5 pr-0.5 pl-1.5"
              >
                {p && <ItemIcon icon={p.icon} color={p.color} className="size-3" />}
                <span className={cn("truncate", !p && "text-muted-foreground")}>{p ? p.title : "No project"}</span>
                <button
                  title="Hide"
                  onClick={() => onProjectFilter(projectFilter.filter((k) => k !== (p?.id ?? NO_PROJECT)))}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </span>
            ),
          )}
          <button
            onClick={() => onProjectFilter(null)}
            className="ml-auto shrink-0 text-muted-foreground transition-colors hover:text-foreground hover:underline"
          >
            Show all
          </button>
        </div>
      )}

      {/* The list, with a glow on its edge while a task that needs a look is scrolled out of sight. */}
      <div ref={listRoot} className="relative flex min-h-0 flex-1 flex-col">
      <OffscreenGlow root={listRoot} watch={attnKey} />
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-5 p-2">
          <section>
            <SectionHeader
              title="Tasks"
              action={{
                label: "New task (⌘N)",
                onClick: onNewTask,
              }}
            />
            {nothingShown && (
              <p className="px-2 py-1 text-xs text-muted-foreground/70">
                {projectFilter?.length === 0
                  ? "No projects ticked in the filter."
                  : q
                  ? `No tasks match "${query.trim()}".`
                  : activeProject
                      ? `No tasks in ${activeProject.title} yet. Press + to start one.`
                      : "No tasks yet. Press + to start one."}
              </p>
            )}

            {/* The task being dragged, following the pointer. On the page itself: over the chat too. */}
            {movingProject && dragAt && (
              createPortal(
                <div
                  className="pointer-events-none fixed z-50 flex max-w-56 items-center gap-1.5 truncate rounded-md border bg-popover px-2 py-1 text-xs shadow-lg"
                  style={{ left: dragAt.x + 12, top: dragAt.y + 8 }}
                >
                  <ItemIcon icon={movingProject.icon} color={movingProject.color} className="size-3" />
                  <span className="truncate">{movingProject.title}</span>
                </div>,
                document.body,
              )
            )}
            {dragged && dragAt && (
              createPortal(
                <div
                  className={cn(
                    "pointer-events-none fixed z-50 flex max-w-60 flex-col gap-0.5 rounded-md border bg-popover px-2 py-1 text-xs shadow-lg transition-colors duration-150 animate-in fade-in-0 zoom-in-90",
                    dropOn && "border-sky-500/70",
                  )}
                  style={{ left: dragAt.x + 12, top: dragAt.y + 8 }}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">{dragged.title || "Untitled task"}</span>
                  </span>
                  {/* Where it goes if let go here. */}
                  {dropOn && (
                    <span key={dropOn} className="flex min-w-0 items-center gap-1 text-[11px] text-sky-400 duration-150 animate-in fade-in-0 slide-in-from-top-1">
                      <ArrowRight className="size-3 shrink-0" />
                      {dropProject ? (
                        <>
                          <span className="shrink-0">Move to</span>
                          <ItemIcon icon={dropProject.icon} color={dropProject.color} className="size-3" />
                          <span className="truncate font-medium">{dropProject.title}</span>
                        </>
                      ) : (
                        <span>Take out of its project</span>
                      )}
                    </span>
                  )}
                </div>,
                document.body,
              )
            )}

            {/* All tasks: grouped by project */}
            <div className="space-y-2">
              {projectGroups.map(({ project, tasks: groupTasks }, groupIndex) => {
                const isCollapsed = collapsed.has(project.id) && !q; // searching shows every match
                // Collapsed, its tasks with a reply you haven't seen show on the project instead, so it's
                // clear which project the chime came from. Open, the tasks show their own.
                // A task waiting on you (approval, then plan, then question) shows as that, like the task's own row.
                const unseen = isCollapsed ? groupTasks.filter((t) => unreadTasks.has(t.id)).length : 0;
                const waits = isCollapsed ? groupTasks.map(waitOf).filter((w): w is WaitKind => !!w) : [];
                const projectWait = (["approval", "plan", "question"] as WaitKind[]).find((k) => waits.includes(k)) ?? null;
                const marked = unseen > 0 || projectWait !== null;
                return (
                  <Fragment key={project.id}>
                  {projectSlot === groupIndex && slotLine}
                  <div
                    data-project-group
                    {...dropZone(project.id, cn(movingProject?.id === project.id && "opacity-40"))}
                  >
                    <ProjectMenu
                      project={project}
                      tasks={liveTasks.filter((t) => t.projectId === project.id)}
                      onOpen={() => onSelect({ kind: "project", id: project.id })}
                      onFilter={() => onProjectFilter([project.id])}
                      onAppearance={() => onEditAppearance("project", project.id)}
                      onNewTask={() => onNewTaskInProject(project.id)}
                      onRemoved={() => onProjectRemoved(project.id)}
                      onError={onError}
                    >
                      <div
                        onPointerDown={(e) => startProjectDrag(e, project, projectGroups.map((g) => g.project))}
                        className={cn(
                          "group flex h-7 items-center gap-1 rounded-md pr-1 pl-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-accent/60 data-[state=open]:ring-1 data-[state=open]:ring-sky-500/70",
                          selection?.kind === "project" && selection.id === project.id && "bg-sidebar-accent text-foreground",
                        )}
                      >
                        <button
                          onClick={() => toggleCollapsed(project.id)}
                          className="flex min-w-0 flex-1 items-center gap-1 text-left"
                          title={isCollapsed ? "Expand" : "Collapse"}
                        >
                          <ChevronRight
                            className={cn("size-3.5 shrink-0 transition-transform duration-200", !isCollapsed && "rotate-90")}
                          />
                          <ItemIcon icon={project.icon} color={project.color} />
                          <span className={cn("truncate", marked ? "font-semibold text-foreground" : "text-foreground/90")}>{project.title}</span>
                          {/* The count only while collapsed: open, its tasks are right there. */}
                          {isCollapsed && <span className="shrink-0 font-normal text-muted-foreground/70 duration-150 animate-in fade-in-0">{groupTasks.length}</span>}
                        </button>
                        {/* At the row's end, where the hover buttons go: they take its place on hover. */}
                        <span className="relative flex shrink-0 items-center">
                        {marked && (
                          <span
                            title={
                              projectWait
                                ? `${WAIT[projectWait].label}${waits.length > 1 ? ` (${waits.length} tasks waiting on you)` : ""}`
                                : `${unseen} task${unseen === 1 ? "" : "s"} with a reply you haven't seen`
                            }
                            className="pointer-events-none absolute right-0.5 flex transition-opacity duration-150 group-hover:opacity-0"
                          >
                            {projectWait ? <WaitIcon kind={projectWait} className="m-px" /> : <UnreadDot />}
                          </span>
                        )}
                        <span className="flex shrink-0 items-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                          <IconButton title="New task in this project" onClick={() => onNewTaskInProject(project.id)}>
                            <Plus className="size-3.5" />
                          </IconButton>
                          <IconButton
                            title="Project instructions and settings"
                            onClick={() => onSelect({ kind: "project", id: project.id })}
                          >
                            <Settings2 className="size-3.5" />
                          </IconButton>
                        </span>
                        </span>
                      </div>
                    </ProjectMenu>
                    {!isCollapsed && (
                      <ul className="mt-0.5 space-y-0.5 pl-3">
                        {groupTasks.length === 0 ? (
                          <li className="px-2 py-1 text-xs text-muted-foreground/60">No tasks yet</li>
                        ) : (
                          groupTasks.map(taskItem)
                        )}
                      </ul>
                    )}
                  </div>
                  </Fragment>
                );
              })}
              {projectSlot === projectGroups.length && slotLine}

              {/* While a task in a project is dragged, this is where it goes to leave it. */}
              {(looseTasks.length > 0 || (dragged?.projectId && projectGroups.length > 0)) && (
                <div {...dropZone(null)}>
                  {projectGroups.length > 0 && (
                    <div className="flex h-7 items-center gap-1 px-1 text-xs font-medium text-muted-foreground">
                      <span className="pl-1">No project</span>
                    </div>
                  )}
                  <ul className={cn("space-y-0.5", projectGroups.length > 0 && "pl-3")}>{looseTasks.map(taskItem)}</ul>
                </div>
              )}

              {/* One project, or tasks without a project: grouped by status */}
              {statusGroups.map((group) => (
                <div key={group.status}>
                  <div className="px-2 pt-1 pb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground/80 uppercase">
                    {statusLabel(group.status)} · {group.tasks.length}
                  </div>
                  <ul className="space-y-0.5">{group.tasks.map(taskItem)}</ul>
                </div>
              ))}
            </div>
          </section>

          {/* Completed tasks, deleted a week after completion */}
          {completedTasks.length > 0 && (
            <section className="order-last">
              <button
                onClick={toggleCompletedOpen}
                className="flex w-full items-center gap-1 px-2 pb-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
                title="Completed tasks are deleted a week after you complete them (unless they have uncommitted changes)"
              >
                <ChevronRight className={cn("size-3.5 transition-transform duration-150", completedOpen && "rotate-90")} />
                Completed
                {!completedOpen && <span className="font-normal text-muted-foreground/70 duration-150 animate-in fade-in-0">{completedTasks.length}</span>}
              </button>
              {completedOpen && (
                <ul className="space-y-0.5 duration-150 animate-in fade-in-0">{completedTasks.map(taskItem)}</ul>
              )}
            </section>
          )}

          {/* Repos registered with the app */}
          <section>
            {/* No + while the big "Add a git repository" button below does the same. */}
            <SectionHeader
              title="Repositories"
              action={connection === "connected" && repos.length === 0 ? undefined : { label: "Add repository", onClick: addRepo }}
              fold={repos.length > 0 ? { open: reposOpen, onToggle: toggleReposOpen, count: visibleRepos.length } : undefined}
            />
            {connection === "connected" && repos.length === 0 && (
              <div className="px-2 py-2">
                <Button size="sm" variant="outline" onClick={addRepo} className="w-full gap-1.5">
                  <FolderGit2 className="size-3.5" /> Add a git repository
                </Button>
              </div>
            )}
            <ul key={reposOpen ? "open" : "folded"} className="space-y-0.5 duration-150 animate-in fade-in-0">
              {/* Folded: just the repo you're looking at, if any. */}
              {visibleRepos.filter((repo) => reposOpen || (selection?.kind === "repo" && selection.id === repo.id)).map((repo) => {
                const count = liveTasks.filter((t) => t.repos.some((r) => r.repoId === repo.id)).length;
                return (
                  <li key={repo.id}>
                    <RepoMenu
                      repo={repo}
                      taskCount={liveTasks.filter((t) => t.repos.some((r) => r.repoId === repo.id)).length}
                      onOpen={() => onSelect({ kind: "repo", id: repo.id })}
                      onNewTask={() => onNewTaskWithRepo(repo.id)}
                      onRemoved={() => selection?.kind === "repo" && selection.id === repo.id && onSelect(null)}
                      onError={onError}
                    >
                    <button
                      onClick={() => onSelect({ kind: "repo", id: repo.id })}
                      title={repo.repoPath}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent data-[state=open]:bg-sidebar-accent/60 data-[state=open]:ring-1 data-[state=open]:ring-sky-500/70 transition-colors",
                        selection?.kind === "repo" && selection.id === repo.id &&
                          "bg-sidebar-accent text-sidebar-accent-foreground",
                      )}
                    >
                      <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate">{repo.name}</span>
                      {count > 0 && <span className="text-xs text-muted-foreground">{count}</span>}
                    </button>
                    </RepoMenu>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </ScrollArea>
      </div>

      {/* Spotify, once something's playing (in place of its button below). */}
      <SpotifyPlayer onOpen={openSpotify} />

      {/* Footer: settings, usage, the gateway, and the daemon's status. */}
      <div className="flex h-[46px] shrink-0 items-center gap-2 border-t pr-3 pl-1.5 text-xs text-muted-foreground">
        <button
          onClick={onOpenSettings}
          title="Settings (⌘,)"
          aria-label="Settings"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <Settings className="size-4" />
        </button>
        <button
          onClick={openUsage}
          title="Usage"
          aria-label="Usage"
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
        >
          <BarChart3 className="size-4" />
        </button>
        {/* Spotify, until something plays (then the player above takes its place). */}
        {spotify.enabled && !nowPlaying && (
          <button
            onClick={openSpotify}
            title={spotifyTask ? "Spotify: opens in this task's side panel, and plays on across tasks" : "Spotify: start a task first (it opens in a task's side panel)"}
            aria-label="Spotify"
            disabled={!spotifyTask}
            className="flex size-7 items-center justify-center rounded-md transition-colors hover:bg-sidebar-accent disabled:opacity-40"
          >
            <SpotifyIcon className="size-4" />
          </button>
        )}
        {/* Which gateway Claude Code goes through, and a menu to switch (with gateways set up). */}
        <GatewaySwitcher />
        <span className="flex-1" />
        {/* Connected: just the dot (room for the gateway); otherwise what's wrong, in words. */}
        <span
          className="flex min-w-0 shrink-0 items-center gap-1.5"
          title={connectionError ?? (connection === "connected" ? "Daemon connected" : undefined)}
        >
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              connection === "connected" && "bg-emerald-500",
              connection === "connecting" && "animate-pulse bg-amber-500",
              connection === "error" && "bg-red-500",
            )}
          />
          {connection !== "connected" && <span className="truncate">{connection === "connecting" ? "Connecting…" : "Daemon unreachable"}</span>}
        </span>
      </div>
    </div>
  );
}

function SectionHeader({
  title,
  action,
  fold,
}: {
  title: string;
  action?: { label: string; onClick: () => void; disabled?: boolean };
  /** A list that folds away: the title toggles it (with a count while folded). */
  fold?: { open: boolean; onToggle: () => void; count: number };
}) {
  return (
    // As tall with or without the button, so the list below doesn't shift.
    <div className="flex min-h-7 items-center justify-between px-2 pb-1">
      {fold ? (
        <button
          onClick={fold.onToggle}
          title={fold.open ? `Fold away ${title.toLowerCase()}` : `Show ${title.toLowerCase()}`}
          className="-ml-0.5 flex items-center gap-1 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronRight className={cn("size-3.5 transition-transform duration-150", fold.open && "rotate-90")} />
          {title}
          {!fold.open && <span className="font-normal text-muted-foreground/70 duration-150 animate-in fade-in-0">{fold.count}</span>}
        </button>
      ) : (
        <span className="text-xs font-semibold text-muted-foreground">{title}</span>
      )}
      {action && <Button
        variant="ghost"
        size="icon"
        className="size-6"
        title={action.label}
        disabled={action.disabled}
        onClick={action.onClick}
      >
        <Plus className="size-3.5" />
      </Button>}
    </div>
  );
}

/** A page in the sidebar's list under search: icon and name, highlighted while it's open. */
function PageRow({ icon, label, title, active, onClick }: { icon: React.ReactNode; label: string; title: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
        active && "bg-sidebar-accent font-medium text-foreground",
      )}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
    >
      {children}
    </button>
  );
}

/** The sidebar when hidden: a slim rail to bring it back, plus the most used actions. */
export function SidebarRail({
  connection,
  onExpand,
  onNewTask,
  onNewProject,
  onSearch,
  onSettings,
  onIssues,
  onPullRequests,
}: {
  connection: Connection;
  onExpand: () => void;
  onNewTask: () => void;
  onNewProject: () => void;
  onSearch: () => void;
  onSettings: () => void;
  /** The Issues page (shown once Jira is connected). */
  onIssues?: () => void;
  onPullRequests?: () => void;
}) {
  return (
    <div className="flex h-full flex-col items-center gap-1 bg-sidebar py-2 text-sidebar-foreground duration-200 animate-in fade-in-0">
      <RailButton title="Show sidebar (⌘B)" onClick={onExpand}>
        <PanelLeftOpen className="size-4" />
      </RailButton>
      <div className="my-1 h-px w-6 bg-border" />
      <RailButton title="Search (⌘K)" onClick={onSearch}>
        <Search className="size-4" />
      </RailButton>
      <RailButton title="New task (⌘N)" onClick={onNewTask}>
        <Plus className="size-4" />
      </RailButton>
      <RailButton title="New project (⌘⌥N)" onClick={onNewProject}>
        <FolderPlus className="size-4" />
      </RailButton>
      {(onIssues || onPullRequests) && <div className="my-1 h-px w-6 bg-border" />}
      {onIssues && (
        <RailButton title="Issues: your Jira tickets" onClick={onIssues}>
          <JiraIcon className="size-4" />
        </RailButton>
      )}
      {onPullRequests && (
        <RailButton title="Pull requests" onClick={onPullRequests}>
          <GitPullRequest className="size-4" />
        </RailButton>
      )}
      <div className="flex-1" />
      <RailButton title="Usage" onClick={openUsage}>
        <BarChart3 className="size-4" />
      </RailButton>
      <RailButton title="Settings (⌘,)" onClick={onSettings}>
        <Settings className="size-4" />
      </RailButton>
      <span
        title={connection === "connected" ? "Daemon connected" : connection === "connecting" ? "Connecting…" : "Daemon unreachable"}
        className={cn(
          "mb-1 size-1.5 rounded-full",
          connection === "connected" && "bg-emerald-500",
          connection === "connecting" && "animate-pulse bg-amber-500",
          connection === "error" && "bg-red-500",
        )}
      />
    </div>
  );
}

function RailButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground"
    >
      {children}
    </button>
  );
}

/** "Replied · 2m ago": the latest unseen reply, under the title. */
function RepliedAgo({ chats }: { chats: Chat[] }) {
  const at = Math.max(...chats.map((c) => Date.parse(c.updatedAt)).filter((t) => !Number.isNaN(t)));
  const ago = useElapsed(Number.isFinite(at) ? at : null);
  return (
    <span className="mt-0.5 block text-[11px] font-medium text-sky-400">
      {!Number.isFinite(at) || ago < 60_000 ? "Replied just now" : `Replied · ${formatShort(ago)} ago`}
    </span>
  );
}

/** "Working for 3m": since the task's first chat still working started. */
/**
 * What the task still has to do in git: files to commit, commits to push, commits behind
 * its base (rebase). Read in the background for every task; nothing shown once all's done.
 */
function GitTodo({ task }: { task: Task }) {
  const g = task.git;
  if (!g) return null;
  const parts = [
    g.uncommitted > 0 && `${g.uncommitted} file${g.uncommitted === 1 ? "" : "s"} to commit`,
    g.unpushed > 0 && `↑ ${g.unpushed} to push`,
    g.behind > 0 && `↓ ${g.behind} behind ${g.base}`,
  ].filter((p): p is string => !!p);
  if (!parts.length) return null;
  const tip = [
    g.uncommitted > 0 && `${g.uncommitted} changed file${g.uncommitted === 1 ? "" : "s"} not committed yet.`,
    g.unpushed > 0 && `${g.unpushed} commit${g.unpushed === 1 ? "" : "s"} not pushed to GitHub.`,
    g.behind > 0 && `${g.base} has ${g.behind} commit${g.behind === 1 ? "" : "s"} this branch doesn't: rebase before the pull request.`,
  ].filter(Boolean).join("\n");
  return (
    <span title={tip} className="mt-0.5 block truncate text-[11px] text-amber-400/90">
      {parts.join(" · ")}
    </span>
  );
}

function WorkingFor({ chats }: { chats: Chat[] }) {
  const starts = chats.map(chatWorkingSince).filter((t): t is number => t != null);
  const since = starts.length ? Math.min(...starts) : null;
  const elapsed = useElapsed(since);
  return (
    <span className="shimmer-text mt-0.5 block text-[11px] tabular-nums">
      {since == null ? "Working…" : `Working for ${formatShort(elapsed)}`}
    </span>
  );
}

/** A task's state at a glance: a spinner while an agent works (waiting tasks use WaitIcon). */
function TaskStatusIcon({ status }: { status: Task["status"] }) {
  if (status === "running") return <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-sky-400" />;
  if (status === "queued") return <Clock className="mt-0.5 size-3.5 shrink-0 text-sky-400/70" />;
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center">
      <StatusDot status={status} className="mt-1.5" />
    </span>
  );
}
