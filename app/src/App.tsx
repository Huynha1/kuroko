import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { closeTaskBrowsers } from "@/lib/browserPark";
import { SidebarOr, setSidebarCollapsed, sidebarCollapsed } from "@/lib/sidebarState";
import { flushSync } from "react-dom";
import { usePanelRef } from "react-resizable-panels";
import { MessageSquarePlus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Sidebar, SidebarRail } from "@/components/Sidebar";
import { SettingsView } from "@/components/SettingsView";
import { listen } from "@tauri-apps/api/event";
import { TaskWorkspace } from "@/components/TaskWorkspace";
import { CoveredChat, SplitPanes } from "@/components/SplitPanes";
import { setPanelOpen, usePanelOpen } from "@/lib/sidePanel";
import { closePane, coveredPane, focusPane, loadSplit, openBeside, otherPane, paneOf, prune, saveSplit, show, type Pane, type View } from "@/lib/splitView";
import { setViewingElsewhere, unreadNow, useUnreadWatcher } from "@/lib/unread";
import { closeWindow, inOwnWindow, noteWindow, openWindow, saveBounds, useChatWindows } from "@/lib/chatWindows";
import { giveTask, receiveTask } from "@/lib/handover";
import { setDraftElsewhere } from "@/lib/composerDrafts";
import { openGateway } from "@/lib/keyBadge";
import { bringToFront } from "@/lib/bringToFront";
import { typingSomewhere } from "@/lib/typing";
import { onWindowMessage, tellWindows, type OpenAsk, type TabAsk, type WindowMessage } from "@/lib/windowBus";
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
import type { JiraIssueDetail, ProjectFilter, Selection, Task } from "@/types";
import { daemon, errorText } from "@/lib/daemon";
import { NO_PROJECT, isShown, loadFilter, saveFilter } from "@/lib/projectFilter";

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

const SELECTION_KEY = "kuroko.selection";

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
    for (const id of knownTasks.current ?? []) {
      if (now.has(id)) continue;
      closeTaskBrowsers(id);
      // Its own window has nothing left to show.
      if (inOwnWindow(id)) void closeWindow(id).catch(() => {});
      saveBounds(id, null);
    }
    knownTasks.current = now;
  }, [tasks, connection]);
  // What's open survives reloading the interface (⌘⇧R) and restarting the app.
  const [view, setView] = useState<View>(() => {
    const selection = loadSelection();
    return { selection, split: loadSplit(selection) };
  });
  const viewRef = useRef(view);
  const { selection, split } = view;
  const changeView = (next: View) => {
    if (next === viewRef.current) return;
    viewRef.current = next;
    setView(next);
  };
  useEffect(() => saveSplit(split), [split]);
  /** Puts the keyboard in a half's message box (once it has drawn, and any menu has closed). */
  const focusChat = (pane: Pane) => {
    const go = () => {
      if (viewRef.current.split?.focus !== pane || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const half = document.querySelector(`[data-split-pane="${pane}"]`);
      if (half && !half.contains(document.activeElement)) half.querySelector<HTMLElement>(".is-chat .cm-content")?.focus();
    };
    requestAnimationFrame(() => requestAnimationFrame(go));
    setTimeout(go, 220);
  };
  // The split view back after a restart: the keyboard goes to the half you were in.
  useEffect(() => {
    if (viewRef.current.selection?.kind === "task" && viewRef.current.split) setTimeout(() => viewRef.current.split && focusChat(viewRef.current.split.focus), 300);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /** Opens something. In a split view a task takes the active half's place, or is gone to if it's in it. */
  const setSelection = (s: Selection) => {
    // In its own window: that comes forward, and what's open here stays.
    if (s?.kind === "task" && inOwnWindow(s.id)) return showWindow(s.id);
    const before = viewRef.current;
    const next = show(before, s);
    const sp = next.split;
    if (sp && next.selection?.kind === "task") {
      // Both chats on show: the other's side panel makes way, and so does a new arrival's own.
      setPanelOpen(sp[otherPane(sp.focus)], false);
      if (before.split?.[sp.focus] !== sp[sp.focus]) setPanelOpen(sp[sp.focus], false);
    }
    changeView(next);
    if (sp && next.selection?.kind === "task") focusChat(sp.focus);
  };
  /** Right-click → Open to the side. */
  const openToSide = (id: string) => {
    const next = openBeside(viewRef.current, id);
    if (next === viewRef.current || !next.split) return;
    setPage(null);
    setPanelOpen(next.split.main, false);
    setPanelOpen(id, false);
    changeView(next);
    focusChat("side");
  };

  // ── Tasks in their own windows (right-click → Open in new window) ──
  const windows = useChatWindows();
  /** A window asked to close from here: its task opens here once it has. */
  const returning = useRef<string | null>(null);
  /** The task whose window just closed: its row lights up for a moment (`n`: each time anew). */
  const [landed, setLanded] = useState<{ id: string; n: number } | null>(null);
  useEffect(() => {
    if (!landed) return;
    const t = setTimeout(() => setLanded(null), 1000);
    return () => clearTimeout(t);
  }, [landed]);
  const showWindow = (id: string) => {
    const title = tasks.find((t) => t.id === id)?.title ?? "Kuroko";
    openWindow(id, title).then(
      // Already in view (a second screen, say), coming forward shows nothing: its edge lights up.
      // One only now opening isn't listening yet, so it doesn't.
      () => tellWindows({ kind: "flash", task: id }),
      (err) => {
        noteWindow(id, false);
        setError(errorText(err));
      },
    );
  };
  /** Stops showing a task here: the other half of a split view, else another task, takes its place. */
  const leaveTask = (id: string) => {
    let next = viewRef.current;
    const pane = paneOf(next.split, id);
    if (pane) next = closePane(next, pane);
    if (next.selection?.kind === "task" && next.selection.id === id) {
      const rest = tasks.filter((t) => t.id !== id && !inOwnWindow(t.id));
      const other = rest.find((t) => !t.completedAt) ?? rest[0];
      next = { ...next, selection: other ? { kind: "task", id: other.id } : null };
    }
    changeView(next);
  };
  const popOut = (id: string) => {
    noteWindow(id, true);
    leaveTask(id);
    showWindow(id);
  };
  /** `open`: its task opens here after (Move back to this window); else what's open here stays (the row's ✕). */
  const shutWindow = (id: string, open: boolean) => {
    if (open) returning.current = id;
    closeWindow(id).then(
      (had) => !had && closedRef.current(id),
      (err) => setError(errorText(err)),
    );
  };
  /** Something clicked in the sidebar for a task in its own window: shown in that window. */
  const showTabThere = (id: string, tab: TabAsk) => void tellWindows({ kind: "tab", task: id, tab });
  const openAsked = (ask: OpenAsk) => {
    bringToFront();
    if (ask.what === "settings") return showSettings(ask.section);
    if (ask.what === "gateway") return openGateway(ask.target);
    closeSettings();
    if (ask.what === "newProject") setNewProjectOpen(true);
    else if (ask.what === "project") select({ kind: "project", id: ask.id });
    else if (ask.quick) void quickTask(ask.projectId);
    else openNewTask(undefined, ask.projectId ?? undefined);
  };
  const windowClosed = (id: string) => {
    setViewingElsewhere(id, null);
    setDraftElsewhere(id, false);
    noteWindow(id, false);
    // Opened here next: that shows where it went. Otherwise its row does.
    if (returning.current !== id) return setLanded((l) => ({ id, n: (l?.n ?? 0) + 1 }));
    returning.current = null;
    bringToFront();
    select({ kind: "task", id });
  };
  const heardRef = useRef<(m: WindowMessage) => void>(() => {});
  heardRef.current = (m) => {
    if (m.kind === "hello") {
      // Its window is up (or reloaded): the task isn't shown here any more, so take what it had.
      const give = () => {
        closeTaskBrowsers(m.task);
        void tellWindows({ kind: "start", task: m.task, state: giveTask(m.task), unread: unreadNow() });
      };
      if (inOwnWindow(m.task)) return give();
      noteWindow(m.task, true);
      leaveTask(m.task);
      setTimeout(give, 50); // once it has gone from here
    } else if (m.kind === "viewing") setViewingElsewhere(m.task, m);
    else if (m.kind === "draft") setDraftElsewhere(m.task, m.has);
    else if (m.kind === "back") receiveTask(m.task, m.state);
    else if (m.kind === "open") openAsked(m.ask);
    else if (m.kind === "closed") windowClosed(m.task);
  };
  const closedRef = useRef(windowClosed);
  closedRef.current = windowClosed;
  const [listening, setListening] = useState(false);
  useEffect(() => {
    const off = onWindowMessage((m) => heardRef.current(m));
    const gone = listen<string>("chat-window-closed", ({ payload }) => closedRef.current(payload));
    void Promise.all([off, gone]).then(() => {
      setListening(true);
      void tellWindows({ kind: "mainReady" });
    });
    return () => {
      void off.then((stop) => stop());
      void gone.then((stop) => stop());
    };
  }, []);
  // The windows open last time come back, behind this one (after a reload they're still there).
  const restored = useRef(false);
  useEffect(() => {
    if (!listening || connection !== "connected" || restored.current) return;
    restored.current = true;
    for (const id of windows) {
      const t = tasks.find((x) => x.id === id);
      if (t) void openWindow(id, t.title, false).catch(() => noteWindow(id, false));
      else noteWindow(id, false);
    }
  }, [listening, connection]); // eslint-disable-line react-hooks/exhaustive-deps

  const closeHalf = (pane: Pane) => changeView(closePane(viewRef.current, pane));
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
    if (s?.kind === "task" && inOwnWindow(s.id)) return showWindow(s.id);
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

  const task = selection?.kind === "task" && !windows.has(selection.id) ? (tasks.find((t) => t.id === selection.id) ?? null) : null;
  const repo = selection?.kind === "repo" ? (repos.find((r) => r.id === selection.id) ?? null) : null;
  const project = selection?.kind === "project" ? (projects.find((p) => p.id === selection.id) ?? null) : null;

  // A split view shows with either of its tasks open (not under a project's or repo's page).
  const shownSplit = selection?.kind === "task" ? split : null;
  const mainOpen = usePanelOpen(shownSplit?.main ?? null);
  const sideOpen = usePanelOpen(shownSplit?.side ?? null);
  const coveredBefore = useRef<Pane | null>(null);
  const covered = shownSplit ? coveredPane(mainOpen, sideOpen, coveredBefore.current, shownSplit.focus) : null;
  useLayoutEffect(() => {
    coveredBefore.current = covered;
    if (!covered || !shownSplit) return;
    // One panel at a time, and you're in the half that has it.
    if (mainOpen && sideOpen) setPanelOpen(shownSplit[covered], false);
    changeView(focusPane(viewRef.current, otherPane(covered)));
  }, [covered, mainOpen, sideOpen, shownSplit]); // eslint-disable-line react-hooks/exhaustive-deps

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
    if (s.kind === "task" && inOwnWindow(s.id)) return showWindow(s.id);
    awaiting.current = s.id;
    setIssuesOpen(false);
    setSelection(s);
  };

  // One of the split view's tasks deleted: the other has the window to itself.
  useEffect(() => {
    if (connection !== "connected") return;
    changeView(prune(viewRef.current, (id) => id === awaiting.current || (tasks.some((t) => t.id === id) && !windows.has(id))));
  }, [tasks, connection, split, windows]);

  // Keep a valid selection as tasks and repos come and go.
  useEffect(() => {
    if (task || repo || project) {
      awaiting.current = null;
      return;
    }
    // Wait for it rather than jumping to the first task (a new project's page, then ⌘N,
    // used to land in whatever task that was).
    if (connection !== "connected" || (selection && selection.id === awaiting.current)) return;
    // Already moved on to the split view's other task (above).
    if (viewRef.current.selection !== selection) return;
    const first = tasks.find((t) => !windows.has(t.id));
    if (first) setSelection({ kind: "task", id: first.id });
    // Every task in its own window: nothing to show here.
    else if (tasks.length) setSelection(null);
    else if (repos.length) setSelection({ kind: "repo", id: repos[0].id });
    else setSelection(null);
  }, [task, repo, project, tasks, repos, connection, selection, windows]);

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
    const unlisten = listen<string>("open-settings", ({ payload }) => {
      showSettings(payload || undefined);
      // Chosen from the menu bar in a task's own window.
      if (!document.hasFocus()) bringToFront();
    });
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
  useEffect(() => {
    if (sidebarCollapsed()) sidebarRef.current?.collapse();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sidebarContent = useRef<HTMLDivElement>(null);
  const sidebarSlideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Shows with a short fade (index.css, .sidebar-enter), hides at once. The
   *  width changes in one step: easing it laid the whole window out again on every frame. */
  const toggleSidebar = () => {
    const p = sidebarRef.current;
    if (!p) return;
    const open = p.isCollapsed();
    const el = sidebarContent.current;
    clearTimeout(sidebarSlideTimer.current);
    el?.classList.remove("sidebar-enter");
    // The new width and contents together, so the fade starts with both in place.
    flushSync(() => {
      if (open) p.resize(savedSidebarWidth());
      else p.collapse();
      setSidebarCollapsed(!open);
    });
    if (!open || !el) return;
    void el.offsetWidth; // restart the animation
    el.classList.add("sidebar-enter");
    sidebarSlideTimer.current = setTimeout(() => el.classList.remove("sidebar-enter"), 260);
  };
  /** Opens the sidebar if needed, then focuses its search (⌘F with the sidebar hidden). */
  const openSearch = () => {
    if (sidebarRef.current?.isCollapsed()) toggleSidebar();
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
      } else if ((e.code === "KeyK" || (e.code === "KeyF" && !task)) && !e.shiftKey && sidebarCollapsed() && !document.activeElement?.closest(".xterm")) {
        e.preventDefault();
        openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const workspace = (t: Task, pane: Pane) => (
    <TaskWorkspace
      task={t}
      projects={projects}
      repos={repos}
      chats={chats}
      approvals={approvals}
      naming={naming}
      onOpenProject={(id) => setSelection({ kind: "project", id })}
      onEditAppearance={editAppearance}
      active={!settings && (!shownSplit || shownSplit.focus === pane)}
      onScreen={!settings && covered !== pane}
      split={
        shownSplit && {
          onClose: () => closeHalf(pane),
          onNeighbour: (dir) => {
            if (!covered && (dir === "left") === (pane === "side")) setSelection({ kind: "task", id: shownSplit[otherPane(pane)] });
          },
        }
      }
      sideModel={agentSettings.sideModel}
      onRemove={() => setRemovingTaskId(t.id)}
      onNewTask={() => void quickTask(t.projectId ?? null)}
      onError={setError}
    />
  );
  // A half whose task was just made may be a moment ahead of the list: blank until then.
  const inPane = (id: string, pane: Pane) => {
    const t = tasks.find((x) => x.id === id);
    return t ? workspace(t, pane) : <div className="h-full" />;
  };
  const coveredTask = covered && shownSplit ? tasks.find((t) => t.id === shownSplit[covered]) : undefined;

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
            <div ref={sidebarContent} className="h-full">
            <SidebarOr
              rail={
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
              }
            >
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
              split={split}
              onOpenBeside={openToSide}
              onCloseSplit={() => closeHalf("side")}
              windows={windows}
              landed={landed}
              onOpenWindow={popOut}
              onBringBack={(id) => shutWindow(id, true)}
              onCloseWindow={(id) => shutWindow(id, false)}
              onShowTabThere={showTabThere}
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
            </SidebarOr>
            </div>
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
                ) : task || (shownSplit && tasks.length > 0) ? (
                  <SplitPanes
                    main={shownSplit ? inPane(shownSplit.main, "main") : task && workspace(task, "main")}
                    side={shownSplit ? inPane(shownSplit.side, "side") : null}
                    covered={covered}
                    strip={
                      coveredTask && covered && (
                        <CoveredChat task={coveredTask} chats={chats} approvals={approvals} pane={covered} onShow={() => setSelection({ kind: "task", id: coveredTask.id })} />
                      )
                    }
                    onFocusPane={(pane) => changeView(focusPane(viewRef.current, pane))}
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
        tasks={tasks}
        chats={chats}
        onOpen={(taskId) => {
          if (inOwnWindow(taskId)) return showWindow(taskId);
          if (sidebarRef.current?.isCollapsed()) toggleSidebar();
          closeSettings();
          reveal(tasks.find((t) => t.id === taskId)?.projectId ?? null);
          openNew({ kind: "task", id: taskId });
        }}
      />
    </TooltipProvider>
  );
}
