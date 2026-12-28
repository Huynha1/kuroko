import { useRef, useState, type ReactNode } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ItemIcon } from "@/lib/appearance";
import { AppWindow, CircleAlert, CircleDot, MailOpen, CircleCheck, RotateCcw, Copy, ExternalLink, Filter, FolderOpen, Layers, Pencil, Palette, Plus, Settings2, Sparkles, SquareTerminal, Tag, Trash2, Undo2, X } from "lucide-react";
import { LABELS, LABEL_ORDER } from "@/lib/labels";
import { cn } from "@/lib/utils";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { completeTask } from "@/components/CompleteTaskDialog";
import { RemoveProjectDialog } from "@/components/RemoveProjectDialog";
import { daemon, errorText } from "@/lib/daemon";
import { markRead, markUnread, useUnread } from "@/lib/unread";
import { SplitIcon } from "@/components/SplitPanes";
import type { Pane } from "@/lib/splitView";
import type { Chat, Project, Repo, Task, TaskLabel } from "@/types";

const NO_PROJECT = "none";
const NO_LABEL = "none";

/** Right-click menu for a task in the sidebar. */
export function TaskMenu({
  task,
  projects,
  chats,
  onOpen,
  onOpenBeside,
  onCloseSplit,
  splitPane,
  ownWindow,
  onOpenWindow,
  onBringBack,
  onRename,
  onRemove,
  onError,
  children,
}: {
  /** Opens it beside the open task (left out where that makes no sense: it's the open one). */
  onOpenBeside?: () => void;
  onCloseSplit: () => void;
  /** Which half of the split view it's in. */
  splitPane: Pane | null;
  /** It's in its own window. */
  ownWindow: boolean;
  onOpenWindow: () => void;
  onBringBack: () => void;
  task: Task;
  projects: Project[];
  /** The task's chats: Mark as unread marks the latest. */
  chats: Chat[];
  onOpen: () => void;
  onRename: () => void;
  onRemove: () => void;
  onError: (message: string) => void;
  children: ReactNode;
}) {
  const fail = (err: unknown) => onError(errorText(err));
  // Opened to the side: the keyboard goes to that chat, not back to this row as the menu closes.
  const toSide = useRef(false);
  const unread = useUnread();
  const isUnread = chats.some((c) => unread.has(c.id));
  // The chat you'd land on: the one most recently active.
  const latest = chats.reduce<Chat | null>((a, c) => (!a || c.updatedAt > a.updatedAt ? c : a), null);
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent
        className="w-56"
        onCloseAutoFocus={(e) => {
          if (toSide.current) e.preventDefault();
          toSide.current = false;
        }}
      >
        <ContextMenuItem onSelect={onOpen}>
          <ExternalLink /> {ownWindow ? "Go to its window" : "Open"}
        </ContextMenuItem>
        {onOpenBeside && (
          <ContextMenuItem
            onSelect={() => {
              toSide.current = true;
              onOpenBeside();
            }}
          >
            <SplitIcon pane="side" /> Open to the side
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={ownWindow ? onBringBack : onOpenWindow}>
          {ownWindow ? <Undo2 /> : <AppWindow />} {ownWindow ? "Move back to this window" : "Open in new window"}
        </ContextMenuItem>
        {splitPane && (
          <ContextMenuItem onSelect={onCloseSplit}>
            <X /> {splitPane === "side" ? "Close side chat" : "Close split view"}
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={onRename}>
          <Pencil /> Rename
        </ContextMenuItem>
        {/* A small model names the task from its conversation (the same call as automatic chat titles). */}
        <ContextMenuItem onSelect={() => daemon.regenerateTaskTitle(task.id).catch(fail)}>
          <Sparkles /> Regenerate title
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => daemon.setTaskUrgent(task.id, !task.urgent).catch(fail)}>
          <CircleAlert className={task.urgent ? undefined : "text-red-500"} />
          {task.urgent ? "Unmark urgent" : "Mark as urgent"}
        </ContextMenuItem>
        {isUnread ? (
          <ContextMenuItem onSelect={() => markRead(chats.map((c) => c.id))}>
            <MailOpen /> Mark as read
          </ContextMenuItem>
        ) : (
          latest && (
            <ContextMenuItem onSelect={() => markUnread(latest.id)}>
              <CircleDot className="text-sky-400" /> Mark as unread
            </ContextMenuItem>
          )
        )}
        <ContextMenuSub>
          {/* The current label beside it, so it's plain what the task has (and that this changes it). */}
          <ContextMenuSubTrigger className="[&>svg:last-child]:ml-1">
            <Tag /> Label
            <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
              {task.label ? (
                <>
                  <span className={cn("size-2 rounded-full", LABELS[task.label].dot)} />
                  {LABELS[task.label].text}
                </>
              ) : (
                "None"
              )}
            </span>
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-44">
            <ContextMenuRadioGroup
              value={task.label ?? NO_LABEL}
              onValueChange={(v) => daemon.setTaskLabel(task.id, v === NO_LABEL ? null : (v as TaskLabel)).catch(fail)}
            >
              <ContextMenuRadioItem value={NO_LABEL}>No label</ContextMenuRadioItem>
              {LABEL_ORDER.map((l) => (
                <ContextMenuRadioItem key={l} value={l}>
                  <span className={cn("size-2 rounded-full", LABELS[l].dot)} />
                  {LABELS[l].text}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Layers /> Move to project
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="w-48">
            <ContextMenuRadioGroup
              value={task.projectId ?? NO_PROJECT}
              onValueChange={(v) => daemon.setTaskProject(task.id, v === NO_PROJECT ? null : v).catch(fail)}
            >
              <ContextMenuRadioItem value={NO_PROJECT}>
                <Layers className="text-muted-foreground" /> No project
              </ContextMenuRadioItem>
              {projects.map((p) => (
                <ContextMenuRadioItem key={p.id} value={p.id}>
                  <ItemIcon icon={p.icon} color={p.color} /> {p.title}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => revealItemInDir(task.folderPath).catch(fail)}>
          <FolderOpen /> Show in Finder
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(task.folderPath)}>
          <Copy /> Copy folder path
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void daemon.openTerminalApp(task.id, task.tmuxSession).catch(fail)}>
          <SquareTerminal /> Open terminal in Terminal app
        </ContextMenuItem>
        <ContextMenuSeparator />
        {/* Finishing with a task, together at the end: complete it (or reopen), or delete it. */}
        <ContextMenuItem onSelect={() => (task.completedAt ? daemon.setTaskCompleted(task.id, false).catch(fail) : completeTask(task, fail))}>
          {task.completedAt ? <RotateCcw /> : <CircleCheck className="text-emerald-500" />}
          {task.completedAt ? "Reopen" : "Move to completed"}
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={onRemove}>
          <Trash2 /> Delete task…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Right-click menu for a repo in the sidebar. */
export function RepoMenu({
  repo,
  taskCount,
  onOpen,
  onNewTask,
  onRemoved,
  onError,
  children,
}: {
  repo: Repo;
  taskCount: number;
  onOpen: () => void;
  onNewTask: () => void;
  onRemoved: () => void;
  onError: (message: string) => void;
  children: ReactNode;
}) {
  const fail = (err: unknown) => onError(errorText(err));
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuItem onSelect={onOpen}>
          <ExternalLink /> Open
        </ContextMenuItem>
        <ContextMenuItem onSelect={onNewTask}>
          <Plus /> New task with this repo
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => revealItemInDir(repo.repoPath).catch(fail)}>
          <FolderOpen /> Show in Finder
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(repo.repoPath)}>
          <Copy /> Copy path
        </ContextMenuItem>
        <ContextMenuSeparator />
        {/* Only unregisters it; the repo on disk is untouched, so no confirmation needed. */}
        <ContextMenuItem
          variant="destructive"
          disabled={taskCount > 0}
          onSelect={() => daemon.removeRepo(repo.id).then(onRemoved, fail)}
        >
          <Trash2 /> {taskCount > 0 ? "Remove from app (has tasks)" : "Remove from app"}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}


/** Right-click menu for a project group header in the sidebar. */
export function ProjectMenu({
  project,
  tasks,
  onOpen,
  onFilter,
  onAppearance,
  onNewTask,
  onRemoved,
  onError,
  children,
}: {
  project: Project;
  /** The project's tasks. */
  tasks: Task[];
  onOpen: () => void;
  onFilter: () => void;
  onAppearance: () => void;
  onNewTask: () => void;
  onRemoved: () => void;
  onError: (message: string) => void;
  children: ReactNode;
}) {
  const fail = (err: unknown) => onError(errorText(err));
  const [confirmRemove, setConfirmRemove] = useState(false);
  return (
    <>
    <RemoveProjectDialog project={confirmRemove ? project : null} tasks={tasks} onOpenChange={setConfirmRemove} onRemoved={onRemoved} />
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-56">
        <ContextMenuItem onSelect={onOpen}>
          <Settings2 /> Instructions and settings
        </ContextMenuItem>
        <ContextMenuItem onSelect={onNewTask}>
          <Plus /> New task in this project
        </ContextMenuItem>
        <ContextMenuItem onSelect={onFilter}>
          <Filter /> Show only this project
        </ContextMenuItem>
        <ContextMenuItem onSelect={onAppearance}>
          <Palette /> Icon and colour…
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => revealItemInDir(project.folderPath).catch(fail)}>
          <FolderOpen /> Show in Finder
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(project.folderPath)}>
          <Copy /> Copy folder path
        </ContextMenuItem>
        <ContextMenuSeparator />
        {/* The folder with CLAUDE.md and docs stays on disk; the dialog asks what happens to its tasks. */}
        <ContextMenuItem
          variant="destructive"
          // Asks first (the dialog opens once the menu has closed).
          onSelect={() => setConfirmRemove(true)}
        >
          <Trash2 /> Remove project…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
    </>
  );
}
