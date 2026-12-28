import { useEffect, useRef, useState, useId } from "react";
import { ArrowDownToLine, Bot, ChevronDown, Columns2, Copy, FileCode, FolderOpen, FileText, History, FileDiff, FolderTree, GalleryHorizontalEnd, GitPullRequest, Globe, Maximize2, MessagesSquare, Minimize2, NotebookPen, PanelRightClose, Plus, Rows2, SquareTerminal, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { withoutSiteName } from "@/lib/pageTitle";
import { TabSiteIcon } from "@/components/SiteIcon";
import { useReorder } from "@/lib/useReorder";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { SideChat } from "@/components/side/SideChat";
import { ChangesView } from "@/components/side/ChangesView";
import { FilesView } from "@/components/side/FilesView";
import { NotesView } from "@/components/side/NotesView";
import { AgentsView } from "@/components/side/AgentsView";
import { TerminalView } from "@/components/TerminalView";
import { BrowserView, browserTitle } from "@/components/BrowserView";
import { MULTI_KINDS, closeSideTab, fillSide, flipSplit, moveSideTab, openSideTab, selectSideTab, setPanelFull, setPanelOpen, setSplitSize, splitSideTab, unsplitSide, updateSideTab, usePanel, useSideChat, useSideZoom, type SideKind, type SideTab, type SplitDir } from "@/lib/sidePanel";
import { errorText } from "@/lib/daemon";
import { FindBar, useDomFind, useFindRequest } from "@/components/FindBar";
import { TOOLBAR_BUTTON, tabClass } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { ApprovalRequest, Chat, Task } from "@/types";
import { DocView } from "@/components/side/DocView";
import { FileTabView } from "@/components/side/FileTabView";
import { resolveLinkedPath } from "@/components/chat/FileMenu";
import { parseFileLink } from "@/lib/docLinks";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ObsidianIcon } from "@/components/ObsidianIcon";
import { TicketIcon } from "@/components/JiraIcon";
import { SpotifyIcon } from "@/components/SpotifyIcon";
import { SPOTIFY_HOME, SPOTIFY_PAGE, spotifyEnabled } from "@/lib/spotify";
import { TicketTab } from "@/components/IssuesView";
import { PullRequestTab } from "@/components/side/PullRequestTab";
import { SplitZones, splitZone, type SplitZone } from "@/components/side/SplitDrop";
import { VaultView } from "@/components/side/VaultView";
import { ranTip, setVisibleTerminals, useTerminalRan } from "@/lib/terminalActivity";

export const SIDE_ITEMS: { kind: SideKind; label: string; icon: typeof Plus; keys?: string; hint: string }[] = [
  { kind: "chat", label: "Side chat", icon: MessagesSquare, keys: "⌘⇧;", hint: "Ask about the task without interrupting its chats" },
  { kind: "terminal", label: "Terminal", icon: SquareTerminal, hint: "A shell in the task's folder" },
  { kind: "browser", label: "Browser", icon: Globe, keys: "⌘⇧B", hint: "A web page: your dev server, docs, anything" },
  { kind: "changes", label: "Changes", icon: FileDiff, keys: "⌘⇧G", hint: "What the agents changed in each repo" },
  { kind: "files", label: "Files", icon: FolderTree, keys: "⌘⇧F", hint: "The task's folder, read-only" },
  { kind: "notes", label: "Notes", icon: NotebookPen, keys: "⌘⇧N", hint: "Links, test logins, anything: you and the agents add to them" },
  { kind: "vault", label: "Obsidian", icon: ObsidianIcon as unknown as typeof Plus, hint: "Your Obsidian vault's notes, read-only" },
  { kind: "ticket", label: "Ticket", icon: TicketIcon as unknown as typeof Plus, hint: "The task's Jira ticket: read it, comment, change its status" },
  { kind: "pr", label: "Pull request", icon: GitPullRequest, hint: "The task's pull request: checks, reviews, comments; merge, draft, re-run" },
  { kind: "agents", label: "Agents", icon: Bot, keys: "⌘⇧A", hint: "Follow the subagents Claude starts: their steps and reports" },
  { kind: "previous", label: "Previous chats", icon: History, hint: "This task's earlier chats: read one, or switch back to it" },
  { kind: "spotify", label: "Spotify", icon: SpotifyIcon as unknown as typeof Plus, hint: "Your music: one Spotify for every task, playing on while you work" },
];

/** An earlier chat (read-only): not offered in the + menu, opened from Previous chats. */
const PAST_ITEM = { kind: "past" as SideKind, label: "Previous chat", icon: History, hint: "" };
/** A Markdown note opened from a link (an Obsidian note): not in the + menu either. */
const DOC_ITEM = { kind: "doc" as SideKind, label: "Note", icon: FileText, hint: "" };
/** A file a chat linked: not in the + menu either. */
const FILE_ITEM = { kind: "file" as SideKind, label: "File", icon: FileCode, hint: "" };
const itemOf = (kind: SideKind) => SIDE_ITEMS.find((i) => i.kind === kind) ?? (kind === "doc" ? DOC_ITEM : kind === "file" ? FILE_ITEM : PAST_ITEM);

/** Whether the open task has previous chats (set by the panel as it draws; one panel shows at a time). */
let hasPrevious = false;
/** Whether the open task has a Jira ticket (set the same way): Ticket is offered only then. */
let hasTicket = false;
/** Whether the task's branch has a pull request (set the same way): Pull request is offered only then. */
let hasPr = false;
/** What the + menu and the empty panel offer: Previous chats only once there are some. */
const visibleItems = () => SIDE_ITEMS.filter((i) => (i.kind !== "previous" || hasPrevious) && (i.kind !== "ticket" || hasTicket) && (i.kind !== "pr" || hasPr) && (i.kind !== "spotify" || spotifyEnabled()));

/** A tab's name: side chats and terminals numbered from the second, a browser by its page. */
function tabTitle(tab: SideTab, task: Task, chatIndex: number, chats: Chat[] = []): string {
  const item = itemOf(tab.kind);
  if (tab.kind === "past") return chats.find((c) => c.id === tab.chatId)?.title ?? "Previous chat";
  if (tab.kind === "chat") return chatIndex > 0 ? `${item.label} ${chatIndex + 1}` : item.label;
  if (tab.kind === "terminal") {
    const s = tab.session ?? "";
    return s === task.tmuxSession || !s.startsWith(task.tmuxSession) ? "Terminal" : `Terminal ${s.slice(task.tmuxSession.length + 2)}`;
  }
  if (tab.kind === "browser") return tab.title || (tab.url ? browserTitle(tab.url) : "New tab");
  if (tab.kind === "doc") return tab.title || "Note";
  if (tab.kind === "file") return tab.title || tab.file?.split("#")[0].split("/").pop() || "File";
  if (tab.kind === "vault") return tab.title || "Obsidian";
  if (tab.kind === "ticket") return task.ticketKey ?? "Ticket";
  if (tab.kind === "pr") return "Pull request";
  return item.label;
}

/** A tab's second line on hover: where it is (a page's site, a file's path), or what kind it is. */
function tabWhere(tab: SideTab): string | null {
  if (tab.kind === "browser") {
    try {
      return tab.url ? new URL(tab.url).host.replace(/^www\./, "") : null;
    } catch {
      return tab.url ?? null;
    }
  }
  if (tab.kind === "file" && tab.file) return parseFileLink(tab.file).path;
  if (tab.kind === "doc") return "Note";
  if (tab.kind === "vault") return "Obsidian";
  if (tab.kind === "chat") return "Side chat (not saved)";
  if (tab.kind === "past") return "Previous chat";
  if (tab.kind === "ticket") return "Jira ticket";
  if (tab.kind === "pr") return "GitHub pull request";
  return null;
}

/**
 * The side panel (⌘;): beside the whole workspace, terminals included. Side
 * chats, terminals, browsers, the task's changes, its files and its notes, as
 * tabs; + adds one. It can go full screen over the workspace.
 */
export function SidePanel({
  task,
  chats,
  sideModel,
  focused,
  approvals = [],
  newTerminal,
  onMoveToRow,
  onDragTerminal,
  incoming = null,
  allChats = [],
  renderPast,
  previousCount = 0,
  renderPrevious,
  onPageFocus,
  onError,
  chatNeedsYou,
  hasPullRequest = false,
  onPullRequestChanged,
}: {
  task: Task;
  chats: Chat[];
  /** Approvals waiting in the task's chats (subagents' ones show on their cards). */
  approvals?: ApprovalRequest[];
  sideModel: string | null;
  /** Keyboard focus is in the panel (tracked by the workspace, so only one place shows focus). */
  focused: boolean;
  /** Starts a terminal for a new tab (the task's first one if it isn't open anywhere). */
  newTerminal: () => Promise<string>;
  /** A terminal tab goes into the row under the chat (its menu). */
  onMoveToRow: (session: string) => void;
  /** A terminal tab pressed: dragging it down drops it under the chat. */
  onDragTerminal: (e: React.PointerEvent, session: string) => void;
  /** A terminal dragged in from under the chat: where it would go ("away": not over the panel yet). */
  incoming?: SplitZone | "away" | null;
  /** Every chat of the task (for earlier chats' names). */
  allChats?: Chat[];
  /** An earlier chat, read-only (rendered by the workspace, which has what a chat view needs). */
  renderPast: (chatId: string) => React.ReactNode;
  /** The task's previous chats (the + menu offers the list only when there are some). */
  previousCount?: number;
  renderPrevious: () => React.ReactNode;
  /** A browser tab's page got focus (it's a native view, outside this document). */
  onPageFocus: () => void;
  onError: (message: string) => void;
  /** Full screen hides the task's chats: one of them finished or waits on you. */
  chatNeedsYou: boolean;
  /** The task's branch has a pull request (the + menu offers Pull request only then). */
  hasPullRequest?: boolean;
  /** Something was done to it from the tab: the header reads it again. */
  onPullRequestChanged?: () => void;
}) {
  const panel = usePanel(task.id);
  const panelId = useId();
  const split = panel.split;
  /** On screen: the main pane's tab, and the split pane's. */
  const shown = (id: string) => id === panel.active || (!!split && split.tab === id);
  // The side panel's terminals on screen: a command Claude runs there needs no dot.
  const shownSessions = panel.open ? panel.tabs.flatMap((t) => (shown(t.id) && t.kind === "terminal" && t.session ? [t.session] : [])).join("\n") : "";
  useEffect(() => {
    setVisibleTerminals(panelId, new Set(shownSessions ? shownSessions.split("\n") : []));
    return () => setVisibleTerminals(panelId, new Set());
  }, [shownSessions, panelId]);
  // The open panel's (in a split view the other task's is mounted too, closed).
  if (panel.open) {
    hasPrevious = previousCount > 0;
    hasTicket = !!task.ticketKey;
    hasPr = hasPullRequest;
  }
  // ⌘F in a side chat, Changes, Files, Notes, Agents or a previous chat: find in the tab
  // showing (terminals and browsers here have their own find).
  const [findOpen, closeFind, findNonce] = useFindRequest(`side:${task.id}`);
  const activeTab = useRef<HTMLDivElement>(null);
  const find = useDomFind(activeTab, findOpen);
  const activeId = panel.active;
  useEffect(() => closeFind(), [activeId, closeFind]);
  const add = (kind: SideKind, intoSplit?: SplitDir) => {
    if (kind === "terminal") {
      void newTerminal()
        .then((session) => openSideTab(task.id, "terminal", { session, intoSplit }))
        .catch((err) => onError(errorText(err)));
    } else openSideTab(task.id, kind, { fresh: MULTI_KINDS.includes(kind), intoSplit });
  };
  // The split's divider, dragged: the main pane's share of the room (20–80%).
  const content = useRef<HTMLDivElement>(null);
  const [resizingSplit, setResizingSplit] = useState(false);
  const dragSplit = (e: React.PointerEvent) => {
    if (e.button !== 0 || !split) return;
    e.preventDefault();
    const box = content.current?.getBoundingClientRect();
    if (!box) return;
    setResizingSplit(true);
    // No selecting text meanwhile; pages stay and follow the new size (BrowserView).
    document.documentElement.classList.add("no-select", "resizing-panes");
    const move = (ev: PointerEvent) => {
      const pct = split.dir === "down" ? ((ev.clientY - box.top) / box.height) * 100 : ((ev.clientX - box.left) / box.width) * 100;
      setSplitSize(task.id, Math.min(80, Math.max(20, pct)));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setResizingSplit(false);
      document.documentElement.classList.remove("no-select", "resizing-panes");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  // Where each pane sits in the content area (the split pane under its 28 px header).
  const HEADER = 28;
  /** Side by side, each pane has its own top row: the tab bar stops at the divider, and the second
      pane's header sits level with it (up out of the content area, by the bar's height). */
  const beside = split?.dir === "right";
  const BAR = 32;
  /** Room either side of the divider, so a page (drawn above the app) doesn't cover it. */
  const GAP = 3;
  const size = split?.size ?? 50;
  const mainBox: React.CSSProperties = !split
    ? { inset: 0 }
    : split.dir === "down"
      ? { top: 0, left: 0, right: 0, height: `calc(${size}% - ${GAP}px)` }
      : { top: 0, bottom: 0, left: 0, width: `calc(${size}% - ${GAP}px)` };
  const secondBox: React.CSSProperties =
    beside ? { top: 0, bottom: 0, right: 0, left: `calc(${size}% + ${GAP}px)` } : { left: 0, right: 0, bottom: 0, top: `calc(${size}% + ${GAP + HEADER}px)` };
  const headerBox: React.CSSProperties =
    beside ? { top: -BAR, right: 0, height: BAR, left: `calc(${size}% + ${GAP}px)` } : { left: 0, right: 0, height: HEADER, top: `calc(${size}% + ${GAP}px)` };
  const boxOf = (id: string): React.CSSProperties | undefined => (id === panel.active ? mainBox : split && split.tab === id ? secondBox : undefined);
  const splitTab = split?.tab ? panel.tabs.find((t) => t.id === split.tab) : undefined;
  const zoom = useSideZoom();
  // The list shown with nothing open: its keys work while the panel has focus (and the + menu is closed).
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const emptyRef = useRef(panel.tabs.length === 0);
  emptyRef.current = panel.tabs.length === 0;
  const listKeys = useListKeys(add, () => focusedRef.current && emptyRef.current && !menuOpen);
  // Showing the list (opened empty, or its last tab closed): the keyboard comes here,
  // so Enter picks from it rather than landing in a chat's message box.
  const root = useRef<HTMLDivElement>(null);
  // Too narrow for every tab's name: the tabs show just their icons (names on hover).
  const bar = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Dragged off the bar, over the content: it can go into a split, below or beside.
  const [dropping, setDropping] = useState<{ id: string; zone: SplitZone | null } | null>(null);
  const chip = useRef<HTMLDivElement>(null);
  const zoneAt = (at: { x: number; y: number }) => splitZone(at.x, at.y, content.current?.getBoundingClientRect(), split);
  const placeChip = useRef({ x: 0, y: 0 });
  // A tab dragged along the bar to a new place: the others slide aside, a placeholder shows where it lands.
  const reorder = useReorder({ axis: "x", container: strip, attr: "data-side-tab", onMove: (id, to) => moveSideTab(task.id, id, to), leaveAfter: 16,
    onOutside: (id, at) => hoverAt(id, at),
    onDropOutside: (id, at) => dropAt(id, at),
  });
  const hoverAt = (id: string, at: { x: number; y: number } | null) => {
    if (!at) return setDropping(null);
    placeChip.current = at;
    if (chip.current) chip.current.style.transform = `translate(${at.x + 12}px, ${at.y + 10}px)`;
    const zone = zoneAt(at);
    setDropping((was) => (was?.id === id && was.zone === zone ? was : { id, zone }));
  };
  const dropAt = (id: string, at: { x: number; y: number }) => {
    const zone = zoneAt(at);
    if (zone === "main") {
      // The split pane's tab, back over the main pane: it has the panel to itself.
      if (split?.tab === id) fillSide(task.id, id);
      else if (split && id !== panel.active) selectSideTab(task.id, id);
    } else if (zone && !(split?.tab === id && split.dir === zone)) splitSideTab(task.id, id, zone);
  };
  // The split pane's header drags its tab, like the tab itself.
  const dragHeader = (e: React.PointerEvent) => {
    const id = split?.tab;
    if (e.button !== 0 || !id || (e.target as Element).closest("[data-panel-buttons]")) return;
    const from = { x: e.clientX, y: e.clientY };
    let moving = false;
    const over = (ev: PointerEvent) => {
      // Back on the tab bar counts as the main pane.
      const b = bar.current?.getBoundingClientRect();
      const c = content.current?.getBoundingClientRect();
      const onBar = b && c && ev.clientX >= b.left && ev.clientX <= b.right && ev.clientY >= b.top && ev.clientY <= b.bottom;
      return onBar ? { x: c.left + 1, y: c.top + 1 } : { x: ev.clientX, y: ev.clientY };
    };
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 5) return;
      if (!moving) {
        moving = true;
        document.documentElement.classList.add("no-select");
      }
      dragRef.current.hoverAt(id, over(ev));
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!moving) return;
      document.documentElement.classList.remove("no-select");
      // The click that ends a drag doesn't also open the header's menu.
      const swallow = (c: MouseEvent) => c.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      dragRef.current.hoverAt(id, null);
      if (ev.type === "pointerup") dragRef.current.dropAt(id, over(ev));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const dragRef = useRef({ hoverAt, dropAt });
  dragRef.current = { hoverAt, dropAt };
  const droppingTab = dropping && panel.tabs.find((t) => t.id === dropping.id);
  // Names show while every tab gets at least NAMED_MIN px of the room the toolbar leaves (names cut
  // short as they shrink); past that, just icons. The toolbar is measured (its "Full screen ·
  // Restore" pill is wide), with room kept for the All tabs button so the switch doesn't flicker.
  const tools = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ bar: 0, tools: 0 });
  useEffect(() => {
    const el = bar.current;
    const tb = tools.current;
    if (!el || !tb) return;
    const measure = () => {
      // The toolbar's buttons, not its stretchy spacer.
      const used = [...tb.children].reduce((sum, c) => sum + (c.hasAttribute("data-spacer") ? 0 : (c as HTMLElement).offsetWidth + 2), 8);
      const allTabs = tb.querySelector("[data-all-tabs]") ? 0 : ALL_TABS_WIDTH;
      setRoom((r) => (r.bar === el.clientWidth && r.tools === used + allTabs ? r : { bar: el.clientWidth, tools: used + allTabs }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(tb);
    return () => ro.disconnect();
  }, []);
  // Little room (a narrow panel, a split): the selected tab is scrolled into view.
  useEffect(() => {
    // Only the strip itself: scrollIntoView also moved the clipped boxes around a closing panel.
    const box = strip.current;
    const tab = box?.querySelector(`[data-side-tab="${CSS.escape(activeId ?? "")}"]`);
    if (!box?.clientWidth || !tab) return;
    const b = box.getBoundingClientRect();
    const t = tab.getBoundingClientRect();
    if (t.left < b.left) box.scrollLeft -= b.left - t.left;
    else if (t.right > b.right) box.scrollLeft += Math.min(t.right - b.right, t.left - b.left);
  }, [activeId, split?.dir, split?.size, room.bar]);
  const iconsOnly = room.bar > 0 && (room.bar - room.tools) / Math.max(panel.tabs.length, 1) < NAMED_MIN;
  useEffect(() => {
    // Only while it's open (it stays mounted, collapsed, when closed).
    if (panel.open && panel.tabs.length === 0) requestAnimationFrame(() => root.current?.focus());
  }, [panel.tabs.length, panel.open]);

  // The % shows for a moment when it changes (like a pane's zoom).
  const [zoomShown, setZoomShown] = useState<{ zoom: number; n: number } | null>(null);
  // Only when the zoom changes (not when the panel opens).
  const lastZoom = useRef(zoom);
  useEffect(() => {
    if (lastZoom.current === zoom) return;
    lastZoom.current = zoom;
    setZoomShown((z) => ({ zoom, n: (z?.n ?? 0) + 1 }));
    const t = setTimeout(() => setZoomShown(null), 900);
    return () => clearTimeout(t);
  }, [zoom]);

  // The whole panel's buttons, at its top right corner: over the second pane when that's beside.
  const panelButtons = (
    <>
          {panel.tabs.length > 0 && (
            <SplitButtons dir={split?.dir} onPick={(dir) => (split ? flipSplit(task.id) : splitSideTab(task.id, null, dir))} onClose={() => unsplitSide(task.id)} />
          )}
          {panel.full ? (
            <button
              onClick={() => setPanelFull(task.id, false)}
              title="Show the chat and terminals again (double-click a tab, or ⌘⇧↩)"
              className="flex shrink-0 items-center gap-1.5 rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] whitespace-nowrap text-sky-300 transition-colors duration-200 animate-in fade-in-0 hover:bg-sky-500/25"
            >
              <Minimize2 className="size-3" />
              Full screen
              {chatNeedsYou && <span className="size-1.5 rounded-full bg-sky-400" title="The chat finished or needs you" />}
              <span className="text-sky-300/60">· Restore</span>
            </button>
          ) : (
            <button className={TOOLBAR_BUTTON} title="Full screen (double-click a tab, ⌘⇧↩)" onClick={() => setPanelFull(task.id, true)}>
              <Maximize2 className="size-3.5" />
            </button>
          )}
          <button className={TOOLBAR_BUTTON} title="Close the side panel (⌘;, or double-click the tab bar's empty part)" onClick={() => setPanelOpen(task.id, false)}>
            <PanelRightClose className="size-3.5" />
          </button>
    </>
  );

  return (
    <div ref={root} tabIndex={-1} data-side-panel className={cn(
        "group/tabset relative flex h-full min-w-0 flex-col bg-background outline-none",
        // The same outline flash as a pane in the workspace gaining focus (index.css).
        "pane-focus-flash after:pointer-events-none after:absolute after:inset-0 after:z-20 after:border after:border-sky-500/70 after:opacity-0",
        focused && "is-focused",
        // No flash over a web page: the native page covers all but the top of the outline (a
        // stray blue line over the tab bar and toolbar). The selected tab's blue line stays.
        panel.tabs.some((t) => shown(t.id) && (t.kind === "browser" || t.kind === "spotify")) && "no-focus-flash",
      )}>
      {/* The tab bar, like a pane's. */}
      {/* With no tabs (the list showing), the bar carries the selected line itself (index.css). */}
      <div
        ref={bar}
        className={cn("relative flex h-8 shrink-0 items-stretch border-b bg-sidebar", panel.tabs.length === 0 && "side-bar-empty", beside && "overflow-hidden")}
        style={beside ? { width: `calc(${size}% - ${GAP}px)` } : undefined}
        // Double-click the bar's empty part (not a tab or a button): closes the panel.
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("[data-side-tab], button, a, input")) return;
          setPanelOpen(task.id, false);
        }}
      >
        <div ref={strip} className="relative flex min-w-0 flex-initial items-stretch overflow-hidden">
          {/* Where a dragged tab will land. */}
          {reorder.slot && <ReorderSlot axis="x" slot={reorder.slot} />}
          {panel.tabs.map((t) => (
            <Tab
              key={t.id}
              dragging={reorder.draggingId === t.id}
              dragStyle={reorder.styleOf(t.id)}
              onReorder={(e) => reorder.start(e, t.id)}
              tab={t}
              title={tabTitle(t, task, panel.tabs.filter((x) => x.kind === "chat").indexOf(t), allChats)}
              selected={t.id === panel.active}
              inSplit={split?.dir && split.tab === t.id ? split.dir : undefined}
              onSplit={(dir) => (split?.tab === t.id ? flipSplit(task.id) : splitSideTab(task.id, t.id, dir))}
              taskId={task.id}
              // Squeezed: the others show just icons, the selected tab (and the split's) keep their names.
              iconOnly={iconsOnly && !shown(t.id)}
              onDoubleClick={() => setPanelFull(task.id, !panel.full)}
              onMoveToRow={t.kind === "terminal" && t.session ? () => onMoveToRow(t.session!) : undefined}
              onDragStart={t.kind === "terminal" && t.session ? (e) => onDragTerminal(e, t.session!) : undefined}
            />
          ))}
        </div>
        <div ref={tools} className="flex flex-[1_0_auto] items-center gap-0.5 px-1">
          <AddMenu taskId={task.id} onAdd={add} />
          <div data-spacer className="flex-1" />
          {/* Squeezed to icons: every tab by name, from a list (as in the workspace's panes). */}
          {iconsOnly && panel.tabs.length > 1 && <AllTabs task={task} tabs={panel.tabs} active={panel.active} chats={allChats} />}
          {!beside && panelButtons}
        </div>
      </div>

      <div ref={content} data-side-content className="relative min-h-0 flex-1">
        {dropping && <SplitZones zone={dropping.zone} split={split} mainLabel={!split || dropping.id === panel.active ? null : dropping.id === split.tab ? "Fill the panel" : "Show here"} fills={!!split && dropping.id === split.tab} />}
        {!dropping && incoming && panel.tabs.length > 0 && <SplitZones zone={incoming === "away" ? null : incoming} split={split} mainLabel="Open as a tab" />}
        {/* The dragged tab's name, by the pointer (a terminal's drag draws its own). */}
        {droppingTab && droppingTab.kind !== "terminal" && (
          <div
            ref={chip}
            className="pointer-events-none fixed top-0 left-0 z-50 max-w-48 truncate rounded-md border bg-popover px-2 py-1 text-xs shadow-lg"
            style={{ transform: `translate(${placeChip.current.x + 12}px, ${placeChip.current.y + 10}px)` }}
          >
            {tabTitle(droppingTab, task, panel.tabs.filter((x) => x.kind === "chat").indexOf(droppingTab), allChats)}
          </div>
        )}
        {zoomShown && (
          <div
            key={zoomShown.n}
            className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2 rounded-full border bg-popover/95 px-3 py-1 text-xs tabular-nums shadow-md duration-150 animate-in fade-in-0 zoom-in-95"
          >
            {Math.round(zoomShown.zoom * 100)}%
          </div>
        )}
        {panel.tabs.length === 0 && (
          // Nothing open: what it can show, like Claude's side panel.
          <div className="flex h-full items-center justify-center duration-200 animate-in fade-in-0">
            <div className="w-64">
              <ItemList index={listKeys.index} onHover={listKeys.setIndex} onPick={add} />
            </div>
          </div>
        )}
        {findOpen && <FindBar engine={find} onClose={closeFind} nonce={findNonce} className="absolute top-2 right-2" />}
        {/* Every tab stays mounted (a side chat keeps streaming, Files keeps its place); only the chosen one shows. */}
        {panel.tabs.map((t) => (
          <div key={t.id} ref={t.id === panel.active ? activeTab : undefined} className={cn("absolute", !shown(t.id) && "hidden")} style={boxOf(t.id)}>
            {t.kind === "chat" ? (
              <SideChat id={t.id} task={task} chats={chats} defaultModel={sideModel} active={shown(t.id) && panel.open} zoom={zoom} />
            ) : t.kind === "terminal" ? (
              // Terminals and pages zoom their own way (font size, page zoom), not as a whole.
              t.session ? <TerminalView taskId={task.id} session={t.session} zoom={zoom} /> : null
            ) : t.kind === "previous" ? (
              renderPrevious()
            ) : t.kind === "past" ? (
              t.chatId ? renderPast(t.chatId) : null
            ) : t.kind === "file" ? (
              <div className="h-full" style={zoom !== 1 ? { zoom } : undefined}>
                <FileTabView taskId={task.id} link={t.file ?? ""} onTitle={(title) => t.title !== title && updateSideTab(task.id, t.id, { title })} />
              </div>
            ) : t.kind === "doc" ? (
              <div className="h-full" style={zoom !== 1 ? { zoom } : undefined}>
                <DocView taskId={task.id} link={t.doc ?? ""} active={shown(t.id)} onTitle={(title) => updateSideTab(task.id, t.id, { title })} />
              </div>
            ) : t.kind === "spotify" ? (
              // One page for every task (its key isn't the task's): the tab in another task shows the same page, still playing.
              <BrowserView
                spotify
                browserId={SPOTIFY_PAGE}
                url={SPOTIFY_HOME}
                port={task.port}
                zoom={zoom}
                onNavigate={() => {}}
                onOpenTab={(url, background) => void openSideTab(task.id, "browser", { fresh: true, url, background, after: t.id })}
                onTitle={() => {}}
                onPageFocus={onPageFocus}
              />
            ) : t.kind === "browser" ? (
              <BrowserView
                browserId={`${task.id}:${t.id}`}
                url={t.url ?? ""}
                port={task.port}
                zoom={zoom}
                onNavigate={(url) => updateSideTab(task.id, t.id, { url })}
                onOpenTab={(url, background) => void openSideTab(task.id, "browser", { fresh: true, url, background, after: t.id })}
                onTitle={(title) => updateSideTab(task.id, t.id, { title })}
                onPageFocus={onPageFocus}
              />
            ) : (
              // Changes, Files and Notes zoom as a whole.
              <div className="h-full" style={zoom !== 1 ? { zoom } : undefined}>
                {t.kind === "changes" ? (
                  <ChangesView taskId={task.id} active={shown(t.id)} />
                ) : t.kind === "notes" ? (
                  <NotesView taskId={task.id} active={shown(t.id)} />
                ) : t.kind === "vault" ? (
                  <VaultView taskId={task.id} tabId={t.id} active={shown(t.id)} onTitle={(title) => updateSideTab(task.id, t.id, { title })} />
                ) : t.kind === "ticket" ? (
                  task.ticketKey ? (
                    <TicketTab ticketKey={task.ticketKey} />
                  ) : (
                    <p className="p-6 text-center text-sm text-muted-foreground">This task has no Jira ticket now.</p>
                  )
                ) : t.kind === "pr" ? (
                  <PullRequestTab taskId={task.id} active={shown(t.id)} onChanged={onPullRequestChanged} />
                ) : t.kind === "agents" ? (
                  <AgentsView task={task} chats={chats} approvals={approvals} active={shown(t.id)} />
                ) : (
                  <FilesView taskId={task.id} active={shown(t.id)} />
                )}
              </div>
            )}
          </div>
        ))}
        {split && (
          <>
            {/* The divider between the panes: dragged to share the room. */}
            <div
              role="separator"
              aria-orientation={split.dir === "down" ? "horizontal" : "vertical"}
              title="Drag to resize · double-click to share evenly"
              onPointerDown={dragSplit}
              onDoubleClick={() => setSplitSize(task.id, 50)}
              className={cn(
                "group/split absolute z-20 flex items-center justify-center",
                split.dir === "down" ? "right-0 left-0 h-3 -translate-y-1/2 cursor-row-resize" : "bottom-0 w-3 -translate-x-1/2 cursor-col-resize",
              )}
              style={split.dir === "down" ? { top: `${size}%` } : { left: `${size}%`, top: -BAR }}
            >
              <div className={cn(
                  "transition-colors duration-700 group-hover/split:bg-sky-500/60 group-hover/split:duration-150",
                  resizingSplit ? "bg-sky-500" : "bg-border",
                  split.dir === "down" ? "h-px w-full group-hover/split:h-[3px]" : "h-full w-px group-hover/split:w-[3px]",
                  resizingSplit && (split.dir === "down" ? "h-[3px]" : "w-[3px]"),
                )} />
            </div>
            {/* The split pane's header: what it shows (pick another), flip, close. */}
            <div className="absolute flex touch-none items-center gap-1 border-b bg-sidebar px-1.5 text-xs" style={headerBox} onPointerDown={dragHeader}>
              <SplitPicker task={task} tabs={panel.tabs.filter((t) => t.id !== panel.active)} current={splitTab ?? null} chats={allChats} onPick={(id) => splitSideTab(task.id, id)} />
              <span className="flex-1" />
              <div data-panel-buttons className="flex shrink-0 items-center gap-1">
              {beside ? (
                panelButtons
              ) : (
                <button className={TOOLBAR_BUTTON} title="Close the split (its tab stays open)" onClick={() => unsplitSide(task.id)}>
                  <X className="size-3.5" />
                </button>
              )}
              </div>
            </div>
            {/* Nothing picked yet: what to show here (a tab already open, or a new one). */}
            {split.tab === null && (
              <div className="absolute overflow-y-auto bg-background p-3" style={secondBox}>
                <SplitChoices task={task} open={panel.tabs.map((t) => t.kind)} tabs={panel.tabs.filter((t) => t.id !== panel.active)} chats={allChats} onPickTab={(id) => splitSideTab(task.id, id)} onPickKind={(k) => add(k, split.dir)} />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The toolbar's split buttons, below and beside: one or the other. The lit one closes the split. */
function SplitButtons({ dir, onPick, onClose }: { dir?: SplitDir; onPick: (dir: SplitDir) => void; onClose: () => void }) {
  return (["down", "right"] as const).map((d) => {
    const on = d === dir;
    const Icon = d === "down" ? Rows2 : Columns2;
    const where = d === "down" ? "below" : "beside";
    return (
      <button
        key={d}
        aria-pressed={on}
        className={cn(TOOLBAR_BUTTON, on && "bg-sky-500/15 text-sky-300 hover:bg-sky-500/25")}
        title={on ? "Close the split (its tab stays open)" : dir ? `Move the split ${where}` : `Split ${where}: show two tabs at once (or drag a tab down here)`}
        onClick={() => (on ? onClose() : onPick(d))}
      >
        <Icon className="size-3.5" />
      </button>
    );
  });
}

/** The split pane's tab, as a menu of the tabs it could show instead. */
function SplitPicker({ task, tabs, current, chats, onPick }: { task: Task; tabs: SideTab[]; current: SideTab | null; chats: Chat[]; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const label = (t: SideTab) => tabTitle(t, task, tabs.filter((x) => x.kind === "chat").indexOf(t), chats);
  const Icon = current ? itemOf(current.kind).icon : Plus;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="flex min-w-0 items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-muted" title="Show another tab here (or drag it to the other half to fill the panel)">
          {current?.kind === "browser" ? <TabSiteIcon url={current.url ?? ""} /> : <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
          <span className="truncate">{current ? label(current) : "Pick what to show"}</span>
          <ChevronDown className="size-3 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent data-covers-app align="start" className="w-56 gap-0 p-1 text-xs">
        {tabs.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">No other tab open.</p>}
        {tabs.map((t) => {
          const I = itemOf(t.kind).icon;
          return (
            <button
              key={t.id}
              onClick={() => {
                onPick(t.id);
                setOpen(false);
              }}
              className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted", t.id === current?.id && "bg-muted/60 font-medium")}
            >
              {t.kind === "browser" ? <TabSiteIcon url={t.url ?? ""} /> : <I className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate">{label(t)}</span>
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}

/** A new split's choices: one of the tabs already open, or something new. */
function SplitChoices({ task, open, tabs, chats, onPickTab, onPickKind }: { task: Task; /** The kinds open in either pane: one that can only be open once isn't offered as new. */ open: SideKind[]; tabs: SideTab[]; chats: Chat[]; onPickTab: (id: string) => void; onPickKind: (k: SideKind) => void }) {
  const [index, setIndex] = useState(0);
  return (
    <div className="mx-auto w-64 space-y-3 duration-150 animate-in fade-in-0">
      {tabs.length > 0 && (
        <div>
          <p className="mb-1 px-2 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">Open tabs</p>
          {tabs.map((t) => {
            const I = itemOf(t.kind).icon;
            return (
              <button key={t.id} onClick={() => onPickTab(t.id)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                {t.kind === "browser" ? <TabSiteIcon url={t.url ?? ""} /> : <I className="size-4 shrink-0 text-muted-foreground" />}
                <span className="truncate">{tabTitle(t, task, tabs.filter((x) => x.kind === "chat").indexOf(t), chats)}</span>
              </button>
            );
          })}
        </div>
      )}
      <div>
        {tabs.length > 0 && <p className="mb-1 px-2 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">New</p>}
        <ItemList index={index} onHover={setIndex} onPick={onPickKind} without={open.filter((k) => !MULTI_KINDS.includes(k))} />
      </div>
    </div>
  );
}

/** The narrowest a tab shows its name at (icon, a few letters, close button). */
const NAMED_MIN = 80;
/** Room kept for the All tabs button (shown once tabs are just icons). */
const ALL_TABS_WIDTH = 50;

function Tab({
  tab,
  title,
  selected,
  inSplit,
  onSplit,
  taskId,
  iconOnly,
  onDoubleClick,
  onMoveToRow,
  onDragStart,
  onReorder,
  dragging,
  dragStyle,
}: {
  tab: SideTab;
  title: string;
  selected: boolean;
  /** Shown in the split pane (below or beside). */
  inSplit?: SplitDir;
  /** Right-click → Open in a split, below or beside (its own split's other way, when in it). */
  onSplit: (dir: SplitDir) => void;
  taskId: string;
  iconOnly: boolean;
  onDoubleClick: () => void;
  /** Terminals: move it under the chat (right-click). */
  onMoveToRow?: () => void;
  /** Terminals: can be dragged down under the chat. */
  onDragStart?: (e: React.PointerEvent) => void;
  /** Dragged along the bar: moves to where it's let go. */
  onReorder: (e: React.PointerEvent) => void;
  /** Being dragged to a new place. */
  dragging: boolean;
  /** Moved while a tab is dragged. */
  dragStyle?: React.CSSProperties;
}) {
  const item = itemOf(tab.kind);
  const chat = useSideChat(tab.id);
  const ran = useTerminalRan().get(tab.kind === "terminal" ? (tab.session ?? "") : "");
  const busy = tab.kind === "chat" && chat.busy;
  const where = tabWhere(tab);
  const tabEl = (
    <div
      // Tabs share the bar when the panel is narrow: each shrinks (its name cut short, down to its
      // icon) rather than pushing the last ones out of sight.
      data-side-tab={tab.id}
      className={cn(tabClass(selected, "duration-200 animate-in fade-in-0"), "min-w-9 shrink overflow-hidden", iconOnly && "justify-center px-2.5", dragging && "rounded-sm bg-sidebar text-foreground shadow-lg ring-1 ring-sky-500/50")}
      aria-label={title}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeSideTab(taskId, tab.id);
        }
      }}
      onClick={() => selectSideTab(taskId, tab.id)}
      onDoubleClick={onDoubleClick}
      onPointerDown={(e) => {
        onReorder(e);
        // A terminal can also be dragged down under the chat.
        if (onDragStart && e.button === 0 && !(e.target as Element).closest("button")) onDragStart(e);
      }}
      style={{ touchAction: "none", ...dragStyle }}
    >
      {tab.kind === "browser" ? <TabSiteIcon url={tab.url ?? ""} /> : <item.icon className={cn("size-3.5 shrink-0", busy && "text-sky-400")} />}
      {ran && <span title={ranTip(ran)} className="-ml-1 size-1.5 shrink-0 -translate-y-1 rounded-full bg-sky-400 duration-200 animate-in zoom-in-50" />}
      {!iconOnly && <span className={cn("truncate", busy && "shimmer-text")}>{tab.kind === "browser" ? withoutSiteName(title) : title}</span>}
      {inSplit && (inSplit === "right" ? <Columns2 className="size-3 shrink-0 text-sky-400/80" aria-label="In the split" /> : <Rows2 className="size-3 shrink-0 text-sky-400/80" aria-label="In the split" />)}
      <button
        title={tab.kind === "chat" ? "Close (ends this side chat: it isn't saved)" : tab.kind === "terminal" ? "Close (ends this terminal)" : "Close"}
        onClick={(e) => {
          e.stopPropagation();
          closeSideTab(taskId, tab.id);
        }}
        // Over the name's end on hover, not keeping room for itself (the name gets the tab's width).
        className={cn(
          "absolute top-1/2 right-1 hidden -translate-y-1/2 rounded p-0.5 group-hover:block hover:bg-muted",
          selected ? "bg-background" : "bg-sidebar",
          iconOnly && "group-hover:hidden",
        )}
      >
        <X className="size-3" />
      </button>
    </div>
  );
  // Its full name (and where it is) on hover, quickly: the system's own tooltip took over a second.
  // Then straight away along the bar. Not while dragging. Over a web page, the page steps aside
  // for it (BrowserView: data-covers-app on popups).
  const el = (
    <Tooltip delayDuration={200} open={dragging ? false : undefined}>
      <TooltipTrigger asChild>{tabEl}</TooltipTrigger>
      <TooltipContent data-covers-app side="bottom" align="start" sideOffset={4} className="max-w-80 flex-col items-start gap-0.5 text-left">
        <span className="break-words">{title}</span>
        {where && where !== title && <span className="break-all opacity-60">{where}</span>}
      </TooltipContent>
    </Tooltip>
  );
  // Right-click: Open in split (below or beside) for any tab; a file's tab also Show in Finder and Copy path; a
  // terminal's, Move under the chat.
  const path = tab.kind === "file" && tab.file ? parseFileLink(tab.file).path : null;
  const resolve = () => resolveLinkedPath(taskId, path ?? "");
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{el}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {path && (
          <>
            <ContextMenuItem onSelect={() => void resolve().then((full) => revealItemInDir(full)).catch(() => {})}>
              <FolderOpen /> Show in Finder
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => void resolve().catch(() => path).then((full) => navigator.clipboard.writeText(full))}>
              <Copy /> Copy path
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {onMoveToRow && (
          <>
            <ContextMenuItem onSelect={onMoveToRow}>
              <ArrowDownToLine /> Move under the chat
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {inSplit !== "down" && (
          <ContextMenuItem onSelect={() => onSplit("down")}>
            <Rows2 /> {inSplit ? "Put it below" : "Open in split below"}
          </ContextMenuItem>
        )}
        {inSplit !== "right" && (
          <ContextMenuItem onSelect={() => onSplit("right")}>
            <Columns2 /> {inSplit ? "Put it beside" : "Open in split beside"}
          </ContextMenuItem>
        )}
        {inSplit && (
          <ContextMenuItem onSelect={() => unsplitSide(taskId)}>
            <X /> Close the split
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={() => closeSideTab(taskId, tab.id)}>
          <X /> Close
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The + menu is open (then the panel's own list leaves the keys to it). */
let menuOpen = false;

function AddMenu({ taskId, onAdd }: { taskId: string; onAdd: (kind: SideKind) => void }) {
  const [open, setOpenState] = useState(false);
  const keys = useListKeys(
    (kind) => {
      setOpen(false);
      onAdd(kind);
    },
    undefined,
    () => setOpen(false),
  );
  const setOpen = (o: boolean) => {
    menuOpen = o;
    keys.setActive(o);
    setOpenState(o);
  };
  // ⌘T while the panel has focus: another of the tab showing (side chat, terminal, Obsidian,
  // browser), otherwise this menu. Keys work from that moment, before it has drawn.
  useEffect(() => {
    const show = (e: Event) => {
      const { taskId: forTask, kind } = (e as CustomEvent<{ taskId: string; kind?: SideKind }>).detail;
      if (forTask !== taskId) return;
      if (kind) onAdd(kind);
      else setOpen(true);
    };
    window.addEventListener("ao:side-add", show);
    return () => window.removeEventListener("ao:side-add", show);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={TOOLBAR_BUTTON} title="Add to the side panel (⌘T)">
          <Plus className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 p-1" onOpenAutoFocus={(e) => e.preventDefault()}>
        <ItemList index={keys.index} onHover={keys.setIndex} onPick={keys.pick} withHints />
      </PopoverContent>
    </Popover>
  );
}

/**
 * Keys for a list of the side panel's choices, listening from the moment it's
 * made active (not after it draws, so a key pressed right after ⌘T counts):
 * ↑ ↓ or Tab / ⇧Tab move the highlight (wrapping), Enter picks.
 */
function useListKeys(onPick: (kind: SideKind) => void, shouldListen?: () => boolean, onEscape?: () => void) {
  const [index, setIndexState] = useState(0);
  const indexRef = useRef(0);
  const active = useRef(false);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const listenRef = useRef(shouldListen);
  listenRef.current = shouldListen;
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const setIndex = (i: number) => {
    indexRef.current = i;
    setIndexState(i);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(active.current || listenRef.current?.()) || e.metaKey || e.ctrlKey || e.altKey) return;
      const items = visibleItems();
      const n = items.length;
      const by = e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey) ? 1 : e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 0;
      if (by) {
        indexRef.current = (indexRef.current + by + n) % n;
        setIndexState(indexRef.current);
      } else if (e.key === "Enter") pickRef.current(items[indexRef.current].kind);
      else if (e.key === "Escape" && escapeRef.current) escapeRef.current();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return {
    index,
    setIndex,
    pick: (kind: SideKind) => pickRef.current(kind),
    setActive: (on: boolean) => {
      active.current = on;
      if (on) setIndex(0);
    },
  };
}

function ItemList({
  index,
  onHover,
  onPick,
  withHints,
  without = [],
}: {
  index: number;
  onHover: (i: number) => void;
  onPick: (kind: SideKind) => void;
  withHints?: boolean;
  /** Kinds left out. */
  without?: SideKind[];
}) {
  return (
    <div role="listbox">
      {visibleItems().filter((item) => !without.includes(item.kind)).map((item, i) => (
        <button
          key={item.kind}
          role="option"
          aria-selected={i === index}
          data-side-item
          tabIndex={-1}
          onClick={() => onPick(item.kind)}
          onMouseEnter={() => onHover(i)}
          className={cn(
            "flex w-full gap-2.5 rounded-md px-2 text-left transition-colors outline-none",
            i === index && "bg-muted",
            withHints ? "items-start py-1.5" : "items-center py-2 text-sm",
          )}
        >
          <item.icon className={cn("size-4 shrink-0 text-muted-foreground", withHints && "mt-0.5")} />
          <span className="min-w-0 flex-1">
            <span className={cn("block", withHints && "text-sm")}>{item.label}</span>
            {withHints && <span className="block text-xs text-muted-foreground">{item.hint}</span>}
          </span>
          {item.keys && <kbd className={cn("shrink-0 text-xs text-muted-foreground", withHints && "mt-0.5")}>{item.keys}</kbd>}
        </button>
      ))}
    </div>
  );
}

/** Every tab by name, for when the bar has squeezed them down to icons. */
function AllTabs({ task, tabs, active, chats }: { task: Task; tabs: SideTab[]; active: string | null; chats: Chat[] }) {
  const [open, setOpen] = useState(false);
  // Drag a row up or down to move the tab.
  const list = useRef<HTMLDivElement>(null);
  const reorder = useReorder({ axis: "y", container: list, attr: "data-all-tab", onMove: (id, to) => moveSideTab(task.id, id, to) });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button data-all-tabs title={`All tabs (${tabs.length})`} className={cn(TOOLBAR_BUTTON, "w-auto gap-0.5 px-1 text-[11px] tabular-nums")}>
          <GalleryHorizontalEnd className="mr-0.5 size-3" />
          {tabs.length}
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-0 p-1" sideOffset={4}>
        <div className="max-h-80 overflow-y-auto">
          <div ref={list} className="relative">
          {reorder.slot && <ReorderSlot axis="y" slot={reorder.slot} />}
          {tabs.map((t) => {
            const item = itemOf(t.kind);
            return (
              <div
                key={t.id}
                data-all-tab={t.id}
                role="button"
                tabIndex={0}
                onPointerDown={(e) => reorder.start(e, t.id)}
                style={{ touchAction: "none", ...reorder.styleOf(t.id) }}
                onClick={() => {
                  selectSideTab(task.id, t.id);
                  setOpen(false);
                }}
                onKeyDown={(e) => e.key === "Enter" && (selectSideTab(task.id, t.id), setOpen(false))}
                className={cn(
                  "group/item flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
                  t.id === active && "bg-accent/60 font-medium",
                  reorder.draggingId === t.id && "bg-popover shadow-lg ring-1 ring-sky-500/50",
                  reorder.draggingId && "hover:bg-transparent",
                  reorder.draggingId === t.id && t.id === active && "hover:bg-popover",
                )}
              >
                {t.kind === "browser" ? <TabSiteIcon url={t.url ?? ""} className="text-muted-foreground" /> : <item.icon className="size-3.5 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 flex-1 truncate">{tabTitle(t, task, tabs.filter((x) => x.kind === "chat").indexOf(t), chats)}</span>
                <button
                  title="Close"
                  onClick={(e) => {
                    e.stopPropagation();
                    closeSideTab(task.id, t.id);
                  }}
                  className="rounded p-0.5 opacity-0 group-hover/item:opacity-100 hover:bg-muted"
                >
                  <X className="size-3" />
                </button>
              </div>
            );
          })}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The placeholder where a dragged tab will land. */
function ReorderSlot({ axis, slot }: { axis: "x" | "y"; slot: { start: number; size: number } }) {
  return (
    <span
      className={cn(
        "pointer-events-none absolute rounded-md border border-dashed border-sky-500/60 bg-sky-500/10 duration-150 animate-in fade-in-0 zoom-in-95",
        axis === "x" ? "inset-y-1" : "inset-x-0",
      )}
      style={{
        ...(axis === "x" ? { left: slot.start + 2, width: slot.size - 4 } : { top: slot.start, height: slot.size }),
        transition: "left 200ms cubic-bezier(0.2, 0, 0, 1), top 200ms cubic-bezier(0.2, 0, 0, 1)",
      }}
    />
  );
}
