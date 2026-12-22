import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Separator,
  TabCloseButton,
  TabsetMaximizeButton,
  Workspace,
  useTabListOverflow,
  useWorkspaceRef,
  type TabDropTarget,
  type TabNode,
  type TabsetNode,
  type WorkspaceModel,
  type WorkspaceModelInput,
  type WorkspaceNode,
} from "react-resizable-panels";
import { AppWindow, ArrowRightToLine, ChevronDown, CircleAlert, Clock, Columns2, GalleryHorizontalEnd, Globe, History, Loader2, Trash2, Maximize2, Pencil, RotateCcw, ShieldAlert, Sparkles, Minimize2, PanelBottomClose, PanelBottomOpen, PanelRight, Plus, Rows2, SquareTerminal, X } from "lucide-react";
import { TaskHeader } from "@/components/TaskParts";
import { TabSiteIcon } from "@/components/SiteIcon";
import { TOOLBAR_BUTTON, tabClass } from "@/lib/tabStyle";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { usePanelRef } from "react-resizable-panels";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { SidePanel } from "@/components/side/SidePanel";
import { setViewing, useUnread } from "@/lib/unread";
import { seedDraft } from "@/lib/draftSeed";
import { requestFind } from "@/components/FindBar";
import { UnreadDot } from "@/components/UnreadDot";
import { setTaskChanges } from "@/lib/taskChanges";
import { isDocUrl, isFileLink } from "@/lib/docLinks";
import { MULTI_KINDS, adoptSideBrowsers, closeSideTab, openPastChat, openSideTab, panelOf, reopenSideTab, selectSideTab, savePanelWidth, savedPanelWidth, setPanelFull, setPanelOpen, sideSessions, stepSideZoom, toggleSideKind as toggleKind, usePanel, type SideKind, type SplitDir } from "@/lib/sidePanel";
import { ChatView } from "@/components/chat/ChatView";
import { WAIT, WaitIcon, waitKind, type WaitKind } from "@/lib/waiting";
import { TerminalView } from "@/components/TerminalView";
import { BrowserView } from "@/components/BrowserView";
import { closeBrowserTab } from "@/lib/browserPark";
import { ranTip, setVisibleTerminals, useTerminalRan } from "@/lib/terminalActivity";
import { daemon, errorText } from "@/lib/daemon";
import { invoke } from "@tauri-apps/api/core";
import { cn } from "@/lib/utils";
import { LinkOpenerContext, linkTarget, openExternally, sameUrl, type OpenLinkOptions } from "@/lib/links";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import type { ApprovalRequest, Chat, Project, Repo, Task, ShipStatus } from "@/types";

/** A chat tab; the first one ("main", no chatId) can't be closed. Each is its own agent session. */
type TabData = (
  | { kind: "chat"; chatId?: string }
  | { kind: "terminal"; session: string }
  | { kind: "browser"; url: string }
) & {
  /** ⌘+ / ⌘− zoom for this tab (1 = 100%). */
  zoom?: number;
};

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
type Model = WorkspaceModel<TabData>;

const CHAT_TAB: TabNode<TabData> = { id: "chat", title: "Chat", data: { kind: "chat" }, disableClose: true };

const storageKey = (taskId: string) => `workspace:v1:${taskId}`;

function terminalTab(task: Task, session: string): TabNode<TabData> {
  const n = session === task.tmuxSession ? "" : ` ${session.slice(task.tmuxSession.length + 2)}`;
  return { id: `term:${session}`, title: `Terminal${n}`, data: { kind: "terminal", session } };
}

/**
 * Chat on top, the task's first terminal underneath: the layout before you change it.
 * The terminal starts hidden; ⌘J or its strip shows it.
 */
function defaultModel(task: Task): WorkspaceModelInput<TabData> {
  return {
    version: 1,
    root: {
      type: "split",
      orientation: "vertical",
      children: [
        { type: "tabset", size: "62%", tabs: [CHAT_TAB], selectedId: CHAT_TAB.id },
        {
          type: "tabset",
          size: "38%",
          tabs: [terminalTab(task, task.tmuxSession)],
          collapsible: true,
          collapsed: true,
        },
      ],
    },
  };
}

function loadModel(task: Task): WorkspaceModelInput<TabData> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(task.id)) ?? "null") as Model | null;
    if (saved?.version === 1 && allTabs(saved.root).some((t) => t.data.kind === "chat")) {
      const fixed = oneChatLayout(task, saved);
      if (fixed !== saved) {
        try {
          localStorage.setItem(storageKey(task.id), JSON.stringify(fixed));
        } catch {
          // moved again next time
        }
      }
      return fixed;
    }
  } catch {
    // unreadable or unavailable storage: fall back to the default layout
  }
  return defaultModel(task);
}

/**
 * The layout a task has now (2026-12-01): its one chat on top, terminals only in a
 * row underneath; browsers live in the side panel. A layout already like that is
 * returned as it is. An older one is rebuilt: browser tabs move to the side panel,
 * every terminal goes in one row under the chat (hidden if they all were), and only
 * one chat stays (the first one, else the one showing); the others become closed chats.
 */
function oneChatLayout(task: Task, model: Model): Model {
  const tabs = [...allTabs(model.root), ...(model.floating ?? []).flatMap((f) => f.tabs)];
  const chats = tabs.filter((t) => t.data.kind === "chat");
  const browsers = tabs.filter((t) => t.data.kind === "browser");
  const root = model.root;
  const chatOnly = (n: WorkspaceNode<TabData>) => n.type === "tabset" && n.tabs.length === 1 && n.tabs[0].data.kind === "chat";
  const termsOnly = (n: WorkspaceNode<TabData>) => allTabs(n).every((t) => t.data.kind === "terminal");
  const fits =
    chats.length === 1 &&
    browsers.length === 0 &&
    !model.floating?.length &&
    (chatOnly(root) || (root.type === "split" && root.orientation === "vertical" && chatOnly(root.children[0]) && root.children.slice(1).every(termsOnly)));
  if (fits) return model;

  adoptSideBrowsers(
    task.id,
    browsers.flatMap((t) => (t.data.kind === "browser" && t.data.url ? [t.data.url] : [])),
  );
  const chatSet = allTabsets(root).find((t) => t.tabs.some((x) => x.data.kind === "chat"));
  const chat = chats.find((t) => t.id === CHAT_TAB.id) ?? chats.find((t) => t.id === chatSet?.selectedId) ?? chats[0];
  const seen = new Set<string>();
  const terminals = tabs.filter((t) => t.data.kind === "terminal" && !seen.has(t.data.session) && seen.add(t.data.session));
  const termSets = allTabsets(root).filter((t) => t.tabs.some((x) => x.data.kind === "terminal"));
  const hidden = termSets.length > 0 && termSets.every((t) => t.collapsed || rowHidden(t));
  const chatTabset = { type: "tabset" as const, tabs: [chat], selectedId: chat.id };
  return {
    version: 1,
    root: terminals.length
      ? {
          type: "split",
          orientation: "vertical",
          children: [
            { ...chatTabset, size: "62%" },
            { type: "tabset", size: "38%", tabs: terminals, selectedId: terminals[0].id, collapsible: hidden, collapsed: hidden },
          ],
        }
      : chatTabset,
  } as unknown as Model;
}

/**
 * Where tabs can be dropped: the chat stays alone in its pane, and terminals only go
 * under it (into the terminal row, or a new row along the bottom), never beside or
 * above it. The side panel takes terminals too (see the drag watcher in TaskWorkspace).
 */
function dropBlocked({ source, tab, model, target }: { source: string; tab: TabNode<TabData> | undefined; model: Model; target: TabDropTarget }): boolean {
  // "new": a terminal dragged down from the side panel (startExternalDrag).
  if (source === "new") return tab?.data.kind !== "terminal" || dropBlockedFor(model, target);
  if (source !== "local") return true;
  const chatSet = allTabsets(model.root).find((t) => t.tabs.some((x) => x.data.kind === "chat"));
  if (tab?.data.kind === "chat") return !("index" in target && target.tabsetId === chatSet?.id);
  return dropBlockedFor(model, target);
}

/** For a terminal: anywhere under the chat, nowhere beside or above it. */
function dropBlockedFor(model: Model, target: TabDropTarget): boolean {
  const chatSet = allTabsets(model.root).find((t) => t.tabs.some((x) => x.data.kind === "chat"));
  if ("edge" in target) return target.edge !== "bottom";
  if (target.tabsetId === chatSet?.id) return !("region" in target && target.region === "bottom");
  return false;
}

function allTabs(node: WorkspaceNode<TabData>): TabNode<TabData>[] {
  return node.type === "tabset" ? node.tabs : node.children.flatMap(allTabs);
}

function allTabsets(node: WorkspaceNode<TabData>): TabsetNode<TabData>[] {
  return node.type === "tabset" ? [node] : node.children.flatMap(allTabsets);
}

/** The pane at the top right (where the side panel opens beside): its toolbar has the side panel button. */
function topRightTabset(node: WorkspaceNode<TabData>): TabsetNode<TabData> {
  if (node.type === "tabset") return node;
  const kids = node.children;
  return topRightTabset(node.orientation === "vertical" ? kids[0] : kids[kids.length - 1]);
}

/** Tabsets holding only terminals (the chat's tabset is never hidden). */
function terminalTabsets(node: WorkspaceNode<TabData>): TabsetNode<TabData>[] {
  return allTabsets(node).filter((t) => t.tabs.length > 0 && t.tabs.every((tab) => tab.data.kind === "terminal"));
}

function areTerminalsHidden(model: Model): boolean {
  const sets = terminalTabsets(model.root);
  return sets.length > 0 && sets.every(isHidden);
}

/**
 * Terminals side by side (a row under the chat) can't be collapsed one by one:
 * a tabset collapses along its own split, so each would shrink sideways, and
 * the last one can't collapse at all. ⌘J shrinks the whole row to its tab bars
 * instead, and keeps here what to restore.
 */
interface RowHidden {
  hiddenRow?: { splitId: string; rowId: string; size: number | string | undefined; minHeight: string | undefined } | null;
}
type WS = NonNullable<ReturnType<typeof useWorkspaceRef<TabData>>["current"]>;

/** The height of a hidden row: one tab bar, as tall as a collapsed pane's. */
const HIDDEN_ROW = "38px";

const rowHidden = (t: TabsetNode<TabData>) => (t.data as RowHidden | undefined)?.hiddenRow ?? null;
const isHidden = (t: TabsetNode<TabData>) => !!t.collapsed || !!rowHidden(t);

/** Rows of terminals only, stacked in a vertical split: hidden as a whole. */
function terminalRows(node: WorkspaceNode<TabData>): { parentId: string; row: Extract<WorkspaceNode<TabData>, { type: "split" }> }[] {
  if (node.type === "tabset") return [];
  return node.children.flatMap((child) => {
    const sets = allTabsets(child);
    const isRow =
      node.orientation === "vertical" &&
      child.type === "split" &&
      sets.length > 0 &&
      sets.every((t) => t.tabs.length > 0 && t.tabs.every((tab) => tab.data.kind === "terminal"));
    return isRow ? [{ parentId: node.id, row: child }] : terminalRows(child);
  });
}

function hideTerminals(ws: WS) {
  const root = ws.getModel().root;
  const rows = terminalRows(root);
  const inRows = new Set(rows.flatMap((r) => allTabsets(r.row).map((t) => t.id)));
  for (const { parentId, row } of rows) {
    for (const t of allTabsets(row)) {
      // One collapsed the old way (sideways) opens first, so the row comes back whole.
      if (t.collapsed) ws.expandTabset(t.id);
      ws.updateTabset(t.id, {
        minHeight: "0px",
        data: { hiddenRow: { splitId: parentId, rowId: row.id, size: row.size, minHeight: t.minHeight } } as never,
      });
    }
    ws.resizeSplit(parentId, { [row.id]: HIDDEN_ROW });
  }
  for (const t of terminalTabsets(root)) {
    if (inRows.has(t.id) || t.collapsed) continue;
    ws.updateTabset(t.id, { collapsible: true });
    ws.collapseTabset(t.id);
  }
}

function showTerminals(ws: WS) {
  const restored = new Set<string>();
  for (const t of terminalTabsets(ws.getModel().root)) {
    const hidden = rowHidden(t);
    if (hidden) {
      ws.updateTabset(t.id, { minHeight: hidden.minHeight, data: { hiddenRow: null } as never });
      if (!restored.has(hidden.rowId)) {
        restored.add(hidden.rowId);
        ws.resizeSplit(hidden.splitId, { [hidden.rowId]: hidden.size ?? "38%" });
      }
    } else if (t.collapsed) ws.expandTabset(t.id);
  }
}

function terminalSessions(model: Model): Set<string> {
  const sessions = allTabs(model.root).flatMap((t) => (t.data.kind === "terminal" ? [t.data.session] : []));
  for (const f of model.floating ?? []) for (const t of f.tabs) if (t.data.kind === "terminal") sessions.push(t.data.session);
  return new Set(sessions);
}

interface Props {
  task: Task;
  projects: Project[];
  repos: Repo[];
  /** Every chat and waiting approval (the snapshot's); this task's are picked out. */
  chats: Chat[];
  approvals: ApprovalRequest[];
  /** Chat ids whose title is being generated. */
  naming: string[];
  onOpenProject: (id: string) => void;
  onEditAppearance: (kind: "task" | "project", id: string) => void;
  /** False while something covers the workspace (settings): its shortcuts pause. */
  active?: boolean;
  onRemove: () => void;
  /** ⌘T on the chat: a new task in the same project (a task has one chat). */
  onNewTask: () => void;
  onError: (message: string) => void;
  /** Settings → Claude → Side chat model. */
  sideModel?: string | null;
  /** The app's sidebar is showing (it has the task's label, so the header leaves it out). */
  sidebarOpen?: boolean;
}

/**
 * The task's tabs and splits: chat, terminals (and later browser, diff and file
 * tabs). Each task remembers its own layout.
 */
/** Each task's last full git read (with its pull requests), kept while the app runs: reopening a
 * task, the quick local read shows these until GitHub answers again. */
const lastFullShip = new Map<string, ShipStatus>();

export function TaskWorkspace({ task, projects, repos, chats, approvals, naming, onOpenProject, onEditAppearance, active = true, onRemove, onNewTask, onError, sideModel = null, sidebarOpen = false }: Props) {
  const workspaceRef = useWorkspaceRef<TabData>();
  const initialModel = useMemo(() => loadModel(task), [task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const taskChats = useMemo(() => chats.filter((c) => c.taskId === task.id), [chats, task.id]);
  const panel = usePanel(task.id);
  // The repos' git state: the header's PR badges (which agents open) and the status
  // line's changes. Read when the task opens, the window comes back into focus, every
  // 2 minutes and after each turn; while an agent works, the changes (not the PRs,
  // which need GitHub) every few seconds.
  // Tagged with its task: this workspace is reused when another task opens, and neither the
  // last task's status nor a read of it still under way may show in the new task's chat.
  // `read`: the status is from a read of this task (not just cleared on opening it).
  const [ship, setShip] = useState<{ taskId: string; status: ShipStatus | null; read: boolean }>({ taskId: task.id, status: null, read: false });
  const shipStatus = ship.taskId === task.id ? ship.status : null;
  const currentTask = useRef(task.id);
  currentTask.current = task.id;
  const setShipStatus = useCallback(
    (next: ShipStatus | null | ((cur: ShipStatus | null) => ShipStatus | null)) =>
      setShip((prev) => {
        const id = currentTask.current;
        const cur = prev.taskId === id ? prev.status : null;
        return { taskId: id, status: typeof next === "function" ? next(cur) : next, read: true };
      }),
    [],
  );
  const refreshShip = useCallback(
    (prs = true): Promise<void> => {
      if (!task.repos.length) {
        setShipStatus(null);
        return Promise.resolve();
      }
      const id = task.id;
      return daemon
        .shipStatus(id, prs)
        .then((s) =>
          setShipStatus((cur) => {
            if (id !== currentTask.current) return cur; // read for a task that's no longer open
            // A quick read has no PRs: keep the ones already known. Just opened (nothing shown
            // yet), the last full read's: else a task whose PRs merged offered "Open pull
            // request" until GitHub answered again.
            const was = cur ?? lastFullShip.get(id);
            // A full read where GitHub didn't answer for a repo: that repo keeps the pull request known.
            if (prs && was && s.repos.some((r) => r.prUnknown))
              s = {
                ...s,
                repos: s.repos.map((r) => {
                  const known = was.repos.find((c) => c.repoId === r.repoId);
                  return r.prUnknown && known && known.branch === r.branch ? { ...r, pr: known.pr, prs: r.prs.length ? r.prs : known.prs } : r;
                }),
              };
            if (prs) lastFullShip.set(id, s);
            else if (was)
              s = {
                ...s,
                repos: s.repos.map((r) => {
                  const known = was.repos.find((c) => c.repoId === r.repoId);
                  // Still on the same branch: its PR is the one known; a new branch's shows on the next full read.
                  const pr = known?.pr && known.pr.branch === r.branch ? known.pr : null;
                  return { ...r, pr, prs: known?.prs ?? [] };
                }),
              };
            return s;
          }),
        )
        .catch(() => {});
    },
    [task.id, task.repos.length, setShipStatus],
  );
  useEffect(() => {
    setShip({ taskId: currentTask.current, status: null, read: false });
    // The local read first (git only, well under a second), so the bar is up at once; then the
    // full one, which asks GitHub (fetches the base branch, finds pull requests) and takes longer.
    // One after the other, so the quick one can't land last and undo the full one's figures.
    void refreshShip(false).then(() => refreshShip());
    const onFocus = () => refreshShip();
    window.addEventListener("focus", onFocus);
    const timer = setInterval(() => document.visibilityState === "visible" && refreshShip(), 120_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      clearInterval(timer);
    };
  }, [refreshShip]);
  // Only figures read for this task: until its first read, the chat keeps what it showed last time.
  const shipRead = ship.taskId === task.id && ship.read;
  useEffect(() => {
    // Until GitHub has been asked about this task's pull requests, none is assumed missing.
    if (shipRead) setTaskChanges(task.id, shipStatus, lastFullShip.has(task.id));
  }, [task.id, shipStatus, shipRead]);
  // Checks still running on the task's pull request: ask GitHub every 30 s (not every 2 minutes),
  // so the git bar shows a pass or failure soon after it happens.
  const checksRunning = !!shipStatus?.repos.some((r) => r.pr?.checks?.some((c) => c.state === "pending"));
  useEffect(() => {
    if (!checksRunning) return;
    const timer = setInterval(() => document.visibilityState === "visible" && refreshShip(), 30_000);
    return () => clearInterval(timer);
  }, [checksRunning, refreshShip]);
  // An agent finishing a turn may have committed or changed files.
  const anyRunning = taskChats.some((c) => c.status === "running");
  // Running before, per task: opening a task isn't a turn finishing (that read is above).
  const wasRunning = useRef<{ taskId: string; running: boolean }>({ taskId: task.id, running: anyRunning });
  useEffect(() => {
    const before = wasRunning.current;
    wasRunning.current = { taskId: task.id, running: anyRunning };
    if (!anyRunning) {
      if (before.taskId === task.id && before.running) void refreshShip();
      return;
    }
    const timer = setInterval(() => document.visibilityState === "visible" && refreshShip(false), 8_000);
    return () => clearInterval(timer);
  }, [anyRunning, refreshShip]);

  /** Keyboard focus is in the side panel: then no workspace pane shows focus. */
  const [sideFocused, setSideFocused] = useState(false);
  const sideFocusedRef = useRef(false);
  sideFocusedRef.current = sideFocused;
  const chatsRef = useRef(chats);
  chatsRef.current = chats;
  /** The chat behind a chat tab ("main" for the first one). */
  const chatOf = (tab: TabNode<TabData>) =>
    tab.data.kind === "chat" ? taskChats.find((c) => c.tabKey === (tab.data.kind === "chat" && tab.data.chatId ? tab.data.chatId : "main")) : undefined;
  const [renamingTab, setRenamingTab] = useState<string | null>(null);
  // Chat tabs open in the layout (by tab key), so closed chats can be offered again.
  const [openChatKeys, setOpenChatKeys] = useState(() => chatKeys(initialModel as Model));
  // What's on screen, for unread marks: the chat tabs showing in visible panes
  // (only the focused pane in focus mode), while this task is the one open.
  const unread = useUnread();
  const [layoutTick, setLayoutTick] = useState(0);
  /** The pane whose toolbar has the side panel button (kept up to date with the layout). */
  const [topRightId, setTopRightId] = useState<string | null>(null);
  // The layout as first shown (later changes come through onModelChanged).
  useEffect(() => {
    const ws = workspaceRef.current;
    if (ws) setTopRightId(topRightTabset(ws.getModel().root).id);
  }, [task.id, workspaceRef]);
  useEffect(() => {
    const ws = workspaceRef.current;
    // The side panel full screen covers the workspace: no chat is on screen.
    if (!ws || !active || (panel.open && panel.full)) return setViewing(new Set());
    const model = ws.getModel();
    const sets = allTabsets(model.root).filter((t) => !isHidden(t) && (!model.maximizedTabsetId || t.id === model.maximizedTabsetId));
    const ids = new Set<string>();
    const terms = new Set<string>();
    for (const t of sets) {
      const tab = t.tabs.find((x) => x.id === t.selectedId) ?? t.tabs[0];
      const chat = tab && chatOf(tab);
      if (chat) ids.add(chat.id);
      if (tab?.data.kind === "terminal") terms.add(tab.data.session);
    }
    setViewing(ids);
    // Terminals on screen: a command Claude runs there needs no dot.
    setVisibleTerminals("workspace", terms);
  }, [active, layoutTick, taskChats, panel.open, panel.full]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      setViewing(new Set());
      setVisibleTerminals("workspace", new Set());
    },
    [],
  );
  const terminalRan = useTerminalRan();
  /** The chats with a tab open: what a side chat is told about. */
  const openChats = useMemo(() => taskChats.filter((c) => openChatKeys.has(c.tabKey)), [taskChats, openChatKeys]);
  useEffect(() => setOpenChatKeys(chatKeys(initialModel as Model)), [initialModel]);
  const closedChats = useMemo(
    () =>
      taskChats
        // Any chat with a conversation and no tab, the first one included (one chat per
        // task: a handoff or a switch makes the current chat a previous one).
        .filter((c) => c.sessionId && !openChatKeys.has(c.tabKey))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [taskChats, openChatKeys],
  );
  const knownSessions = useRef<Set<string> | null>(null);
  const knownBrowsers = useRef<{ task: string; tabs: Set<string> } | null>(null);
  const [terminalsHidden, setTerminalsHidden] = useState(() => areTerminalsHidden(initialModel as Model));
  /** The pane given the whole workspace (double-click a tab, ⌘⇧↩), and how many panes it hides. */
  const [focusMode, setFocusMode] = useState<{ id: string; hidden: number } | null>(() => {
    const m = initialModel as Model;
    return m.maximizedTabsetId ? { id: m.maximizedTabsetId, hidden: allTabsets(m.root).length - 1 } : null;
  });
  const containerRef = useRef<HTMLDivElement>(null);
  // The focused tabset, tracked here rather than by the library: its own tracking
  // uses React events, which never see clicks inside tab content (the content is
  // rendered outside the tabset in React's tree), so only tab clicks counted.
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);
  const focusedRef = useRef<string | undefined>(undefined);
  // True while a native browser page has keyboard focus (it's outside this
  // document, so document.activeElement can't tell).
  const pageFocused = useRef(false);

  /** Marks the tabset holding this tab as focused (e.g. a click inside a browser page). */
  const focusTabOf = (tabId: string, page = false) => {
    const ws = workspaceRef.current;
    const tabset = ws && allTabsets(ws.getModel().root).find((t) => t.tabs.some((x) => x.id === tabId));
    if (!tabset) return;
    setSideFocused(false);
    pageFocused.current = page;
    focusedRef.current = tabset.id;
    setFocusedId(tabset.id);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onFocus = (e: Event) => {
      pageFocused.current = false;
      const id = (e.target as Element | null)?.closest?.("[data-tabset-id]")?.getAttribute("data-tabset-id");
      if (id && id !== focusedRef.current) {
        focusedRef.current = id;
        setFocusedId(id);
      }
    };
    // A click inside a browser tab's page goes to the frame, not this document:
    // the window blurs and the frame becomes the active element.
    const onBlur = () =>
      setTimeout(() => {
        const active = document.activeElement;
        if (active?.tagName === "IFRAME" && el.contains(active)) onFocus({ target: active } as unknown as Event);
      }, 0);
    el.addEventListener("pointerdown", onFocus, true);
    el.addEventListener("focusin", onFocus, true);
    window.addEventListener("blur", onBlur);
    return () => {
      el.removeEventListener("pointerdown", onFocus, true);
      el.removeEventListener("focusin", onFocus, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [task.id]);

  // Dragging a tab (or a tabset by its header) mustn't select text in the panes
  // it passes over: turn selection off for the whole page until the pointer is released.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const stop = () => document.documentElement.classList.remove("no-select", "resizing-panes");
    const onDown = (e: PointerEvent) => {
      // Tab drags and split resizes: either can pass over a browser tab's page. A resize leaves
      // the pages showing, so they follow the new width live (BrowserView).
      const grabbed = e.button === 0 ? (e.target as Element | null)?.closest?.("[data-tabset-header], [data-separator]") : null;
      if (!grabbed) return;
      document.documentElement.classList.add("no-select");
      if (grabbed.hasAttribute("data-separator")) document.documentElement.classList.add("resizing-panes");
      window.getSelection()?.removeAllRanges();
      window.addEventListener("pointerup", stop, { once: true });
      window.addEventListener("pointercancel", stop, { once: true });
    };
    el.addEventListener("pointerdown", onDown, true);
    return () => {
      el.removeEventListener("pointerdown", onDown, true);
      stop();
    };
  }, [task.id]);

  // A vertical mouse wheel over a tab list scrolls it sideways.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const list = (e.target as Element | null)?.closest?.("[data-tab-list]") as HTMLElement | null;
      if (!list || Math.abs(e.deltaX) > Math.abs(e.deltaY) || list.scrollWidth <= list.clientWidth) return;
      e.preventDefault();
      list.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [task.id]);

  /** Our focused tabset if it still exists, else the library's idea of it. */
  // The zoom level just changed, shown briefly over that tab.
  const [zoomShown, setZoomShown] = useState<{ tabId: string; zoom: number; n: number } | null>(null);
  const zoomTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Zooms the focused pane's selected tab in (1), out (-1) or back to 100% (0). */
  const zoomFocused = (dir: 1 | -1 | 0) => {
    // The side panel has focus: it zooms instead (it shows its own %).
    if (panelOf(task.id).open && sideFocusedRef.current) {
      stepSideZoom(dir);
      return;
    }
    const ws = workspaceRef.current;
    const tabsetId = activeTabsetId();
    const tabset = ws && allTabsets(ws.getModel().root).find((t) => t.id === tabsetId);
    const tab = tabset?.tabs.find((t) => t.id === tabset.selectedId);
    if (!ws || !tab) return;
    const now = tab.data.zoom ?? 1;
    const next = dir === 0 ? 1 : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((now + dir * 0.1) * 10) / 10));
    ws.updateTab(tab.id, { data: { ...tab.data, zoom: next === 1 ? undefined : next } });
    setZoomShown((z) => ({ tabId: tab.id, zoom: next, n: (z?.n ?? 0) + 1 }));
    clearTimeout(zoomTimer.current);
    zoomTimer.current = setTimeout(() => setZoomShown(null), 900);
  };

  const activeTabsetId = useCallback((): string | undefined => {
    const ws = workspaceRef.current;
    if (!ws) return undefined;
    const id = focusedRef.current;
    if (id && allTabsets(ws.getModel().root).some((t) => t.id === id)) return id;
    return ws.getActiveTabsetId();
  }, [workspaceRef]);

  /** Marks a tabset as focused and moves keyboard focus into its visible tab (terminal or chat box). */
  const focusTabset = useCallback((tabsetId: string) => {
    focusedRef.current = tabsetId;
    setFocusedId(tabsetId);
    setSideFocused(false);
    requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector(`[data-tabset-id="${CSS.escape(tabsetId)}"]`);
      const targets = el?.querySelectorAll<HTMLElement>("[data-tab-content] .xterm-helper-textarea, [data-tab-content] textarea, [data-tab-content] .cm-content");
      const visible = [...(targets ?? [])].find((t) => t.closest("[data-tab-content]")?.getClientRects().length);
      const page = [...(el?.querySelectorAll<HTMLElement>("[data-tab-content] [data-browser-page]") ?? [])].find((p) => p.getClientRects().length);
      // A web page is a native view: give it macOS's keyboard focus. Otherwise take focus
      // back from any page that had it (hidden now, it would swallow the next key).
      if (page && !visible) page.dispatchEvent(new Event("ao:focus-page"));
      else void invoke("browser_unfocus").catch(() => {});
      visible?.focus();
    });
  }, []);

  /** After adding a tab: focus the tabset it landed in (a new split, or the same pane). */
  const focusNewTab = useCallback(
    (tabId: string) =>
      requestAnimationFrame(() => {
        const ws = workspaceRef.current;
        const tabset = ws && allTabsets(ws.getModel().root).find((t) => t.tabs.some((x) => x.id === tabId));
        if (tabset) focusTabset(tabset.id);
      }),
    [workspaceRef, focusTabset],
  );

  /**
   * Opens a link from a chat or terminal in the app's browser (Settings → Browser):
   * a browser tab in the side panel (default), or the default browser. A page already
   * open there is switched to instead of opened twice. `background` (⌘-click) adds the
   * tab without switching to it.
   */
  const openLink = useCallback(
    (url: string, _fromTabId: string, opts: OpenLinkOptions = {}) => {
      // A note opens in its own side panel tab, whatever the link setting (that's for web pages).
      if (isDocUrl(url) && !opts.external) return void openSideTab(task.id, "doc", { doc: url, background: opts.background });
      // Any other file a chat linked or named: its own tab, showing its text (several can be open).
      if (isFileLink(url) && !opts.external) return void openSideTab(task.id, "file", { file: url, background: opts.background });
      if (opts.external || linkTarget() === "external") return openExternally(url);
      const open = panelOf(task.id).tabs.find((t) => t.kind === "browser" && t.url && sameUrl(t.url, url));
      if (open) {
        if (!opts.background) {
          selectSideTab(task.id, open.id);
          setPanelOpen(task.id, true);
        }
        return;
      }
      openSideTab(task.id, "browser", { fresh: true, url, background: opts.background });
    },
    [task.id],
  );

  /** Tabsets whose tab list has tabs scrolled out of view, at which end (the edges fade). */
  const [tabsCut, setTabsCut] = useState<Record<string, { left: boolean; right: boolean }>>({});
  const onTabsCut = useCallback((tabsetId: string, left: boolean, right: boolean) => {
    setTabsCut((prev) => {
      const was = prev[tabsetId];
      if ((was?.left ?? false) === left && (was?.right ?? false) === right) return prev;
      return { ...prev, [tabsetId]: { left, right } };
    });
  }, []);

  /**
   * A terminal for a new tab: the task's first one if no tab shows it (here or in the
   * side panel: one tmux session can only be one size), otherwise a new one.
   */
  const freeSession = useCallback(async () => {
    const ws = workspaceRef.current;
    const open = new Set([...(ws ? terminalSessions(ws.getModel()) : []), ...sideSessions(task.id)]);
    return open.has(task.tmuxSession) ? await daemon.createTerminal(task.id) : task.tmuxSession;
  }, [task, workspaceRef]);

  /** Opens a terminal: the task's first one if its tab was closed, otherwise a new one. */
  const addTerminal = useCallback(
    /** Where: a pane (optionally split off it), or "bottom" for a full-width pane along the bottom. */
    async (place?: { tabsetId: string; region?: "right" | "bottom" } | "bottom") => {
      const ws = workspaceRef.current;
      if (!ws) return;
      try {
        const session = await freeSession();
        const tab = terminalTab(task, session);
        if (place === "bottom") {
          ws.addTab(tab, { target: { edge: "bottom" }, select: true });
        } else {
          const tabsetId = place?.tabsetId ?? activeTabsetId();
          if (place?.region && tabsetId) ws.addTab(tab, { target: { region: place.region, tabsetId }, select: true });
          else ws.addTab(tab, { tabsetId, select: true });
        }
        focusNewTab(tab.id);
      } catch (err) {
        onError(errorText(err));
      }
    },
    [task, workspaceRef, onError, activeTabsetId, focusNewTab, freeSession],
  );

  /** Opens a terminal of this task in the Mac's Terminal app as well (e.g. for a second screen). */
  const openInTerminalApp = (session: string) => void daemon.openTerminalApp(task.id, session).catch((err) => onError(errorText(err)));

  /** Shows a terminal's tab (opening one if needed), e.g. a chat handed over to the CLI. */
  const showTerminal = useCallback(
    (session: string) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const tabId = terminalTab(task, session).id;
      // Open in the side panel: show it there.
      if (sideSessions(task.id).has(session)) {
        openSideTab(task.id, "terminal", { session });
        setSideFocused(true);
        return;
      }
      const sets = allTabsets(ws.getModel().root);
      const holder = sets.find((t) => t.tabs.some((x) => x.id === tabId));
      if (holder) {
        if (rowHidden(holder)) showTerminals(ws);
        else if (holder.collapsed) ws.expandTabset(holder.id);
        ws.selectTab(tabId);
      } else {
        const terms = terminalTabsets(ws.getModel().root)[0];
        if (terms) {
          if (rowHidden(terms)) showTerminals(ws);
          else if (terms.collapsed) ws.expandTabset(terms.id);
          ws.addTab(terminalTab(task, session), { tabsetId: terms.id, select: true });
        } else {
          // Terminals only go under the chat.
          ws.addTab(terminalTab(task, session), { target: { edge: "bottom" }, select: true });
        }
      }
      focusNewTab(tabId);
    },
    [task, workspaceRef, activeTabsetId, focusNewTab],
  );
  /** Closes a terminal's tab, which closes the terminal (or just closes the terminal if it has no tab). */
  const closeTerminalTab = useCallback(
    (session: string) => {
      const ws = workspaceRef.current;
      const tabId = terminalTab(task, session).id;
      const side = panelOf(task.id).tabs.find((t) => t.kind === "terminal" && t.session === session);
      if (side) closeSideTab(task.id, side.id); // its terminal closes as its tab goes (below)
      else if (ws && allTabsets(ws.getModel().root).some((t) => t.tabs.some((x) => x.id === tabId))) ws.closeTab(tabId);
      else void daemon.closeTerminal(task.id, session).catch(() => {});
    },
    [task, workspaceRef],
  );
  // A chat back from a terminal opened just for it (by hand, or Claude exited there): close that tab.
  const ownedTerminals = useRef(new Map<string, string>());
  useEffect(() => {
    const before = ownedTerminals.current;
    const now = new Map<string, string>();
    for (const c of chats) if (c.taskId === task.id && c.terminal && c.terminalOwned) now.set(c.id, c.terminal);
    for (const [chatId, session] of before) {
      if (!now.has(chatId) && !chats.find((c) => c.id === chatId)?.terminal) closeTerminalTab(session);
    }
    ownedTerminals.current = now;
  }, [chats, task.id, closeTerminalTab]);

  /**
   * Open in terminal: Claude Code continues the chat in the row under it, which comes
   * up to 64% of the height (it's what you're working in now). The row's size before
   * is kept, so coming back to the chat puts it back and collapses it.
   */
  const handoffRows = useRef(new Map<string, { size: number | string | undefined }>());
  const terminalRowOf = (session: string) => {
    const root = workspaceRef.current?.getModel().root;
    if (!root || root.type !== "split" || root.orientation !== "vertical") return null;
    const row = root.children.find((c) => allTabs(c).some((t) => t.id === terminalTab(task, session).id));
    return row ? { splitId: root.id, row, others: root.children.filter((c) => c !== row) } : null;
  };
  /** Gives the terminal row `percent` of the height and the chat (and anything else above) the rest. */
  const sizeRow = (at: NonNullable<ReturnType<typeof terminalRowOf>>, percent: number) => {
    const sizes: Record<string, number> = { [at.row.id]: percent };
    for (const o of at.others) sizes[o.id] = (100 - percent) / at.others.length;
    workspaceRef.current?.resizeSplit(at.splitId, sizes);
  };
  /** A saved size ("38%", or a number) as a percentage. */
  const percentOf = (size: number | string | undefined) => {
    const n = typeof size === "number" ? size : parseFloat(size ?? "");
    return n > 0 && n < 100 ? n : 38;
  };
  const openChatInTerminal = useCallback(
    (chat: Chat) =>
      void daemon
        .openChatInTerminal(chat.id)
        .then((session) => {
          showTerminal(session);
          // A frame later: the row is shown (and added, if it was new) by then.
          requestAnimationFrame(() => {
            const at = terminalRowOf(session);
            if (!at) return;
            handoffRows.current.set(session, { size: at.row.size });
            sizeRow(at, 64);
          });
        })
        .catch((err) => onError(errorText(err))),
    [showTerminal, onError], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Back from the terminal (Return to chat, or Claude exited there): the row goes back
  // to its size and collapses, so the chat has the room again.
  const handedOff = useRef(new Map<string, string>());
  useEffect(() => {
    const before = handedOff.current;
    const now = new Map<string, string>();
    for (const c of taskChats) if (c.terminal) now.set(c.id, c.terminal);
    handedOff.current = now;
    for (const [chatId, session] of before) {
      if (now.has(chatId)) continue;
      const saved = handoffRows.current.get(session);
      handoffRows.current.delete(session);
      // After a terminal opened just for the chat has closed (above), if it did.
      requestAnimationFrame(() => {
        const ws = workspaceRef.current;
        if (!ws) return;
        const at = terminalRowOf(session);
        if (at && saved) sizeRow(at, percentOf(saved.size));
        if (terminalTabsets(ws.getModel().root).length && !areTerminalsHidden(ws.getModel())) hideTerminals(ws);
      });
    }
  }, [taskChats]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A new terminal in the row under the chat, showing the row if it was hidden. */
  const addTerminalBelow = useCallback(() => {
    void freeSession()
      .then(showTerminal)
      .catch((err) => onError(errorText(err)));
  }, [freeSession, showTerminal, onError]);

  /** Opens a browser tab in the side panel: blank ("New tab") unless a URL is given. */
  const addBrowser = useCallback(
    (url = "") => {
      openSideTab(task.id, "browser", { fresh: true, url });
      setSideFocused(true);
    },
    [task.id],
  );

  /** A terminal in the side panel (⌘D on the chat, or from its + menu). */
  const addSideTerminal = useCallback(async () => {
    try {
      openSideTab(task.id, "terminal", { session: await freeSession() });
      setSideFocused(true);
    } catch (err) {
      onError(errorText(err));
    }
  }, [task.id, freeSession, onError]);

  /** A terminal moves from the row under the chat to the side panel (dragged there, or its menu). */
  const moveTerminalToSide = useCallback(
    (session: string, intoSplit?: SplitDir) => {
      // Added there first, so it isn't seen as closed when its tab here goes.
      openSideTab(task.id, "terminal", { session, intoSplit });
      workspaceRef.current?.closeTab(terminalTab(task, session).id);
      setSideFocused(true);
    },
    [task, workspaceRef],
  );

  /**
   * A side panel terminal dragged down into the workspace: the layout library drags
   * it like its own tabs (same drop spots and rules), adding it where it's dropped;
   * then its side panel tab goes (after, so the terminal isn't seen as closed).
   */
  const dragTerminalFromSide = useCallback(
    (e: React.PointerEvent, session: string) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const tab = terminalTab(task, session);
      void ws.startExternalDrag(e, { tab }).then((dropped) => {
        if (!dropped) return;
        const side = panelOf(task.id).tabs.find((t) => t.session === session);
        if (side) closeSideTab(task.id, side.id);
        focusNewTab(tab.id);
      });
    },
    [task, workspaceRef, focusNewTab],
  );

  /** And back: a side panel terminal goes into the row under the chat. */
  const moveTerminalToRow = useCallback(
    (session: string) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const tab = terminalTab(task, session);
      const terms = terminalTabsets(ws.getModel().root)[0];
      if (terms) {
        if (rowHidden(terms)) showTerminals(ws);
        else if (terms.collapsed) ws.expandTabset(terms.id);
        ws.addTab(tab, { tabsetId: terms.id, select: true });
      } else ws.addTab(tab, { target: { edge: "bottom" }, select: true });
      const side = panelOf(task.id).tabs.find((t) => t.session === session);
      if (side) closeSideTab(task.id, side.id);
      focusNewTab(tab.id);
    },
    [task, workspaceRef, focusNewTab],
  );

  /**
   * Brings a closed chat back, with its history (its session resumes on the next
   * message). A task has one chat, so it takes the current one's place, which
   * becomes a closed chat in turn.
   */
  const reopenChat = useCallback(
    (chat: Chat) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const tab: TabNode<TabData> = { id: `chat:${chat.tabKey}`, title: chat.title ?? "Chat", data: { kind: "chat", chatId: chat.tabKey } };
      const holder = allTabsets(ws.getModel().root).find((t) => t.tabs.some((x) => x.data.kind === "chat"));
      const current = holder?.tabs.filter((x) => x.data.kind === "chat") ?? [];
      ws.addTab(tab, { tabsetId: holder?.id ?? activeTabsetId(), select: true });
      for (const old of current) ws.closeTab(old.id);
      focusNewTab(tab.id);
    },
    [workspaceRef, activeTabsetId, focusNewTab],
  );
  /**
   * "Continue in new chat": Claude writes a handoff note from this chat, then a new
   * chat takes its place with the note in its message box (to check, edit and send);
   * this one becomes a previous chat.
   */
  const [handingOff, setHandingOff] = useState<string | null>(null);
  /** The chat whose "New chat" is waiting for the user to confirm. */
  const [confirmHandoff, setConfirmHandoff] = useState<Chat | null>(null);
  const viewPastChat = (c: Chat) => {
    openPastChat(task.id, c.id);
    setSideFocused(true);
  };
  const deletePastChat = (c: Chat) => void daemon.removeChat(c.id).catch((err) => onError(errorText(err)));
  const continueInNewChat = useCallback(
    async (chat: Chat) => {
      const ws = workspaceRef.current;
      if (!ws || handingOff) return;
      setHandingOff(chat.id);
      try {
        const note = await daemon.chatHandoff(chat.id);
        const key = crypto.randomUUID().slice(0, 8);
        seedDraft(task.id, key, `Carrying on from an earlier chat in this task. Its handoff:\n\n${note}`);
        const tab: TabNode<TabData> = { id: `chat:${key}`, title: "Chat", data: { kind: "chat", chatId: key } };
        const holder = allTabsets(ws.getModel().root).find((t) => t.tabs.some((x) => x.data.kind === "chat"));
        const current = holder?.tabs.filter((x) => x.data.kind === "chat") ?? [];
        ws.addTab(tab, { tabsetId: holder?.id ?? activeTabsetId(), select: true });
        for (const old of current) ws.closeTab(old.id);
        focusNewTab(tab.id);
      } catch (err) {
        onError(errorText(err));
      } finally {
        setHandingOff(null);
      }
    },
    [workspaceRef, handingOff, task.id, activeTabsetId, focusNewTab, onError],
  );


  /**
   * A terminal no tab shows any more (not here, not in the side panel) closes. A chat
   * continued in it comes back first (ending Claude Code there), the same as its
   * "Return to chat"; otherwise it stayed handed off to a terminal gone from view.
   */
  const releaseTerminal = useCallback(
    (s: string) => {
      const handedOff = chatsRef.current.find((c) => c.taskId === task.id && c.terminal === s);
      const back = handedOff ? daemon.returnChatFromTerminal(handedOff.id).catch(() => {}) : Promise.resolve();
      void back.then(() => daemon.closeTerminal(task.id, s)).catch(() => {});
    },
    [task.id],
  );

  // The side panel's terminals: one whose tab closed goes the same way.
  const knownSide = useRef<{ taskId: string; sessions: Set<string> } | null>(null);
  useEffect(() => {
    const now = sideSessions(task.id);
    const before = knownSide.current?.taskId === task.id ? knownSide.current.sessions : null;
    knownSide.current = { taskId: task.id, sessions: now };
    if (!before) return;
    const ws = workspaceRef.current;
    const inLayout = ws ? terminalSessions(ws.getModel()) : new Set<string>();
    for (const s of before) if (!now.has(s) && !inLayout.has(s)) releaseTerminal(s);
  }, [panel, task.id, workspaceRef, releaseTerminal]);

  // Closing an extra terminal's tab closes that terminal for good; the first
  // terminal only detaches, so its shell and history are still there next time.
  const onModelChanged = useCallback(
    (model: Model) => {
      try {
        localStorage.setItem(storageKey(task.id), JSON.stringify(model));
      } catch {
        // storage unavailable: the layout just won't be remembered
      }
      // A closed chat tab stops its agent; the history stays (an unused chat is deleted).
      const openChats = chatKeys(model);
      setOpenChatKeys(openChats);
      for (const c of chatsRef.current.filter((c) => c.taskId === task.id && !openChats.has(c.tabKey))) {
        if (c.sessionId) void daemon.closeChat(c.id).catch(() => {});
        else void daemon.removeChat(c.id).catch(() => {});
      }
      // A closed browser tab's page closes now (one only off screen is kept a while).
      const browsers = browserTabs(model, task.id);
      if (knownBrowsers.current?.task === task.id) for (const b of knownBrowsers.current.tabs) if (!browsers.has(b)) closeBrowserTab(b);
      knownBrowsers.current = { task: task.id, tabs: browsers };
      const now = terminalSessions(model);
      const side = sideSessions(task.id);
      for (const s of knownSessions.current ?? []) if (!now.has(s) && !side.has(s)) releaseTerminal(s);
      knownSessions.current = now;
      setTerminalsHidden(areTerminalsHidden(model));
      setTopRightId(topRightTabset(model.root).id);
      setLayoutTick((n) => n + 1);
      // A pane is only collapsible while hidden: once open, clicking its selected tab
      // should just select it (the layout library collapses a collapsible pane on that click).
      // Checked again a frame later, against the layout then: ⌘J marks a pane collapsible
      // just before collapsing it, and clearing the mark in between would undo the collapse.
      if (allTabsets(model.root).some((t) => t.collapsible && !t.collapsed))
        requestAnimationFrame(() => {
          const ws = workspaceRef.current;
          if (!ws) return;
          for (const t of allTabsets(ws.getModel().root)) {
            if (t.collapsible && !t.collapsed && !isHidden(t)) ws.updateTabset(t.id, { collapsible: false });
          }
        });
      setFocusMode(model.maximizedTabsetId ? { id: model.maximizedTabsetId, hidden: allTabsets(model.root).length - 1 } : null);
      // Keep each pane's selected tab in view when it changes (keyboard, list menu, new tab).
      requestAnimationFrame(() => {
        for (const t of allTabsets(model.root)) {
          if (!t.selectedId) continue;
          containerRef.current
            ?.querySelector(`[data-tab-key="${CSS.escape(t.selectedId)}"]`)
            ?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
    },
    [task.id, releaseTerminal],
  );

  useEffect(() => {
    knownSessions.current = null;
    const ws = workspaceRef.current;
    if (ws) knownSessions.current = terminalSessions(ws.getModel());
    knownBrowsers.current = ws ? { task: task.id, tabs: browserTabs(ws.getModel(), task.id) } : null;
    // Saved layouts can have an open pane still marked collapsible (see onModelChanged).
    if (ws) for (const t of allTabsets(ws.getModel().root)) if (t.collapsible && !t.collapsed) ws.updateTabset(t.id, { collapsible: false });
  }, [task.id, workspaceRef]);

  // An older layout rebuilt for one chat (oneChatLayout) can leave other chats open
  // without a tab: stop their agents, so they're closed chats like any other.
  useEffect(() => {
    const open = chatKeys(initialModel as Model);
    for (const c of chatsRef.current.filter((c) => c.taskId === task.id && !open.has(c.tabKey))) {
      if (c.status === "running" || c.status === "queued" || c.status === "needs_approval") void daemon.closeChat(c.id).catch(() => {});
    }
  }, [initialModel, task.id]);

  // Dragging a terminal tab onto the side panel (or, with it closed, the workspace's
  // right edge) moves it there. The layout library doesn't know the panel, so this
  // watches the drag itself: the dragged tab has the library's data-tab-dragging.
  // "split": over the panel's lower (or right) part, where it opens in a split instead of as a tab.
  const [sideDrop, setSideDrop] = useState<"none" | "can" | "over" | "split">("none");
  const [dropDir, setDropDir] = useState<SplitDir>("down");
  useEffect(() => {
    const draggedSession = () => {
      const el = containerRef.current?.querySelector("[data-tab-dragging]");
      const key = el?.getAttribute("data-tab-key") ?? el?.querySelector("[data-tab-key]")?.getAttribute("data-tab-key");
      return key?.startsWith("term:") ? key.slice(5) : null;
    };
    const overSide = (e: PointerEvent) => {
      const side = document.querySelector("[data-side-panel]")?.getBoundingClientRect();
      if (side && side.width) return e.clientX >= side.left && e.clientX <= side.right && e.clientY >= side.top && e.clientY <= side.bottom;
      const ws = containerRef.current?.getBoundingClientRect();
      return !!ws && e.clientX >= ws.right - 48 && e.clientX <= ws.right && e.clientY >= ws.top && e.clientY <= ws.bottom;
    };
    // Over an open panel with tabs: its last 40% (below, or beside when the panel is wide) splits.
    const zone = (e: PointerEvent): { split: boolean; dir: SplitDir } => {
      const r = document.querySelector("[data-side-panel]")?.getBoundingClientRect();
      if (!r || !r.width || !panelOf(task.id).tabs.length) return { split: false, dir: "down" };
      const dir: SplitDir = r.width > r.height * 1.1 ? "right" : "down";
      return { dir, split: dir === "down" ? e.clientY > r.top + r.height * 0.6 : e.clientX > r.left + r.width * 0.6 };
    };
    const move = (e: PointerEvent) => {
      if (!e.buttons) return;
      const z = draggedSession() && overSide(e) ? zone(e) : null;
      const next = draggedSession() ? (z ? (z.split ? "split" : "over") : "can") : "none";
      if (z) setDropDir((was) => (was === z.dir ? was : z.dir));
      setSideDrop((was) => (was === next ? was : next));
    };
    const up = (e: PointerEvent) => {
      const session = draggedSession();
      setSideDrop("none");
      // After the library has finished with the drop (which it rejects out there).
      if (session && overSide(e)) {
        const z = zone(e);
        setTimeout(() => moveTerminalToSide(session, z.split ? z.dir : undefined), 0);
      }
    };
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    return () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
    };
  }, [moveTerminalToSide]);

  /** Collapses every tabset without the chat to a thin strip, or expands them again. */
  const toggleTerminals = useCallback(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    // No terminal pane left (all closed): bring one back along the bottom.
    if (terminalTabsets(ws.getModel().root).length === 0) {
      void addTerminal("bottom");
      return;
    }
    if (areTerminalsHidden(ws.getModel())) showTerminals(ws);
    else hideTerminals(ws);
  }, [workspaceRef, addTerminal]);

  // Keyboard shortcuts for tabs and panes. Capture phase, so they work while a
  // terminal has focus. Skipped while a dialog is open.
  //   ⌘T new tab (terminal or chat, like the focused one)   ⌘W close tab
  //   ⌘1…⌘8 go to tab, ⌘9 last tab   ⌘⇧[ ⌘⇧] previous / next tab
  //   ⌘⌥←↑→↓ focus the pane in that direction
  //   ⌘D split right, ⌘⇧D split down   ⌘⇧↩ maximize / restore pane   ⌘J hide / show terminals
  // The side panel opens with its contents sliding in (index.css, .side-enter) and
  // shuts at once. Its width itself snaps (set by the layout library, so it's
  // always exactly the saved width): only a transform animates, which costs no layout.
  // Switching tasks jumps straight to that task's panel.
  const sidePanelRef = usePanelRef();
  const draggingSide = useRef(false);
  useEffect(() => {
    const up = () => (draggingSide.current = false);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  const sideContent = useRef<HTMLDivElement>(null);
  const shownTask = useRef(task.id);
  const showFull = panel.open && panel.full;
  // A pane in focus (maximized) covers the side panel too, unless the panel is full screen.
  const coverSide = !!focusMode && !showFull;
  useEffect(() => {
    const side = sidePanelRef.current;
    if (!side) return;
    const sameTask = shownTask.current === task.id;
    shownTask.current = task.id;
    const shut = side.isCollapsed();
    if (panel.open === !shut) return;
    const el = sideContent.current;
    const play = (name: string, ms: number) => {
      if (!el) return;
      el.classList.remove("side-enter");
      void el.offsetWidth; // restart the animation
      el.classList.add(name);
      setTimeout(() => el.classList.remove(name), ms);
    };
    if (panel.open) {
      // Opened while a pane is in focus: out of focus, so the panel shows.
      const ws = workspaceRef.current;
      if (ws?.getModel().maximizedTabsetId) ws.restoreTabset();
      side.resize(savedPanelWidth());
      if (sameTask) play("side-enter", 260);
    } else side.collapse(); // Closing snaps shut: no animation.
  }, [panel.open, task.id, sidePanelRef]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * ⌘; or the header's button: opens the side panel (a side chat if it has nothing
   * open), or closes it and puts focus back in the workspace.
   */
  const toggleSidePanel = useCallback(() => {
    const p = panelOf(task.id);
    if (p.open) {
      setPanelOpen(task.id, false);
      setSideFocused(false);
      const id = activeTabsetId();
      if (id) requestAnimationFrame(() => focusTabset(id));
    } else {
      // With nothing open, it shows what it can open (each with its own shortcut).
      setSideFocused(true);
      setPanelOpen(task.id, true);
    }
  }, [task.id, activeTabsetId, focusTabset]);

  /** ⌘⇧; ⌘⇧G ⌘⇧F: straight to a side chat, Changes or Files (again: close the panel). */
  const toggleSideKind = useCallback(
    (kind: SideKind) => {
      const shown = toggleKind(task.id, kind);
      setSideFocused(shown);
      if (!shown) {
        const id = activeTabsetId();
        if (id) requestAnimationFrame(() => focusTabset(id));
      }
    },
    [task.id, activeTabsetId, focusTabset],
  );

  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!activeRef.current) return;
      if (!e.metaKey || e.ctrlKey || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const ws = workspaceRef.current;
      if (!ws) return;
      const model = ws.getModel();
      const tabsetId = activeTabsetId();
      const tabset = allTabsets(model.root).find((t) => t.id === tabsetId);
      const selected = tabset?.tabs.find((t) => t.id === tabset.selectedId) ?? tabset?.tabs[0];
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      const { code, shiftKey: shift, altKey: alt } = e;

      if (code === "KeyT" && shift && !alt) {
        // Like a browser: reopen the side panel tab closed last (a page, a note, Changes…).
        // The task's one chat can't be closed; terminals end when closed, so they don't come back.
        handled();
        if (reopenSideTab(task.id)) setSideFocused(true);
      } else if (code === "KeyF" && !shift && !alt) {
        // ⌘F: find in what has focus. In the side panel, the tab showing (its terminal or
        // page has its own find); otherwise the focused terminal, or the chat.
        handled();
        const p = panelOf(task.id);
        if (p.open && sideFocusedRef.current) {
          const t = p.tabs.find((x) => x.id === p.active);
          if (t?.kind === "terminal" && t.session) requestFind(`term:${task.id}:${t.session}`);
          else if (t?.kind === "browser") requestFind(`browser:${task.id}:${t.id}`);
          else if (t) requestFind(`side:${task.id}`);
        } else if (focusedTabKind() === "terminal" && selected?.data.kind === "terminal") {
          requestFind(`term:${task.id}:${selected.data.session}`);
        } else {
          const chatTab = allTabs(model.root).find((x) => x.data.kind === "chat");
          const key = chatTab?.data.kind === "chat" ? (chatTab.data.chatId ?? "main") : "main";
          requestFind(`chat:${task.id}:${key}`);
        }
      } else if (code === "KeyT" && !shift && !alt && panelOf(task.id).open && sideFocusedRef.current) {
        // In the side panel: another side chat, terminal, browser or Obsidian tab like the one showing;
        // otherwise its + menu (pick with the arrows or Tab, then Enter).
        handled();
        const p = panelOf(task.id);
        const kind = p.tabs.find((t) => t.id === p.active)?.kind;
        window.dispatchEvent(new CustomEvent("ao:side-add", { detail: kind && MULTI_KINDS.includes(kind) ? { kind } : null }));
      } else if (code === "Enter" && shift && !alt && panelOf(task.id).open && sideFocusedRef.current) {
        // In the side panel: full screen over the workspace, or back.
        handled();
        setPanelFull(task.id, !panelOf(task.id).full);
      } else if (code === "KeyW" && !shift && !alt && panelOf(task.id).open && sideFocusedRef.current) {
        // In the side panel: close its tab (a side chat ends), leaving the list if it was the last;
        // on the list (nothing left open), close the panel.
        handled();
        const p = panelOf(task.id);
        if (p.active && p.tabs.some((t) => t.id === p.active)) closeSideTab(task.id, p.active);
        else toggleSidePanel();
      } else if ((code === "BracketLeft" || code === "BracketRight") && shift && !alt && panelOf(task.id).open && sideFocusedRef.current) {
        // In the side panel: previous / next of its tabs (wrapping round).
        handled();
        const p = panelOf(task.id);
        if (p.tabs.length > 1) {
          const i = p.tabs.findIndex((t) => t.id === p.active);
          const next = p.tabs[(i + (code === "BracketLeft" ? -1 : 1) + p.tabs.length) % p.tabs.length];
          selectSideTab(task.id, next.id);
        }
      } else if (code === "KeyT" && !shift && !alt) {
        handled();
        // A terminal: another one beside it. The chat: a new task (one chat per task).
        if (focusedTabKind() === "terminal") void addTerminal();
        else onNewTask();
      } else if (code === "KeyB" && shift && !alt) {
        // A browser tab, in the side panel.
        handled();
        addBrowser();
      } else if ((code === "Equal" || code === "Minus" || code === "Digit0") && !alt) {
        // ⌘+ / ⌘− / ⌘0: zoom the focused tab (chat text, terminal font, or web page).
        handled();
        zoomFocused(code === "Equal" ? 1 : code === "Minus" ? -1 : 0);
      } else if (code === "KeyW" && !shift && !alt) {
        handled(); // always swallow ⌘W so it never closes the window
        // The chat is the task (one chat per task): ⌘W leaves it alone. Removing the task is ⌘⌫.
        if (selected?.data.kind === "chat" && focusedTabKind() === "chat") return;
        if (!tabset || !selected || selected.disableClose) return;
        // If this closes the pane's last tab, focus moves to a neighbouring pane.
        const neighbour = (["left", "up", "right", "down"] as Direction[])
          .map((d) => neighbourTabset(containerRef.current, tabset.id, d))
          .find(Boolean);
        ws.closeTab(selected.id);
        const stillThere = allTabsets(ws.getModel().root).some((t) => t.id === tabset.id);
        const next = stillThere ? tabset.id : (neighbour ?? allTabsets(ws.getModel().root)[0]?.id);
        if (next) focusTabset(next);
      } else if (code === "KeyJ" && !shift && !alt) {
        handled();
        toggleTerminals();
      } else if (code === "Semicolon" && !shift && !alt) {
        handled();
        toggleSidePanel();
      } else if (code === "Semicolon" && shift && !alt) {
        handled();
        toggleSideKind("chat");
      } else if (code === "KeyG" && shift && !alt) {
        handled();
        toggleSideKind("changes");
      } else if (code === "KeyF" && shift && !alt) {
        handled();
        toggleSideKind("files");
      } else if (code === "KeyN" && shift && !alt) {
        handled();
        toggleSideKind("notes");
      } else if (code === "KeyA" && shift && !alt) {
        handled();
        toggleSideKind("agents");
      } else if (/^Digit[1-9]$/.test(code) && !shift && !alt && tabset) {
        handled();
        const n = Number(code.slice(5));
        const tab = n === 9 ? tabset.tabs[tabset.tabs.length - 1] : tabset.tabs[n - 1];
        if (tab) {
          ws.selectTab(tab.id);
          focusTabset(tabset.id);
        }
      } else if ((code === "BracketLeft" || code === "BracketRight") && shift && !alt && tabset && selected) {
        handled();
        const i = tabset.tabs.indexOf(selected);
        const step = code === "BracketLeft" ? -1 : 1;
        const tab = tabset.tabs[(i + step + tabset.tabs.length) % tabset.tabs.length];
        ws.selectTab(tab.id);
        focusTabset(tabset.id);
      } else if (code.startsWith("Arrow") && alt && !shift && tabsetId) {
        handled();
        const next = neighbourTabset(containerRef.current, tabsetId, code.slice(5).toLowerCase() as Direction);
        if (next) focusTabset(next);
      } else if (code === "KeyD" && !alt && tabsetId) {
        handled();
        const region = shift ? "bottom" : "right";
        // From a terminal: split it. From the chat: right is the side panel, down the terminal row.
        if (focusedTabKind() === "terminal") void addTerminal({ tabsetId, region });
        else if (shift) addTerminalBelow();
        else void addSideTerminal();
      } else if (code === "Enter" && shift && !alt && tabsetId) {
        handled();
        if (model.maximizedTabsetId) ws.restoreTabset();
        else ws.maximizeTabset(tabsetId);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [addTerminal, addSideTerminal, addTerminalBelow, onNewTask, addBrowser, reopenChat, toggleTerminals, toggleSidePanel, toggleSideKind, activeTabsetId, focusTabset, workspaceRef]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Which kind of tab has focus: the element with focus first, else the active tabset's selected tab. */
  const focusedTabKind = (): TabData["kind"] => {
    if (pageFocused.current) return "browser";
    if (document.activeElement?.closest(".xterm")) return "terminal";
    if (document.activeElement?.tagName === "IFRAME") return "browser";
    const ws = workspaceRef.current;
    const id = activeTabsetId();
    if (!ws || !id) return "chat";
    const tabset = allTabsets(ws.getModel().root).find((t) => t.id === id);
    const tab = tabset?.tabs.find((t) => t.id === tabset.selectedId) ?? tabset?.tabs[0];
    return tab?.data.kind ?? "chat";
  };

  return (
    <div className="flex h-full flex-col">
      {confirmHandoff && (
        <AlertDialog open onOpenChange={(o) => !o && setConfirmHandoff(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Continue in a new chat?</AlertDialogTitle>
              <AlertDialogDescription>
                Claude writes a handoff from this chat (the goal, what's decided and done, what's left, the files changed) and a
                fresh chat starts with it in the message box, for you to check before sending. This chat moves to Previous chats:
                you can still read it, or switch back to it.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <Button
                autoFocus
                onClick={() => {
                  const c = confirmHandoff;
                  setConfirmHandoff(null);
                  void continueInNewChat(c);
                }}
              >
                Continue in new chat
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      <TaskHeader
        task={task}
        showLabel={!sidebarOpen}
        projects={projects}
        onOpenProject={onOpenProject}
        onEditAppearance={onEditAppearance}
        onRemove={onRemove}
        onError={onError}
        wait={waitKind(approvals.filter((a) => taskChats.some((c) => c.id === a.chatId)))}
        repos={repos}
      />
      {/* The workspace, and beside it the side panel (⌘;), the full height, terminals included. */}
      <div className="min-h-0 flex-1">
      {/* Side panel full screen: the workspace and the divider are hidden (still mounted:
          terminals keep their size, as they skip fitting while hidden). */}
      <ResizablePanelGroup orientation="horizontal" className={cn(showFull && "side-full", coverSide && "ws-full")}>
      <ResizablePanel id="workspace" minSize={320}>
      {/* Focus back in the workspace: the side panel stops showing it. */}
      <div
        ref={containerRef}
        // The side panel has focus: the chat side dims a little (it stays as is the other way round).
        className={cn("relative h-full min-h-0 transition-opacity duration-200", panel.open && sideFocused && !showFull && "opacity-80")}
        onFocus={() => setSideFocused(false)}
        onPointerDown={() => setSideFocused(false)}
        // Double-click the empty part of a terminal pane's bar (not a tab or a button): hide the
        // terminals, or show them again (⌘J). A tab's own double-click still focuses its pane.
        onDoubleClick={(e) => {
          const el = e.target as Element;
          const bar = el.closest(".ao-header");
          if (!bar || el.closest("[data-tab-key], button, input")) return;
          const tabs = [...bar.querySelectorAll("[data-tab-key]")];
          if (!tabs.length || !tabs.every((t) => t.getAttribute("data-tab-key")?.startsWith("term:"))) return;
          e.preventDefault();
          toggleTerminals();
        }}
      >
        {/* A terminal being dragged: with the side panel closed, its right edge takes it there. */}
        {sideDrop !== "none" && !panel.open && (
          <div
            data-covers-app
            className={cn(
              "pointer-events-none absolute inset-y-0 right-0 z-50 flex w-12 items-center justify-center border-l-2 border-dashed duration-150 animate-in fade-in-0",
              sideDrop === "over" ? "border-sky-500/80 bg-sky-500/15" : "border-sky-500/30 bg-sky-500/5",
            )}
          >
            <ArrowRightToLine className="size-4 text-sky-300" />
          </div>
        )}
        <Workspace<TabData>
          key={task.id}
          workspaceRef={workspaceRef}
          defaultModel={initialModel}
          onModelChanged={onModelChanged}
          disableDrop={dropBlocked}
          hiddenTabBehavior="keep-mounted"
          className="h-full w-full"
          classNames={{
            ...CLASS_NAMES,
            tabset: (t: TabsetNode<TabData>) =>
              cn(
                CLASS_NAMES.tabset,
                t.id === focusedId && !(panel.open && sideFocused) && "is-focused",
                // A web page is a native view over the pane: it would hide all but the top of
                // the focus outline (a stray blue line over the tab bar), so no flash there. The
                // selected tab's blue line stays.
                (t.tabs.find((x) => x.id === t.selectedId) ?? t.tabs[0])?.data.kind === "browser" && "no-focus-flash",
                isHidden(t) && "is-collapsed",
                // The chat's pane: its tab bar floats over the conversation (index.css, .is-chat).
                t.tabs.some((x) => x.data.kind === "chat") && "is-chat",
                tabsCut[t.id]?.left && "tabs-cut-left",
                tabsCut[t.id]?.right && "tabs-cut-right",
                // Focused: an accent edge round the pane, so it reads as a mode, not the whole layout.
                focusMode?.id === t.id && "outline-1 outline-solid -outline-offset-1 outline-sky-500/40",
              ),
          }}
          renderSeparator={() => (
            <Separator className="bg-border transition-colors hover:bg-primary/60 aria-[orientation=horizontal]:h-px aria-[orientation=vertical]:w-px" />
          )}
          renderTab={(tab, props) => {
            const selected = props["data-tab-selected"] === true || props["data-tab-selected"] === "true";
            const chat = chatOf(tab);
            const tabEl = (
              <div
                {...props}
                data-tab-key={tab.id}
                // Middle-click closes it, as the × does (not the chat tab, which has none).
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    if (!tab.disableClose) workspaceRef.current?.closeTab(tab.id);
                    return;
                  }
                }}
                // Like cmux: double-click a tab to give its pane the whole workspace, again to restore.
                onDoubleClick={(e) => {
                  if ((e.target as Element).closest("button, input")) return;
                  const ws = workspaceRef.current;
                  if (!ws) return;
                  const model = ws.getModel();
                  const holder = allTabsets(model.root).find((t) => t.tabs.some((x) => x.id === tab.id));
                  if (model.maximizedTabsetId) ws.restoreTabset();
                  else if (holder) ws.maximizeTabset(holder.id);
                  if (holder) focusTabset(holder.id);
                }}
                className={cn(tabClass(selected, props.className), chat && unread.has(chat.id) && "font-medium !text-foreground")}
              >
                {tab.data.kind === "chat" ? (
                  <ChatTabIcon
                    status={chatOf(tab)?.status}
                    wait={waitKind(approvals.filter((a) => a.chatId === chatOf(tab)?.id))}
                    unread={!!chat && unread.has(chat.id)}
                  />
                ) : tab.data.kind === "browser" ? (
                  <TabSiteIcon url={tab.data.url} />
                ) : (
                  <SquareTerminal className="size-3.5 shrink-0" />
                )}
                {tab.data.kind === "terminal" && terminalRan.has(tab.data.session) && (
                  // Claude ran something here while it was out of sight.
                  <span title={ranTip(terminalRan.get(tab.data.session)!)} className="-ml-1 size-1.5 shrink-0 -translate-y-1 rounded-full bg-sky-400 duration-200 animate-in zoom-in-50" />
                )}
                {tab.data.kind === "chat" ? (
                  <ChatTabTitle
                    chat={chatOf(tab)}
                    fallback={tab.title ?? "Chat"}
                    editing={renamingTab === tab.id}
                    naming={!!chatOf(tab) && naming.includes(chatOf(tab)!.id)}
                    onEdit={(on) => setRenamingTab(on ? tab.id : null)}
                    onError={onError}
                  />
                ) : (
                  <span className="truncate">{tab.title}</span>
                )}
                <TabCloseButton className="ml-1 rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted">
                  <X className="size-3" />
                </TabCloseButton>
              </div>
            );
            if (tab.data.kind === "terminal") {
              const session = tab.data.session;
              return (
                <ContextMenu>
                  <ContextMenuTrigger asChild>{tabEl}</ContextMenuTrigger>
                  <ContextMenuContent className="w-52">
                    <ContextMenuItem onSelect={() => openInTerminalApp(session)}>
                      <AppWindow /> Open in Terminal app
                    </ContextMenuItem>
                    <ContextMenuItem onSelect={() => moveTerminalToSide(session)}>
                      <ArrowRightToLine /> Move to the side panel
                    </ContextMenuItem>
                    {!tab.disableClose && (
                      <>
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={() => workspaceRef.current?.closeTab(tab.id)}>
                          <X /> Close
                        </ContextMenuItem>
                      </>
                    )}
                  </ContextMenuContent>
                </ContextMenu>
              );
            }
            if (tab.data.kind !== "chat") return tabEl;
            return (
              <ContextMenu>
                <ContextMenuTrigger asChild>{tabEl}</ContextMenuTrigger>
                <ContextMenuContent className="w-52">
                  <ContextMenuItem onSelect={() => setTimeout(() => setRenamingTab(tab.id), 0)}>
                    <Pencil /> Rename
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={!chat?.sessionId}
                    onSelect={() => chat && void daemon.regenerateChatTitle(chat.id).catch((err) => onError(errorText(err)))}
                  >
                    <Sparkles /> Regenerate title
                  </ContextMenuItem>
                  <ContextMenuItem
                    disabled={!chat?.sessionId}
                    onSelect={() => chat && (chat.terminal ? showTerminal(chat.terminal) : openChatInTerminal(chat))}
                  >
                    <SquareTerminal /> {chat?.terminal ? "Show its terminal" : "Open in terminal"}
                  </ContextMenuItem>
                  {chat?.terminal && (
                    <ContextMenuItem onSelect={() => openInTerminalApp(chat.terminal!)}>
                      <AppWindow /> Open in Terminal app
                    </ContextMenuItem>
                  )}
                  {chat?.titleByUser && (
                    <ContextMenuItem onSelect={() => void daemon.renameChat(chat.id, "").catch((err) => onError(errorText(err)))}>
                      <RotateCcw /> Use automatic title
                    </ContextMenuItem>
                  )}
                  {!tab.disableClose && (
                    <>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => workspaceRef.current?.closeTab(tab.id)}>
                        <X /> Close
                      </ContextMenuItem>
                    </>
                  )}
                </ContextMenuContent>
              </ContextMenu>
            );
          }}
          renderTabsetToolbar={(tabset: TabsetNode<TabData>) => {
            // The chat's pane holds just the chat (one per task): it opens a browser in the
            // side panel and a terminal below. Terminal panes add terminals, split, and hide.
            const terminalsOnly = tabset.tabs.length > 0 && tabset.tabs.every((t) => t.data.kind === "terminal");
            const selected = tabset.tabs.find((t) => t.id === tabset.selectedId) ?? tabset.tabs[0];
            return (
            <div className="flex min-w-0 flex-1 items-center gap-0.5 px-1">
              {/* "+" right after the tabs (like a browser): another terminal. */}
              {terminalsOnly && (
                <ToolbarButton title="New terminal (⌘T)" onClick={() => void addTerminal({ tabsetId: tabset.id })}>
                  <Plus className="size-4" />
                </ToolbarButton>
              )}
              {/* Empty space: clicking it on a collapsed pane opens it, as the strip used to. */}
              <div
                className="h-full flex-1"
                onClick={() => {
                  const ws = workspaceRef.current;
                  if (!ws) return;
                  if (rowHidden(tabset)) showTerminals(ws);
                  else if (tabset.collapsed) ws.expandTabset(tabset.id);
                }}
              />
              <TabListMenu
                tabset={tabset}
                onCut={onTabsCut}
                onSelect={(id) => {
                  workspaceRef.current?.selectTab(id);
                  focusTabset(tabset.id);
                }}
                onClose={(id) => workspaceRef.current?.closeTab(id)}
                titleOf={(t) => chatOf(t)?.title ?? t.title ?? ""}
                chatState={(t) => {
                  const c = chatOf(t);
                  return c ? { status: c.status, wait: waitKind(approvals.filter((a) => a.chatId === c.id)), unread: unread.has(c.id) } : null;
                }}
              />
              {/* The shown terminal (or a chat handed to one) in the Mac's Terminal app: same live session. */}
              {(() => {
                const s = selected?.data.kind === "terminal" ? selected.data.session : selected ? chatOf(selected)?.terminal : null;
                return s ? (
                  <ToolbarButton title="Open this terminal in the Terminal app (e.g. on another screen)" onClick={() => openInTerminalApp(s)}>
                    <AppWindow className="size-3.5" />
                  </ToolbarButton>
                ) : null;
              })()}
              {terminalsOnly ? (
                <>
                  <ToolbarButton
                    title="New terminal to the right (⌘D)"
                    onClick={() => void addTerminal({ tabsetId: tabset.id, region: "right" })}
                  >
                    <Columns2 className="size-3.5" />
                  </ToolbarButton>
                  <ToolbarButton
                    title="New terminal below (⌘⇧D)"
                    onClick={() => void addTerminal({ tabsetId: tabset.id, region: "bottom" })}
                  >
                    <Rows2 className="size-3.5" />
                  </ToolbarButton>
                </>
              ) : (
                <>
                  {closedChats.length > 0 && <PreviousChats chats={closedChats} onView={viewPastChat} onSwitch={reopenChat} onDelete={deletePastChat} />}
                  <ToolbarButton title="New browser tab, in the side panel (⌘⇧B)" onClick={() => addBrowser()}>
                    <Globe className="size-3.5" />
                  </ToolbarButton>
                  <ToolbarButton
                    title="New terminal below (⌘⇧D)"
                    onClick={addTerminalBelow}
                  >
                    <Rows2 className="size-3.5" />
                  </ToolbarButton>
                </>
              )}
              {terminalsOnly && (
                <ToolbarButton
                  title={`${terminalsHidden ? "Show" : "Hide"} terminals (⌘J)${terminalsHidden && tabset.tabs.some((t) => t.data.kind === "terminal" && terminalRan.has(t.data.session)) ? "\nClaude ran a command in one while they were hidden" : ""}`}
                  onClick={toggleTerminals}
                >
                  <span className="relative flex">
                    {terminalsHidden ? <PanelBottomOpen className="size-3.5" /> : <PanelBottomClose className="size-3.5" />}
                    {terminalsHidden && tabset.tabs.some((t) => t.data.kind === "terminal" && terminalRan.has(t.data.session)) && (
                      <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-sky-400" />
                    )}
                  </span>
                </ToolbarButton>
              )}
              {focusMode?.id === tabset.id && (
                <button
                  onClick={() => {
                    workspaceRef.current?.restoreTabset();
                    focusTabset(tabset.id);
                  }}
                  title="Show the other panes again (double-click a tab, or ⌘⇧↩)"
                  className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] text-sky-300 transition-colors duration-200 animate-in fade-in-0 hover:bg-sky-500/25"
                >
                  <Minimize2 className="size-3" />
                  Focused{focusMode.hidden > 0 ? ` · ${focusMode.hidden} ${focusMode.hidden === 1 ? "pane" : "panes"} hidden` : ""}
                  <span className="text-sky-300/60">· Restore</span>
                </button>
              )}
              {/* While focused, the pill above is the way back. */}
              {focusMode?.id !== tabset.id && (
                <TabsetMaximizeButton className={TOOLBAR_BUTTON} title="Focus this pane (double-click a tab, ⌘⇧↩)">
                  <Maximize2 className="size-3.5" />
                </TabsetMaximizeButton>
              )}
              {/* Closed side panel: its button sits at the end of the top-right pane's toolbar (open,
                  the panel's own close button is in the same spot). */}
              {!panel.open && tabset.id === (focusMode?.id ?? topRightId) && (
                <ToolbarButton title="Open the side panel: side chat, changes, files, notes (⌘;)" onClick={toggleSidePanel}>
                  <PanelRight className="size-3.5" />
                </ToolbarButton>
              )}
            </div>
            );
          }}
          renderTabContent={(tab) => (
            <LinkOpenerContext.Provider value={(url, opts) => openLink(url, tab.id, opts)}>
            <div className="relative h-full w-full">
            {zoomShown?.tabId === tab.id && (
              <div
                key={zoomShown.n}
                className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full border bg-popover/95 px-3 py-1 text-xs tabular-nums shadow-md duration-150 animate-in fade-in-0 zoom-in-95"
              >
                {Math.round(zoomShown.zoom * 100)}%
              </div>
            )}
            {tab.data.kind === "chat" ? (
              <ChatView
                zoom={tab.data.zoom ?? 1}
                onOpenInTerminal={openChatInTerminal}
                onContinue={setConfirmHandoff}
                handingOff={!!handingOff}
                onShowTerminal={showTerminal}
                task={task}
                repos={repos}
                tabKey={tab.data.chatId ?? "main"}
                chats={chats}
                approvals={approvals}
                onError={onError}
              />
            ) : tab.data.kind === "browser" ? (
              <BrowserView
                browserId={`${task.id}:${tab.id}`}
                url={tab.data.url}
                port={task.port}
                // Remember the page in the saved layout; the tab shows the page's title.
                zoom={tab.data.zoom ?? 1}
                onNavigate={(url) => workspaceRef.current?.updateTab(tab.id, { data: { kind: "browser", url, zoom: tab.data.zoom } })}
                onTitle={(title) => workspaceRef.current?.updateTab(tab.id, { title })}
                onPageFocus={() => focusTabOf(tab.id, true)}
                onOpenTab={(url, background) => void openSideTab(task.id, "browser", { fresh: true, url, background })}
              />
            ) : (
              <TerminalView taskId={task.id} session={tab.data.session} zoom={tab.data.zoom ?? 1} />
            )}
            </div>
            </LinkOpenerContext.Provider>
          )}
        />
      </div>
      </ResizablePanel>
      {/* Always there (collapsed to nothing when closed), so opening and closing can
          slide, and its browser pages and terminals stay loaded while it's closed. */}
          <ResizableHandle className={cn(!panel.open && "hidden")} onPointerDown={() => (draggingSide.current = true)} />
          <ResizablePanel
            id="side"
            panelRef={sidePanelRef}
            collapsible
            collapsedSize={0}
            defaultSize={panel.open ? savedPanelWidth() : 0}
            minSize={300}
            onResize={(size) => {
              // Your width, from dragging the divider (not the sizes it passes through opening or closing).
              if (draggingSide.current) savePanelWidth(size.asPercentage);
              // Dragged shut (past its smallest width): it's closed. Only while dragging the
              // divider: opening reports a size of 0 before the panel has grown.
              if (size.asPercentage === 0 && draggingSide.current && panelOf(task.id).open) setPanelOpen(task.id, false);
            }}
          >
            <LinkOpenerContext.Provider value={(url, opts) => openLink(url, "", opts)}>
              <div ref={sideContent} className="relative h-full" onFocus={() => setSideFocused(true)} onPointerDown={() => setSideFocused(true)}>
                {/* A terminal being dragged from under the chat: dropping it here moves it into the panel. */}
                {sideDrop !== "none" &&
                  (panel.tabs.length === 0 ? (
                    <div
                      data-covers-app
                      className={cn(
                        "pointer-events-none absolute inset-1 z-50 flex items-center justify-center rounded-xl border-2 border-dashed text-sm duration-150 animate-in fade-in-0",
                        sideDrop === "over" || sideDrop === "split" ? "border-sky-500/80 bg-sky-500/15 text-sky-200" : "border-sky-500/30 bg-sky-500/5 text-sky-300/70",
                      )}
                    >
                      Move to the side panel
                    </div>
                  ) : (
                    // Two places to drop: as a tab (most of it), or in a split (its last 40%).
                    <div data-covers-app className={cn("pointer-events-none absolute inset-1 z-50 flex gap-1 duration-150 animate-in fade-in-0", dropDir === "down" ? "flex-col" : "flex-row")}>
                      {(
                        [
                          { id: "over", label: "Open as a tab", grow: "flex-[3]" },
                          { id: "split", label: dropDir === "down" ? "Open in a split below" : "Open in a split beside", grow: "flex-[2]" },
                        ] as const
                      ).map((z) => (
                        <div
                          key={z.id}
                          className={cn(
                            "flex min-h-0 min-w-0 items-center justify-center rounded-xl border-2 border-dashed text-sm",
                            z.grow,
                            sideDrop === z.id ? "border-sky-500/80 bg-sky-500/15 text-sky-200" : "border-sky-500/30 bg-sky-500/5 text-sky-300/70",
                          )}
                        >
                          {z.label}
                        </div>
                      ))}
                    </div>
                  ))}
                <SidePanel
                  task={task}
                  chats={openChats}
                  sideModel={sideModel}
                  focused={sideFocused}
                  approvals={approvals.filter((a) => taskChats.some((c) => c.id === a.chatId))}
                  newTerminal={freeSession}
                  onMoveToRow={moveTerminalToRow}
                  onDragTerminal={dragTerminalFromSide}
                  allChats={taskChats}
                  previousCount={closedChats.length}
                  renderPrevious={() => (
                    <div className="h-full overflow-y-auto p-2">
                      <div className="px-2 pt-1 pb-2 text-xs text-muted-foreground">
                        This task's earlier chats. A click opens one to read; ↺ switches back to it.
                      </div>
                      <PreviousChatsList chats={closedChats} onView={viewPastChat} onSwitch={reopenChat} onDelete={deletePastChat} />
                    </div>
                  )}
                  renderPast={(chatId) => {
                    const c = taskChats.find((x) => x.id === chatId);
                    if (!c) return <p className="p-6 text-sm text-muted-foreground">This chat was deleted.</p>;
                    return (
                      <ChatView
                        readOnly
                        zoom={1}
                        onOpenInTerminal={() => {}}
                        onShowTerminal={showTerminal}
                        task={task}
                        repos={repos}
                        tabKey={c.tabKey}
                        chats={chats}
                        approvals={[]}
                        onError={onError}
                        header={
                          openChatKeys.has(c.tabKey) ? undefined : (
                            <button
                              onClick={() => reopenChat(c)}
                              title="Make this the task's chat again; the current one becomes a previous chat"
                              className="flex items-center gap-1.5 rounded-full border bg-background/85 px-2.5 py-1 text-[11px] text-muted-foreground shadow-sm backdrop-blur hover:text-foreground"
                            >
                              <RotateCcw className="size-3" /> Read-only · Switch back to this chat
                            </button>
                          )
                        }
                      />
                    );
                  }}
                  onPageFocus={() => {
                    pageFocused.current = true;
                    setSideFocused(true);
                  }}
                  onError={onError}
                  chatNeedsYou={taskChats.some((c) => unread.has(c.id) || c.status === "needs_approval")}
                  hasPullRequest={!!shipStatus?.repos.some((r) => r.pr)}
                  onPullRequestChanged={() => void refreshShip()}
                />
              </div>
            </LinkOpenerContext.Provider>
          </ResizablePanel>
      </ResizablePanelGroup>
      </div>
    </div>
  );
}

/**
 * A chat tab's title: the chat's own (automatic or set by hand), else "Chat",
 * "Chat 2"… Double-click to rename; an empty name goes back to the automatic one.
 */
function ChatTabTitle({
  chat,
  fallback,
  editing,
  naming,
  onEdit,
  onError,
}: {
  chat?: Chat;
  fallback: string;
  editing: boolean;
  /** A title is being written: shimmer until it arrives. */
  naming: boolean;
  onEdit: (on: boolean) => void;
  onError: (m: string) => void;
}) {
  const title = chat?.title ?? fallback;
  const [draft, setDraft] = useState(title);
  useEffect(() => {
    if (editing) setDraft(chat?.title ?? "");
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (editing && chat) {
    const save = () => {
      onEdit(false);
      if (draft.trim() !== (chat.title ?? "")) void daemon.renameChat(chat.id, draft).catch((err) => onError(errorText(err)));
    };
    return (
      <input
        autoFocus
        value={draft}
        placeholder={fallback}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        // Keep keys and drags for the input, not the workspace's shortcuts or tab dragging.
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") save();
          if (e.key === "Escape") onEdit(false);
        }}
        className="w-32 min-w-0 rounded border border-sky-500/70 bg-background px-1 text-xs text-foreground outline-none"
      />
    );
  }
  return (
    <span
      className={cn("truncate duration-300 animate-in fade-in-0", naming && "shimmer-text")}
      key={title}
      title={chat?.title ? `${chat.title} (right-click to rename)` : "Right-click to rename"}
    >
      {title}
    </span>
  );
}

/** Every browser tab in a layout (floating ones too), as its page's tab key (`taskId:tabId`). */
function browserTabs(model: Model, taskId: string): Set<string> {
  const tabs = [...allTabs(model.root), ...(model.floating ?? []).flatMap((f) => f.tabs)];
  return new Set(tabs.filter((t) => t.data.kind === "browser").map((t) => `${taskId}:${t.id}`));
}

/** The tab keys of every chat tab in a layout ("main" for the first chat). */
function chatKeys(model: Model): Set<string> {
  return new Set(allTabs(model.root).flatMap((t) => (t.data.kind === "chat" ? [t.data.chatId ?? "main"] : [])));
}

/** "Closed chats": chats whose tab was closed, newest first. Their history and session are kept. */
/**
 * The task's earlier chats (handed off, or switched away from): a click opens one
 * read-only in the side panel; ↺ makes it the task's chat again (the current one
 * becomes a previous chat in turn). In the chat's toolbar and the side panel.
 */
export function PreviousChatsList({
  chats,
  onView,
  onSwitch,
  onDelete,
}: {
  chats: Chat[];
  onView: (c: Chat) => void;
  onSwitch: (c: Chat) => void;
  onDelete: (c: Chat) => void;
}) {
  const [confirming, setConfirming] = useState<string | null>(null);
  if (!chats.length) return <p className="px-2 py-3 text-xs text-muted-foreground">No previous chats.</p>;
  return (
    <div>
      {chats.map((c) => (
        <div key={c.id} className="group/closed flex items-center gap-1 rounded-md transition-colors hover:bg-muted">
          <button onClick={() => onView(c)} title="Read it in the side panel" className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left">
            <span className="min-w-0 flex-1 truncate text-sm">{c.title ?? "Untitled chat"}</span>
            <span className="shrink-0 text-[11px] text-muted-foreground">{timeAgo(c.updatedAt)}</span>
          </button>
          <button
            onClick={() => onSwitch(c)}
            title="Switch back to this chat (⌘⇧T for the latest): Claude picks up where it left off"
            className="flex h-6 shrink-0 items-center justify-center rounded px-1 text-muted-foreground opacity-0 transition-colors group-hover/closed:opacity-100 hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            onClick={() => (confirming === c.id ? onDelete(c) : setConfirming(c.id))}
            title={confirming === c.id ? "Click again to delete this chat's history for good" : "Delete"}
            className={cn(
              "mr-1 flex h-6 shrink-0 items-center justify-center rounded px-1 text-muted-foreground opacity-0 transition-colors group-hover/closed:opacity-100 hover:text-red-400",
              confirming === c.id && "bg-red-500/15 text-red-400 opacity-100",
            )}
          >
            {confirming === c.id ? <span className="text-[11px]">Delete?</span> : <Trash2 className="size-3.5" />}
          </button>
        </div>
      ))}
    </div>
  );
}

/** The chat toolbar's history button: the task's previous chats, from a list. */
function PreviousChats(props: { chats: Chat[]; onView: (c: Chat) => void; onSwitch: (c: Chat) => void; onDelete: (c: Chat) => void }) {
  const [open, setOpen] = useState(false);
  const close = <T,>(fn: (c: T) => void) => (c: T) => {
    setOpen(false);
    fn(c);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={TOOLBAR_BUTTON} title={`Previous chats (${props.chats.length}): read one, or switch back to it`}>
          <History className="size-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-1">
        <div className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">Previous chats</div>
        <div className="max-h-80 overflow-y-auto">
          <PreviousChatsList chats={props.chats} onView={close(props.onView)} onSwitch={close(props.onSwitch)} onDelete={props.onDelete} />
        </div>
        <div className="mt-1 border-t px-2 pt-1.5 pb-0.5 text-[10px] text-muted-foreground">
          A click opens it to read in the side panel. ↺ switches back to it, and this chat becomes a previous one.
        </div>
      </PopoverContent>
    </Popover>
  );
}

function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Chat tabs have no icon of their own; one appears only while the agent works, waits on you, or failed. */
function ChatTabIcon({ status, wait, unread }: { status?: Chat["status"]; wait: WaitKind | null; unread?: boolean }) {
  if (wait) return <WaitIcon kind={wait} />;
  if (unread && status !== "running" && status !== "queued") return <UnreadDot />;
  if (status === "running") return <Loader2 className="size-3.5 shrink-0 animate-spin text-sky-400" />;
  if (status === "needs_approval") return <ShieldAlert className="size-3.5 shrink-0 animate-pulse text-amber-400" />;
  if (status === "queued") return <Clock className="size-3.5 shrink-0 text-sky-400/70" />;
  if (status === "error") return <CircleAlert className="size-3.5 shrink-0 text-red-400" />;
  return null;
}

type Direction = "left" | "right" | "up" | "down";

/** The nearest tabset on screen in a direction from the given one (for ⌘⌥ arrows). */
function neighbourTabset(container: HTMLElement | null, fromId: string, dir: Direction): string | undefined {
  if (!container) return;
  const rects = [...container.querySelectorAll<HTMLElement>("[data-tabset-id]")]
    .filter((el) => el.getClientRects().length)
    .map((el) => ({ id: el.dataset.tabsetId!, r: el.getBoundingClientRect() }));
  const from = rects.find((x) => x.id === fromId)?.r;
  if (!from) return;
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best: { id: string; score: number } | undefined;
  for (const { id, r } of rects) {
    if (id === fromId) continue;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    // Must lie in that direction; prefer close along it, then overlapping across it.
    const along = dir === "left" ? from.left - r.right : dir === "right" ? r.left - from.right : dir === "up" ? from.top - r.bottom : r.top - from.bottom;
    if (along < -2) continue;
    const across = dir === "left" || dir === "right" ? Math.abs(y - cy) : Math.abs(x - cx);
    const score = along + across * 0.5;
    if (!best || score < best.score) best = { id, score };
  }
  return best?.id;
}

const CLASS_NAMES = {
  // Size comes from the panel, never from the content: otherwise a terminal's
  // initial 24 rows stretch the tabset, it gets clipped, and fit() keeps 24 rows.
  // The focused tabset gets an accent outline (drawn on top, so it isn't hidden by
  // the terminal) and a brighter header; the others' headers are dimmed.
  // `isolate` keeps each pane's layers (the chat's floating message box is z-20)
  // inside it: in focus mode the focused pane is drawn over the others at z-index 1.
  tabset:
    "group/tabset relative isolate flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-background " +
    // z-40: over the chat's floating bar (z-30, index.css .is-chat), whose fade hid the top edge.
    "after:pointer-events-none after:absolute after:inset-0 after:z-40 after:border after:border-sky-500/70 after:opacity-0 " +
    // The outline only flashes when a pane gains focus; the tab's accent bar stays.
    "pane-focus-flash",
  // Collapsed (terminals hidden), the bar usually sits on the window's bottom edge: it grows
  // by 6px of padding to clear the rounded corners, without a bottom line, so it reads as one bar.
  header:
    "ao-header flex h-8 shrink-0 items-stretch border-b bg-sidebar " +
    "group-[.is-collapsed]/tabset:h-[38px] group-[.is-collapsed]/tabset:border-b-0 group-[.is-collapsed]/tabset:pb-1.5",
  // Never narrower than its buttons (+, all tabs, split…): when tabs don't fit,
  // the tab list shrinks and scrolls instead. It grows to fill the rest.
  toolbar: "ao-toolbar flex flex-[1_0_auto] items-center",
  // Scrolls sideways (trackpad, wheel, or the tab list menu) without a scrollbar
  // in the way of the close buttons.
  // ao-tablist: faded at an edge with tabs scrolled out of view (index.css, tabs-cut-*).
  tabList: "ao-tablist flex min-w-0 flex-initial items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
  tabPanels: "relative min-h-0 flex-1 overflow-hidden",
  tabContent: "absolute inset-0 overflow-hidden",
  dropIndicator: "rounded-md border border-primary/60 bg-primary/15 transition-[inset] duration-150",
  dragPreview: "rounded-md border bg-popover px-2 py-1 text-xs shadow-md",
};


/**
 * "All tabs" menu for a pane, like a browser's tab search: shown only when some
 * of the pane's tabs don't fit. Lists every tab, with a filter when there are many.
 */
function TabListMenu({
  tabset,
  onSelect,
  onClose,
  titleOf,
  chatState,
  onCut,
}: {
  tabset: TabsetNode<TabData>;
  /** Which ends of the tab list have tabs scrolled out of view (for the edge fades). */
  onCut: (tabsetId: string, left: boolean, right: boolean) => void;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  titleOf: (tab: TabNode<TabData>) => string;
  /** A chat tab's agent state, to show which tabs need you. */
  chatState: (tab: TabNode<TabData>) => { status: Chat["status"]; wait: WaitKind | null; unread?: boolean } | null;
}) {
  const hidden = useTabListOverflow({ includePartiallyVisible: true });
  const cutLeft = hidden.length > 0 && hidden.includes(tabset.tabs[0]?.id);
  const cutRight = hidden.length > 0 && hidden.includes(tabset.tabs[tabset.tabs.length - 1]?.id);
  useEffect(() => onCut(tabset.id, cutLeft, cutRight), [onCut, tabset.id, cutLeft, cutRight]);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  if (hidden.length === 0 && !open) return null;
  // The most pressing thing any chat here waits on (approval, then plan, then question).
  const waits = tabset.tabs.map((t) => chatState(t)?.wait).filter(Boolean) as WaitKind[];
  const attention = (["approval", "plan", "question"] as WaitKind[]).find((k) => waits.includes(k)) ?? null;

  const q = filter.trim().toLowerCase();
  const tabs = tabset.tabs.filter((t) => !q || titleOf(t).toLowerCase().includes(q));
  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setFilter("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          title={attention ? `All tabs (${tabset.tabs.length}) · ${WAIT[attention].label}` : `All tabs (${tabset.tabs.length})`}
          className={cn(TOOLBAR_BUTTON, "w-auto gap-0.5 px-1 text-[11px] tabular-nums", attention && WAIT[attention].text)}
        >
          {/* A hidden chat waiting on you shows here too. */}
          {attention ? <WaitIcon kind={attention} className="mr-0.5 size-3" /> : <GalleryHorizontalEnd className="mr-0.5 size-3" />}
          {tabset.tabs.length}
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-0 p-1" sideOffset={4}>
        {tabset.tabs.length > 6 && (
          <input
            autoFocus
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && tabs[0]) {
                onSelect(tabs[0].id);
                setOpen(false);
              }
            }}
            placeholder="Find a tab…"
            className="mb-1 h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus:border-sky-500/70"
          />
        )}
        <div className="max-h-80 overflow-y-auto">
          {tabs.map((t) => (
            <div
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => {
                onSelect(t.id);
                setOpen(false);
              }}
              onKeyDown={(e) => e.key === "Enter" && (onSelect(t.id), setOpen(false))}
              className={cn(
                "group/item flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
                t.id === tabset.selectedId && "bg-accent/60 font-medium",
              )}
            >
              {t.data.kind === "chat" ? (
                <ChatTabIcon {...(chatState(t) ?? { wait: null })} />
              ) : t.data.kind === "browser" ? (
                <TabSiteIcon url={t.data.url} className="text-muted-foreground" />
              ) : (
                <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{titleOf(t)}</span>
              {!t.disableClose && (
                <button
                  title="Close tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(t.id);
                  }}
                  className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity group-hover/item:opacity-100 hover:bg-background hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>
          ))}
          {tabs.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No tabs match.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ToolbarButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={title} onClick={onClick} className={TOOLBAR_BUTTON}>
      {children}
    </button>
  );
}
