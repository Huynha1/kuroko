import { useEffect, useRef, useState } from "react";
import { FileDiff, FolderTree, MessagesSquare, PanelRightClose, Plus, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SideChat } from "@/components/side/SideChat";
import { ChangesView } from "@/components/side/ChangesView";
import { FilesView } from "@/components/side/FilesView";
import { closeSideTab, openSideTab, selectSideTab, setPanelOpen, usePanel, useSideChat, useSideZoom, type SideKind, type SideTab } from "@/lib/sidePanel";
import { TOOLBAR_BUTTON, tabClass } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { Chat, Task } from "@/types";

export const SIDE_ITEMS: { kind: SideKind; label: string; icon: typeof Plus; keys?: string; hint: string }[] = [
  { kind: "chat", label: "Side chat", icon: MessagesSquare, keys: "⌘⇧;", hint: "Ask about the task without interrupting its chats" },
  { kind: "changes", label: "Changes", icon: FileDiff, keys: "⌘⇧G", hint: "What the agents changed in each repo" },
  { kind: "files", label: "Files", icon: FolderTree, keys: "⌘⇧F", hint: "The task's folder, read-only" },
];

/**
 * The side panel (⌘;): beside the whole workspace, terminals included. Side
 * chats, the task's changes and its files, as tabs; + adds one.
 */
export function SidePanel({
  task,
  chats,
  sideModel,
  focused,
}: {
  task: Task;
  chats: Chat[];
  sideModel: string | null;
  /** Keyboard focus is in the panel (tracked by the workspace, so only one place shows focus). */
  focused: boolean;
}) {
  const panel = usePanel(task.id);
  const add = (kind: SideKind) => openSideTab(task.id, kind, kind === "chat");
  const zoom = useSideZoom();
  // The % shows for a moment when it changes (like a pane's zoom).
  const [zoomShown, setZoomShown] = useState<{ zoom: number; n: number } | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setZoomShown((z) => ({ zoom, n: (z?.n ?? 0) + 1 }));
    const t = setTimeout(() => setZoomShown(null), 900);
    return () => clearTimeout(t);
  }, [zoom]);

  return (
    <div data-side-panel className={cn("group/tabset flex h-full min-w-0 flex-col bg-background", focused && "is-focused")}>
      {/* The tab bar, like a pane's. */}
      <div className="flex h-8 shrink-0 items-stretch border-b bg-sidebar">
        <div className="flex min-w-0 flex-initial items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {panel.tabs.map((t) => (
            <Tab key={t.id} tab={t} selected={t.id === panel.active} taskId={task.id} index={panel.tabs.filter((x) => x.kind === "chat").indexOf(t)} />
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
              {SIDE_ITEMS.map((item) => (
                <button
                  key={item.kind}
                  onClick={() => add(item.kind)}
                  className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors hover:bg-muted"
                >
                  <item.icon className="size-4 text-muted-foreground" />
                  <span className="flex-1">{item.label}</span>
                  {item.keys && <kbd className="text-xs text-muted-foreground">{item.keys}</kbd>}
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Every tab stays mounted (a side chat keeps streaming, Files keeps its place); only the chosen one shows. */}
        {panel.tabs.map((t) => (
          <div key={t.id} className={cn("absolute inset-0", t.id !== panel.active && "hidden")}>
            {t.kind === "chat" ? (
              <SideChat id={t.id} task={task} chats={chats} defaultModel={sideModel} active={t.id === panel.active} zoom={zoom} />
            ) : (
              // Changes and Files have no text box, so the whole view zooms.
              <div className="h-full" style={zoom !== 1 ? { zoom } : undefined}>
                {t.kind === "changes" ? <ChangesView taskId={task.id} active={t.id === panel.active} /> : <FilesView taskId={task.id} active={t.id === panel.active} />}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function Tab({ tab, selected, taskId, index }: { tab: SideTab; selected: boolean; taskId: string; index: number }) {
  const item = SIDE_ITEMS.find((i) => i.kind === tab.kind)!;
  const chat = useSideChat(tab.id);
  const busy = tab.kind === "chat" && chat.busy;
  // Side chats are numbered from the second: "Side chat", "Side chat 2"…
  const title = tab.kind === "chat" && index > 0 ? `${item.label} ${index + 1}` : item.label;
  return (
    <div
      className={tabClass(selected, "duration-200 animate-in fade-in-0")}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          closeSideTab(taskId, tab.id);
        }
      }}
      onClick={() => selectSideTab(taskId, tab.id)}
    >
      <item.icon className={cn("size-3.5 shrink-0", busy && "text-sky-400")} />
      <span className={cn("truncate", busy && "shimmer-text")}>{title}</span>
      <button
        title={tab.kind === "chat" ? "Close (ends this side chat: it isn't saved)" : "Close"}
        onClick={(e) => {
          e.stopPropagation();
          closeSideTab(taskId, tab.id);
        }}
        className="ml-1 rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}

function AddMenu({ onAdd }: { onAdd: (kind: SideKind) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={TOOLBAR_BUTTON} title="Add to the side panel">
          <Plus className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 gap-0 p-1">
        {SIDE_ITEMS.map((item) => (
          <button
            key={item.kind}
            onClick={() => {
              setOpen(false);
              onAdd(item.kind);
            }}
            className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted"
          >
            <item.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm">{item.label}</span>
              <span className="block text-xs text-muted-foreground">{item.hint}</span>
            </span>
            {item.keys && <kbd className="mt-0.5 shrink-0 text-xs text-muted-foreground">{item.keys}</kbd>}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
