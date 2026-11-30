import { useEffect, useRef, useState } from "react";
import { Bot, FileDiff, FolderTree, MessagesSquare, NotebookPen, PanelRightClose, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SideChat } from "@/components/side/SideChat";
import { ChangesView } from "@/components/side/ChangesView";
import { FilesView } from "@/components/side/FilesView";
import { NotesView } from "@/components/side/NotesView";
import { AgentsView } from "@/components/side/AgentsView";
import { closeSideTab, openSideTab, selectSideTab, setPanelOpen, usePanel, useSideChat, useSideZoom, type SideKind, type SideTab } from "@/lib/sidePanel";
import { TOOLBAR_BUTTON, tabClass } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { ApprovalRequest, Chat, Task } from "@/types";

export const SIDE_ITEMS: { kind: SideKind; label: string; icon: typeof Plus; keys?: string; hint: string }[] = [
  { kind: "chat", label: "Side chat", icon: MessagesSquare, keys: "⌘⇧;", hint: "Ask about the task without interrupting its chats" },
  { kind: "changes", label: "Changes", icon: FileDiff, keys: "⌘⇧G", hint: "What the agents changed in each repo" },
  { kind: "files", label: "Files", icon: FolderTree, keys: "⌘⇧F", hint: "The task's folder, read-only" },
  { kind: "notes", label: "Notes", icon: NotebookPen, keys: "⌘⇧N", hint: "Links, test logins, anything: you and the agents add to them" },
  { kind: "agents", label: "Agents", icon: Bot, keys: "⌘⇧A", hint: "Follow the subagents Claude starts: their steps and reports" },
];

/**
 * The side panel (⌘;): beside the whole workspace, terminals included. Side
 * chats, the task's changes, its files and its notes, as tabs; + adds one.
 */
export function SidePanel({
  task,
  chats,
  sideModel,
  focused,
  approvals = [],
}: {
  task: Task;
  chats: Chat[];
  /** Approvals waiting in the task's chats (subagents' ones show on their cards). */
  approvals?: ApprovalRequest[];
  sideModel: string | null;
  /** Keyboard focus is in the panel (tracked by the workspace, so only one place shows focus). */
  focused: boolean;
}) {
  const panel = usePanel(task.id);
  const add = (kind: SideKind) => openSideTab(task.id, kind, kind === "chat");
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
  const [barWidth, setBarWidth] = useState(0);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBarWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Room for the + and close buttons (~64px), then ~96px per named tab.
  const iconsOnly = barWidth > 0 && (barWidth - 64) / Math.max(panel.tabs.length, 1) < 96;
  useEffect(() => {
    if (panel.tabs.length === 0) requestAnimationFrame(() => root.current?.focus());
  }, [panel.tabs.length]);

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
      )}>
      {/* The tab bar, like a pane's. */}
      <div ref={bar} className="flex h-8 shrink-0 items-stretch border-b bg-sidebar">
        <div className="flex min-w-0 flex-initial items-stretch overflow-hidden">
          {panel.tabs.map((t) => (
            <Tab key={t.id} tab={t} selected={t.id === panel.active} taskId={task.id} index={panel.tabs.filter((x) => x.kind === "chat").indexOf(t)} iconOnly={iconsOnly} />
          ))}
        </div>
        <div className="flex flex-[1_0_auto] items-center gap-0.5 px-1">
          <AddMenu onAdd={add} />
          <div className="flex-1" />
          <button className={TOOLBAR_BUTTON} title="Close the side panel (⌘;)" onClick={() => setPanelOpen(task.id, false)}>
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
        {/* Every tab stays mounted (a side chat keeps streaming, Files keeps its place); only the chosen one shows. */}
        {panel.tabs.map((t) => (
          <div key={t.id} className={cn("absolute inset-0", t.id !== panel.active && "hidden")}>
            {t.kind === "chat" ? (
              <SideChat id={t.id} task={task} chats={chats} defaultModel={sideModel} active={t.id === panel.active} zoom={zoom} />
            ) : (
              // Changes, Files and Notes zoom as a whole.
              <div className="h-full" style={zoom !== 1 ? { zoom } : undefined}>
                {t.kind === "changes" ? (
                  <ChangesView taskId={task.id} active={t.id === panel.active} />
                ) : t.kind === "notes" ? (
                  <NotesView taskId={task.id} active={t.id === panel.active} />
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

function Tab({ tab, selected, taskId, index, iconOnly }: { tab: SideTab; selected: boolean; taskId: string; index: number; iconOnly: boolean }) {
  const item = SIDE_ITEMS.find((i) => i.kind === tab.kind)!;
  const chat = useSideChat(tab.id);
  const busy = tab.kind === "chat" && chat.busy;
  // Side chats are numbered from the second: "Side chat", "Side chat 2"…
  const title = tab.kind === "chat" && index > 0 ? `${item.label} ${index + 1}` : item.label;
  return (
    <div
      // Tabs share the bar when the panel is narrow: each shrinks (its name cut short, down to its
      // icon) rather than pushing the last ones out of sight.
      className={cn(tabClass(selected, "duration-200 animate-in fade-in-0"), "min-w-9 shrink overflow-hidden", iconOnly && "justify-center px-2.5")}
      title={title}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeSideTab(taskId, tab.id);
        }
      }}
      onClick={() => selectSideTab(taskId, tab.id)}
    >
      <item.icon className={cn("size-3.5 shrink-0", busy && "text-sky-400")} />
      {!iconOnly && <span className={cn("truncate", busy && "shimmer-text")}>{title}</span>}
      <button
        title={tab.kind === "chat" ? "Close (ends this side chat: it isn't saved)" : "Close"}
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
  // ⌘T while the panel has focus opens it. Keys work from that moment, before it has drawn.
  useEffect(() => {
    const show = () => setOpen(true);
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
      const n = SIDE_ITEMS.length;
      const by = e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey) ? 1 : e.key === "ArrowUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 0;
      if (by) {
        indexRef.current = (indexRef.current + by + n) % n;
        setIndexState(indexRef.current);
      } else if (e.key === "Enter") pickRef.current(SIDE_ITEMS[indexRef.current].kind);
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
      {SIDE_ITEMS.map((item, i) => (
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
