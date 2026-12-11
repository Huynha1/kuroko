import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, Bot, ChevronDown, Copy, FileCode, FolderOpen, FileText, History, FileDiff, FolderTree, GalleryHorizontalEnd, Globe, Maximize2, MessagesSquare, Minimize2, NotebookPen, PanelRightClose, Plus, SquareTerminal, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TabSiteIcon } from "@/components/SiteIcon";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { SideChat } from "@/components/side/SideChat";
import { ChangesView } from "@/components/side/ChangesView";
import { FilesView } from "@/components/side/FilesView";
import { NotesView } from "@/components/side/NotesView";
import { AgentsView } from "@/components/side/AgentsView";
import { TerminalView } from "@/components/TerminalView";
import { BrowserView, browserTitle } from "@/components/BrowserView";
import { MULTI_KINDS, closeSideTab, moveSideTab, openSideTab, selectSideTab, setPanelFull, setPanelOpen, updateSideTab, usePanel, useSideChat, useSideZoom, type SideKind, type SideTab } from "@/lib/sidePanel";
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
  { kind: "agents", label: "Agents", icon: Bot, keys: "⌘⇧A", hint: "Follow the subagents Claude starts: their steps and reports" },
  { kind: "previous", label: "Previous chats", icon: History, hint: "This task's earlier chats: read one, or switch back to it" },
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
/** What the + menu and the empty panel offer: Previous chats only once there are some. */
const visibleItems = () => SIDE_ITEMS.filter((i) => i.kind !== "previous" || hasPrevious);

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
  return item.label;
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
  allChats = [],
  renderPast,
  previousCount = 0,
  renderPrevious,
  onPageFocus,
  onError,
  chatNeedsYou,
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
}) {
  const panel = usePanel(task.id);
  // The side panel's terminal on screen: a command Claude runs there needs no dot.
  const shownSession = panel.open ? panel.tabs.find((t) => t.id === panel.active && t.kind === "terminal")?.session : undefined;
  useEffect(() => {
    setVisibleTerminals("side", new Set(shownSession ? [shownSession] : []));
    return () => setVisibleTerminals("side", new Set());
  }, [shownSession]);
  hasPrevious = previousCount > 0;
  // ⌘F in a side chat, Changes, Files, Notes, Agents or a previous chat: find in the tab
  // showing (terminals and browsers here have their own find).
  const [findOpen, closeFind, findNonce] = useFindRequest(`side:${task.id}`);
  const activeTab = useRef<HTMLDivElement>(null);
  const find = useDomFind(activeTab, findOpen);
  const activeId = panel.active;
  useEffect(() => closeFind(), [activeId, closeFind]);
  const add = (kind: SideKind) => {
    if (kind === "terminal") {
      void newTerminal()
        .then((session) => openSideTab(task.id, "terminal", { session }))
        .catch((err) => onError(errorText(err)));
    } else openSideTab(task.id, kind, { fresh: MULTI_KINDS.includes(kind) });
  };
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
  // A tab being dragged along the bar to a new place: where it would go, and where the line shows.
  const [reorder, setReorder] = useState<{ id: string; to: number; x: number } | null>(null);
  const startReorder = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    const startX = e.clientX;
    let moving = false;
    let to = -1;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.abs(ev.clientX - startX) < 5) return;
      moving = true;
      const box = bar.current?.getBoundingClientRect();
      const list = strip.current;
      // Dragged down off the bar (a terminal going under the chat): no new place in the bar.
      if (!box || !list || ev.clientY < box.top - 16 || ev.clientY > box.bottom + 16) {
        to = -1;
        setReorder(null);
        return;
      }
      const others = [...list.querySelectorAll<HTMLElement>("[data-side-tab]")].filter((el) => el.dataset.sideTab !== id);
      to = others.filter((el) => {
        const r = el.getBoundingClientRect();
        return ev.clientX > r.left + r.width / 2;
      }).length;
      const left = list.getBoundingClientRect().left;
      const x = others.length === 0 ? 0 : to < others.length ? others[to].getBoundingClientRect().left : others[others.length - 1].getBoundingClientRect().right;
      setReorder({ id, to, x: x - left });
    };
    const end = (ev: Event) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (moving && to >= 0 && ev.type === "pointerup") moveSideTab(task.id, id, to);
      setReorder(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  const [barWidth, setBarWidth] = useState(0);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Room for the toolbar buttons (~100px), then ~96px per named tab.
  const iconsOnly = barWidth > 0 && (barWidth - 100) / Math.max(panel.tabs.length, 1) < 96;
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

  return (
    <div ref={root} tabIndex={-1} data-side-panel className={cn(
        "group/tabset relative flex h-full min-w-0 flex-col bg-background outline-none",
        // The same outline flash as a pane in the workspace gaining focus (index.css).
        "pane-focus-flash after:pointer-events-none after:absolute after:inset-0 after:z-20 after:border after:border-sky-500/70 after:opacity-0",
        focused && "is-focused",
        // No flash over a web page: the native page covers all but the top of the outline (a
        // stray blue line over the tab bar and toolbar). The selected tab's blue line stays.
        panel.tabs.find((t) => t.id === panel.active)?.kind === "browser" && "no-focus-flash",
      )}>
      {/* The tab bar, like a pane's. */}
      {/* With no tabs (the list showing), the bar carries the selected line itself (index.css). */}
      <div
        ref={bar}
        className={cn("relative flex h-8 shrink-0 items-stretch border-b bg-sidebar", panel.tabs.length === 0 && "side-bar-empty")}
        // Double-click the bar's empty part (not a tab or a button): closes the panel.
        onDoubleClick={(e) => {
          if ((e.target as Element).closest("[data-side-tab], button, a, input")) return;
          setPanelOpen(task.id, false);
        }}
      >
        <div ref={strip} className="relative flex min-w-0 flex-initial items-stretch overflow-hidden">
          {/* Where a dragged tab would go. */}
          {reorder && <span className="pointer-events-none absolute inset-y-1 z-10 w-0.5 -translate-x-1/2 rounded-full bg-sky-500" style={{ left: Math.max(1, reorder.x) }} />}
          {panel.tabs.map((t) => (
            <Tab
              key={t.id}
              dragging={reorder?.id === t.id}
              onReorder={(e) => startReorder(e, t.id)}
              tab={t}
              title={tabTitle(t, task, panel.tabs.filter((x) => x.kind === "chat").indexOf(t), allChats)}
              selected={t.id === panel.active}
              taskId={task.id}
              iconOnly={iconsOnly}
              onDoubleClick={() => setPanelFull(task.id, !panel.full)}
              onMoveToRow={t.kind === "terminal" && t.session ? () => onMoveToRow(t.session!) : undefined}
              onDragStart={t.kind === "terminal" && t.session ? (e) => onDragTerminal(e, t.session!) : undefined}
            />
          ))}
        </div>
        <div className="flex flex-[1_0_auto] items-center gap-0.5 px-1">
          <AddMenu onAdd={add} />
          <div className="flex-1" />
          {/* Squeezed to icons: every tab by name, from a list (as in the workspace's panes). */}
          {iconsOnly && panel.tabs.length > 1 && <AllTabs task={task} tabs={panel.tabs} active={panel.active} chats={allChats} />}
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
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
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
          <div key={t.id} ref={t.id === panel.active ? activeTab : undefined} className={cn("absolute inset-0", t.id !== panel.active && "hidden")}>
            {t.kind === "chat" ? (
              <SideChat id={t.id} task={task} chats={chats} defaultModel={sideModel} active={t.id === panel.active && panel.open} zoom={zoom} />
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
                <DocView taskId={task.id} link={t.doc ?? ""} active={t.id === panel.active} onTitle={(title) => updateSideTab(task.id, t.id, { title })} />
              </div>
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
                  <ChangesView taskId={task.id} active={t.id === panel.active} />
                ) : t.kind === "notes" ? (
                  <NotesView taskId={task.id} active={t.id === panel.active} />
                ) : t.kind === "vault" ? (
                  <VaultView taskId={task.id} tabId={t.id} active={t.id === panel.active} onTitle={(title) => updateSideTab(task.id, t.id, { title })} />
                ) : t.kind === "agents" ? (
                  <AgentsView task={task} chats={chats} approvals={approvals} active={t.id === panel.active} />
                ) : (
                  <FilesView taskId={task.id} active={t.id === panel.active} />
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Tab({
  tab,
  title,
  selected,
  taskId,
  iconOnly,
  onDoubleClick,
  onMoveToRow,
  onDragStart,
  onReorder,
  dragging,
}: {
  tab: SideTab;
  title: string;
  selected: boolean;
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
}) {
  const item = itemOf(tab.kind);
  const chat = useSideChat(tab.id);
  const ran = useTerminalRan().get(tab.kind === "terminal" ? (tab.session ?? "") : "");
  const busy = tab.kind === "chat" && chat.busy;
  const el = (
    <div
      // Tabs share the bar when the panel is narrow: each shrinks (its name cut short, down to its
      // icon) rather than pushing the last ones out of sight.
      data-side-tab={tab.id}
      className={cn(tabClass(selected, "duration-200 animate-in fade-in-0"), "min-w-9 shrink overflow-hidden", iconOnly && "justify-center px-2.5", dragging && "opacity-50")}
      title={title}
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
      style={{ touchAction: "none" }}
    >
      {tab.kind === "browser" ? <TabSiteIcon url={tab.url ?? ""} /> : <item.icon className={cn("size-3.5 shrink-0", busy && "text-sky-400")} />}
      {ran && <span title={ranTip(ran)} className="-ml-1 size-1.5 shrink-0 -translate-y-1 rounded-full bg-sky-400 duration-200 animate-in zoom-in-50" />}
      {!iconOnly && <span className={cn("truncate", busy && "shimmer-text")}>{title}</span>}
      <button
        title={tab.kind === "chat" ? "Close (ends this side chat: it isn't saved)" : tab.kind === "terminal" ? "Close (ends this terminal)" : "Close"}
        onClick={(e) => {
          e.stopPropagation();
          closeSideTab(taskId, tab.id);
        }}
        className={cn("ml-1 rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted", iconOnly && "hidden")}
      >
        <X className="size-3" />
      </button>
    </div>
  );
  // A file's tab: Show in Finder and Copy path on right-click.
  if (tab.kind === "file" && tab.file) {
    const path = parseFileLink(tab.file).path;
    const resolve = () => resolveLinkedPath(taskId, path);
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>{el}</ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem onSelect={() => void resolve().then((full) => revealItemInDir(full)).catch(() => {})}>
            <FolderOpen /> Show in Finder
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void resolve().catch(() => path).then((full) => navigator.clipboard.writeText(full))}>
            <Copy /> Copy path
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => closeSideTab(taskId, tab.id)}>
            <X /> Close
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }
  if (!onMoveToRow) return el;
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{el}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={onMoveToRow}>
          <ArrowDownToLine /> Move under the chat
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => closeSideTab(taskId, tab.id)}>
          <X /> Close
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The + menu is open (then the panel's own list leaves the keys to it). */
let menuOpen = false;

function AddMenu({ onAdd }: { onAdd: (kind: SideKind) => void }) {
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
      const kind = (e as CustomEvent<{ kind?: SideKind } | null>).detail?.kind;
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
}: {
  index: number;
  onHover: (i: number) => void;
  onPick: (kind: SideKind) => void;
  withHints?: boolean;
}) {
  return (
    <div role="listbox">
      {visibleItems().map((item, i) => (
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
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button title={`All tabs (${tabs.length})`} className={cn(TOOLBAR_BUTTON, "w-auto gap-0.5 px-1 text-[11px] tabular-nums")}>
          <GalleryHorizontalEnd className="mr-0.5 size-3" />
          {tabs.length}
          <ChevronDown className="size-3" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 gap-0 p-1" sideOffset={4}>
        <div className="max-h-80 overflow-y-auto">
          {tabs.map((t) => {
            const item = itemOf(t.kind);
            return (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  selectSideTab(task.id, t.id);
                  setOpen(false);
                }}
                onKeyDown={(e) => e.key === "Enter" && (selectSideTab(task.id, t.id), setOpen(false))}
                className={cn(
                  "group/item flex h-7 cursor-default items-center gap-2 rounded-md px-2 text-xs outline-none transition-colors hover:bg-accent focus-visible:bg-accent",
                  t.id === active && "bg-accent/60 font-medium",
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
      </PopoverContent>
    </Popover>
  );
}
