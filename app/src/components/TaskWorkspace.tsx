import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Separator,
  TabCloseButton,
  TabsetMaximizeButton,
  Workspace,
  useWorkspaceRef,
  type TabNode,
  type TabsetNode,
  type WorkspaceModel,
  type WorkspaceModelInput,
  type WorkspaceNode,
} from "react-resizable-panels";
import { Columns2, Maximize2, MessageSquare, MessageSquarePlus, Minimize2, PanelBottomClose, PanelBottomOpen, Plus, Rows2, SquareTerminal, X } from "lucide-react";
import { TaskChat, TaskHeader } from "@/components/TaskParts";
import { TerminalView } from "@/components/TerminalView";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Project, Repo, Task } from "@/types";

/** A chat tab; the first one ("main") can't be closed. Each becomes its own agent session in Phase 4. */
type TabData = { kind: "chat"; chatId?: string } | { kind: "terminal"; session: string };
type Model = WorkspaceModel<TabData>;

const CHAT_TAB: TabNode<TabData> = { id: "chat", title: "Chat", data: { kind: "chat" }, disableClose: true };

const storageKey = (taskId: string) => `workspace:v1:${taskId}`;

/** A new chat tab titled "Chat 2", "Chat 3"… (one past the highest number in use). */
function newChatTab(model: Model): TabNode<TabData> {
  const nums = allTabs(model.root)
    .filter((t) => t.data.kind === "chat")
    .map((t) => Number(/^Chat (\d+)$/.exec(t.title ?? "")?.[1] ?? 1));
  const n = Math.max(1, ...nums) + 1;
  const chatId = crypto.randomUUID().slice(0, 8);
  return { id: `chat:${chatId}`, title: `Chat ${n}`, data: { kind: "chat", chatId } };
}

function terminalTab(task: Task, session: string): TabNode<TabData> {
  const n = session === task.tmuxSession ? "" : ` ${session.slice(task.tmuxSession.length + 2)}`;
  return { id: `term:${session}`, title: `Terminal${n}`, data: { kind: "terminal", session } };
}

/**
 * Chat on top, the task's first terminal underneath: the layout before you change it.
 * A new chat (no repos yet) starts with the terminal hidden; ⌘J or its strip shows it.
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
          collapsed: task.repos.length === 0,
        },
      ],
    },
  };
}

function loadModel(task: Task): WorkspaceModelInput<TabData> {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(task.id)) ?? "null") as Model | null;
    if (saved?.version === 1 && allTabs(saved.root).some((t) => t.data.kind === "chat")) return saved;
  } catch {
    // unreadable or unavailable storage: fall back to the default layout
  }
  return defaultModel(task);
}

function allTabs(node: WorkspaceNode<TabData>): TabNode<TabData>[] {
  return node.type === "tabset" ? node.tabs : node.children.flatMap(allTabs);
}

function allTabsets(node: WorkspaceNode<TabData>): TabsetNode<TabData>[] {
  return node.type === "tabset" ? [node] : node.children.flatMap(allTabsets);
}

/** Tabsets holding only terminals (the chat's tabset is never hidden). */
function terminalTabsets(node: WorkspaceNode<TabData>): TabsetNode<TabData>[] {
  return allTabsets(node).filter((t) => t.tabs.length > 0 && t.tabs.every((tab) => tab.data.kind === "terminal"));
}

function areTerminalsHidden(model: Model): boolean {
  const sets = terminalTabsets(model.root);
  return sets.length > 0 && sets.every((t) => t.collapsed);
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
  onOpenProject: (id: string) => void;
  onEditAppearance: (kind: "task" | "project", id: string) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}

/**
 * The task's tabs and splits: chat, terminals (and later browser, diff and file
 * tabs). Each task remembers its own layout.
 */
export function TaskWorkspace({ task, projects, repos, onOpenProject, onEditAppearance, onRemove, onError }: Props) {
  const workspaceRef = useWorkspaceRef<TabData>();
  const initialModel = useMemo(() => loadModel(task), [task.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const knownSessions = useRef<Set<string> | null>(null);
  const [terminalsHidden, setTerminalsHidden] = useState(() => areTerminalsHidden(initialModel as Model));
  const containerRef = useRef<HTMLDivElement>(null);
  // The focused tabset, tracked here rather than by the library: its own tracking
  // uses React events, which never see clicks inside tab content (the content is
  // rendered outside the tabset in React's tree), so only tab clicks counted.
  const [focusedId, setFocusedId] = useState<string | undefined>(undefined);
  const focusedRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onFocus = (e: Event) => {
      const id = (e.target as Element | null)?.closest?.("[data-tabset-id]")?.getAttribute("data-tabset-id");
      if (id && id !== focusedRef.current) {
        focusedRef.current = id;
        setFocusedId(id);
      }
    };
    el.addEventListener("pointerdown", onFocus, true);
    el.addEventListener("focusin", onFocus, true);
    return () => {
      el.removeEventListener("pointerdown", onFocus, true);
      el.removeEventListener("focusin", onFocus, true);
    };
  }, [task.id]);

  // Dragging a tab (or a tabset by its header) mustn't select text in the panes
  // it passes over: turn selection off for the whole page until the pointer is released.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const stop = () => document.documentElement.classList.remove("no-select");
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target as Element | null)?.closest?.("[data-tabset-header]")) return;
      document.documentElement.classList.add("no-select");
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

  /** Our focused tabset if it still exists, else the library's idea of it. */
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
    requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector(`[data-tabset-id="${CSS.escape(tabsetId)}"]`);
      const targets = el?.querySelectorAll<HTMLElement>("[data-tab-content] .xterm-helper-textarea, [data-tab-content] textarea");
      const visible = [...(targets ?? [])].find((t) => t.closest("[data-tab-content]")?.getClientRects().length);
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

  /** Opens a terminal: the task's first one if its tab was closed, otherwise a new one. */
  const addTerminal = useCallback(
    async (place?: { tabsetId: string; region?: "right" | "bottom" }) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      try {
        const open = terminalSessions(ws.getModel());
        const session = open.has(task.tmuxSession) ? await daemon.createTerminal(task.id) : task.tmuxSession;
        const tab = terminalTab(task, session);
        const tabsetId = place?.tabsetId ?? activeTabsetId();
        if (place?.region && tabsetId) ws.addTab(tab, { target: { region: place.region, tabsetId }, select: true });
        else ws.addTab(tab, { tabsetId, select: true });
        focusNewTab(tab.id);
      } catch (err) {
        onError(errorText(err));
      }
    },
    [task, workspaceRef, onError, activeTabsetId, focusNewTab],
  );

  /** Opens another chat in this task, as a tab next to the focused one. */
  const addChat = useCallback(
    (tabsetId?: string, region?: "right" | "bottom") => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const target = tabsetId ?? activeTabsetId();
      const tab = newChatTab(ws.getModel());
      if (region && target) ws.addTab(tab, { target: { region, tabsetId: target }, select: true });
      else ws.addTab(tab, { tabsetId: target, select: true });
      focusNewTab(tab.id);
    },
    [workspaceRef, activeTabsetId, focusNewTab],
  );

  // Closing an extra terminal's tab closes that terminal for good; the first
  // terminal only detaches, so its shell and history are still there next time.
  const onModelChanged = useCallback(
    (model: Model) => {
      try {
        localStorage.setItem(storageKey(task.id), JSON.stringify(model));
      } catch {
        // storage unavailable: the layout just won't be remembered
      }
      const now = terminalSessions(model);
      for (const s of knownSessions.current ?? []) {
        if (!now.has(s)) void daemon.closeTerminal(task.id, s).catch(() => {});
      }
      knownSessions.current = now;
      setTerminalsHidden(areTerminalsHidden(model));
    },
    [task.id],
  );

  useEffect(() => {
    knownSessions.current = null;
    const ws = workspaceRef.current;
    if (ws) knownSessions.current = terminalSessions(ws.getModel());
  }, [task.id, workspaceRef]);

  /** Collapses every tabset without the chat to a thin strip, or expands them again. */
  const toggleTerminals = useCallback(() => {
    const ws = workspaceRef.current;
    if (!ws) return;
    const hide = !areTerminalsHidden(ws.getModel());
    for (const tabset of terminalTabsets(ws.getModel().root)) {
      if (hide) {
        ws.updateTabset(tabset.id, { collapsible: true });
        ws.collapseTabset(tabset.id);
      } else {
        ws.expandTabset(tabset.id);
      }
    }
  }, [workspaceRef]);

  // Keyboard shortcuts for tabs and panes. Capture phase, so they work while a
  // terminal has focus. Skipped while a dialog is open.
  //   ⌘T new tab (terminal or chat, like the focused one)   ⌘W close tab
  //   ⌘1…⌘8 go to tab, ⌘9 last tab   ⌘⇧[ ⌘⇧] previous / next tab
  //   ⌘⌥←↑→↓ focus the pane in that direction
  //   ⌘D split right, ⌘⇧D split down   ⌘⇧↩ maximize / restore pane   ⌘J hide / show terminals
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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

      if (code === "KeyT" && !shift && !alt) {
        handled();
        if (focusedTabKind() === "terminal") void addTerminal();
        else addChat();
      } else if (code === "KeyW" && !shift && !alt) {
        handled(); // always swallow ⌘W so it never closes the window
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
        if (focusedTabKind() === "terminal") void addTerminal({ tabsetId, region });
        else addChat(tabsetId, region);
      } else if (code === "Enter" && shift && !alt && tabsetId) {
        handled();
        if (model.maximizedTabsetId) ws.restoreTabset();
        else ws.maximizeTabset(tabsetId);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [addTerminal, addChat, toggleTerminals, activeTabsetId, focusTabset, workspaceRef]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Which kind of tab has focus: the element with focus first, else the active tabset's selected tab. */
  const focusedTabKind = (): TabData["kind"] => {
    if (document.activeElement?.closest(".xterm")) return "terminal";
    const ws = workspaceRef.current;
    const id = activeTabsetId();
    if (!ws || !id) return "chat";
    const tabset = allTabsets(ws.getModel().root).find((t) => t.id === id);
    const tab = tabset?.tabs.find((t) => t.id === tabset.selectedId) ?? tabset?.tabs[0];
    return tab?.data.kind ?? "chat";
  };

  return (
    <div className="flex h-full flex-col">
      <TaskHeader
        task={task}
        projects={projects}
        onOpenProject={onOpenProject}
        onEditAppearance={onEditAppearance}
        onRemove={onRemove}
        onError={onError}
      />
      <div ref={containerRef} className="min-h-0 flex-1">
        <Workspace<TabData>
          key={task.id}
          workspaceRef={workspaceRef}
          defaultModel={initialModel}
          onModelChanged={onModelChanged}
          hiddenTabBehavior="keep-mounted"
          className="h-full w-full"
          classNames={{ ...CLASS_NAMES, tabset: (t: TabsetNode<TabData>) => cn(CLASS_NAMES.tabset, t.id === focusedId && "is-focused") }}
          renderSeparator={() => (
            <Separator className="bg-border transition-colors hover:bg-primary/60 aria-[orientation=horizontal]:h-px aria-[orientation=vertical]:w-px" />
          )}
          renderTab={(tab, props) => {
            const selected = props["data-tab-selected"] === true || props["data-tab-selected"] === "true";
            return (
              <div
                {...props}
                className={cn(
                  props.className,
                  "group relative flex h-full cursor-default items-center gap-1.5 border-r px-3 text-xs transition-colors duration-200 select-none",
                  selected
                    ? "bg-background text-muted-foreground group-[.is-focused]/tabset:text-foreground " +
                        // Accent bar that grows from the centre when the pane gains focus.
                        "before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:origin-center before:scale-x-0 before:bg-sky-500 " +
                        "before:transition-transform before:duration-200 before:ease-out group-[.is-focused]/tabset:before:scale-x-100"
                    : "text-muted-foreground/70 hover:text-foreground",
                )}
              >
                {tab.data.kind === "chat" ? (
                  <MessageSquare className="size-3.5 shrink-0" />
                ) : (
                  <SquareTerminal className="size-3.5 shrink-0" />
                )}
                <span className="truncate">{tab.title}</span>
                <TabCloseButton className="ml-1 rounded p-0.5 opacity-0 group-hover:opacity-100 hover:bg-muted">
                  <X className="size-3" />
                </TabCloseButton>
              </div>
            );
          }}
          renderTabsetToolbar={(tabset: TabsetNode<TabData>) => {
            // Each pane only offers what fits it: chat panes add chats, terminal
            // panes add terminals and can be hidden. Splits work from either.
            const terminalsOnly = tabset.tabs.length > 0 && tabset.tabs.every((t) => t.data.kind === "terminal");
            return (
            <div className="flex items-center gap-0.5 px-1">
              {terminalsOnly ? (
                <ToolbarButton title="New terminal here (⌘T)" onClick={() => void addTerminal({ tabsetId: tabset.id })}>
                  <Plus className="size-3.5" />
                </ToolbarButton>
              ) : (
                <ToolbarButton title="New chat here (⌘T)" onClick={() => addChat(tabset.id)}>
                  <MessageSquarePlus className="size-3.5" />
                </ToolbarButton>
              )}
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
              {terminalsOnly && (
                <ToolbarButton
                  title={`${terminalsHidden ? "Show" : "Hide"} terminals (⌘J)`}
                  onClick={toggleTerminals}
                >
                  {terminalsHidden ? <PanelBottomOpen className="size-3.5" /> : <PanelBottomClose className="size-3.5" />}
                </ToolbarButton>
              )}
              <TabsetMaximizeButton
                className={TOOLBAR_BUTTON}
                title={({ isMaximized }) => (isMaximized ? "Restore (⌘⇧↩)" : "Maximize (⌘⇧↩)")}
              >
                {({ isMaximized }) =>
                  isMaximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />
                }
              </TabsetMaximizeButton>
            </div>
            );
          }}
          renderTabContent={(tab) =>
            tab.data.kind === "chat" ? (
              <TaskChat task={task} repos={repos} onError={onError} />
            ) : (
              <TerminalView taskId={task.id} session={tab.data.session} />
            )
          }
        />
      </div>
    </div>
  );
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
  tabset:
    "group/tabset relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-background " +
    "after:pointer-events-none after:absolute after:inset-0 after:z-20 after:border after:border-sky-500/70 after:opacity-0 " +
    "after:transition-opacity after:duration-200 after:ease-out [&.is-focused]:after:opacity-100",
  header: "flex h-8 shrink-0 items-stretch border-b bg-sidebar",
  toolbar: "flex shrink-0 items-center",
  tabList: "flex min-w-0 flex-1 items-stretch overflow-x-auto",
  tabPanels: "relative min-h-0 flex-1 overflow-hidden",
  tabContent: "absolute inset-0 overflow-hidden",
  dropIndicator: "rounded-md border border-primary/60 bg-primary/15 transition-[inset] duration-150",
  dragPreview: "rounded-md border bg-popover px-2 py-1 text-xs shadow-md",
};

// A fixed square with the icon centred (an inline icon sits on the text baseline and looks low).
const TOOLBAR_BUTTON =
  "flex size-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

function ToolbarButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={title} onClick={onClick} className={TOOLBAR_BUTTON}>
      {children}
    </button>
  );
}
