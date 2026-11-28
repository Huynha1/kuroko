import { useEffect, useState } from "react";
import {
  Check,
  CircleAlert,
  Clock,
  Loader2,
  CircleCheck,
  Copy,
  FolderGit2,
  GitBranch,
  Layers,
  MessageSquare,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
  PanelRight,
  Rocket,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WAIT, WaitIcon, type WaitKind } from "@/lib/waiting";
import { attachCommand, daemon, deletesIn, errorText } from "@/lib/daemon";
import { EditorButton } from "@/components/EditorButton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PrBadge, hasWork } from "@/components/ShipDialog";
import { ItemIcon } from "@/lib/appearance";
import { LABELS, LABEL_ORDER, LabelPill } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { Project, Repo, Task, TaskLabel, ShipStatus } from "@/types";

const NO_PROJECT = "none";
const OPEN_PROJECT = "__open__";
const NO_LABEL = "none";

/** Task title bar above the workspace. */
export function TaskHeader({
  task,
  projects,
  onOpenProject,
  onEditAppearance,
  onRemove,
  onError,
  wait,
  sidePanelOpen,
  onToggleSidePanel,
  ship,
  onShip,
  onOpenLink,
  repos,
}: {
  /** The repos' state for Ship (their PRs show here); null until read. */
  ship?: ShipStatus | null;
  onShip?: () => void;
  /** Every repo the app knows (for the Repos button's Add repo). */
  repos?: Repo[];
  onOpenLink?: (url: string) => void;
  /** What the task's agents are waiting on you for, if anything. */
  wait?: WaitKind | null;
  sidePanelOpen?: boolean;
  onToggleSidePanel?: () => void;
  task: Task;
  projects: Project[];
  onOpenProject: (id: string) => void;
  onEditAppearance: (kind: "task" | "project", id: string) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}) {
  const [title, setTitle] = useState(task.title);
  useEffect(() => setTitle(task.title), [task.id, task.title]);

  const saveTitle = () => {
    const t = title.trim();
    if (!t || t === task.title) return setTitle(task.title);
    daemon.renameTask(task.id, t).catch((err) => {
      setTitle(task.title);
      onError(errorText(err));
    });
  };

  const project = projects.find((p) => p.id === task.projectId) ?? null;
  const moveToProject = (value: string) => {
    if (value === OPEN_PROJECT) return task.projectId && onOpenProject(task.projectId);
    daemon.setTaskProject(task.id, value === NO_PROJECT ? null : value).catch((err) => onError(errorText(err)));
  };

  // Red "!" before the title when urgent; otherwise a faint toggle on the right, shown on hover.
  const urgentButton = (
    <button
      onClick={() => daemon.setTaskUrgent(task.id, !task.urgent).catch((err) => onError(errorText(err)))}
      title={task.urgent ? "Urgent (click to unmark)" : "Mark as urgent"}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md transition-[opacity,color] hover:bg-muted",
        task.urgent
          ? "text-red-500"
          : "text-muted-foreground/60 opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 hover:text-red-400",
      )}
    >
      <CircleAlert className="size-3.5" />
    </button>
  );

  // Breadcrumb: Project / ● Title ............ branch  🗑
  return (
    <header className="group/header flex h-11 shrink-0 items-center gap-1 border-b px-3">
      {/* The project's icon edits its icon and colour, like the task's; its name moves the task. */}
      {project && (
        <button
          onClick={() => onEditAppearance("project", project.id)}
          title="Project icon and colour"
          className="-mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
        >
          <ItemIcon icon={project.icon} color={project.color} />
        </button>
      )}
      <Select value={task.projectId ?? NO_PROJECT} onValueChange={moveToProject}>
        <SelectTrigger
          size="sm"
          title="Move to another project"
          className="h-7 max-w-48 min-w-0 shrink gap-1.5 border-transparent px-2 text-xs text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground dark:bg-transparent dark:hover:bg-muted"
        >
          {/* With a project, its icon is the button before this; without, "No project" shows with its icon. */}
          {project ? <SelectValue>{project.title}</SelectValue> : <SelectValue />}
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem value={NO_PROJECT}>
            <Layers className="size-3.5 shrink-0 text-muted-foreground" /> No project
          </SelectItem>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              <ItemIcon icon={p.icon} color={p.color} /> {p.title}
            </SelectItem>
          ))}
          {task.projectId && (
            <>
              <SelectSeparator />
              <SelectItem value={OPEN_PROJECT}>Open project page</SelectItem>
            </>
          )}
        </SelectContent>
      </Select>
      <span className="shrink-0 text-muted-foreground/50">/</span>

      {/* Only while something's happening (the same icons as the tabs and sidebar); nothing when idle. */}
      {wait ? (
        <span title={WAIT[wait].label} className="flex shrink-0 items-center pl-1">
          <WaitIcon kind={wait} />
        </span>
      ) : task.status === "running" ? (
        <span title="Working" className="flex shrink-0 items-center pl-1">
          <Loader2 className="size-3.5 animate-spin text-sky-400" />
        </span>
      ) : task.status === "queued" ? (
        <span title="Waiting for a free slot" className="flex shrink-0 items-center pl-1">
          <Clock className="size-3.5 text-sky-400/70" />
        </span>
      ) : task.status === "error" ? (
        <span title="An agent hit an error" className="flex shrink-0 items-center pl-1">
          <CircleAlert className="size-3.5 text-red-400" />
        </span>
      ) : null}
      {task.urgent && urgentButton}
      <button
        onClick={() => onEditAppearance("task", task.id)}
        title="Icon and colour"
        className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
      >
        <ItemIcon icon={task.icon} color={task.color} fallback={MessageSquare} />
      </button>
      {/* Grows with its text: an invisible copy of the title sets the width. */}
      <span className="inline-grid max-w-[45%] min-w-0">
        <span className="invisible col-start-1 row-start-1 overflow-hidden px-1.5 text-sm font-medium whitespace-pre">
          {title || " "}
        </span>
        <input
          // size=1: an input is ~20 characters wide by default, which left a gap
          // after short titles; the invisible copy above sets the real width.
          size={1}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              setTitle(task.title);
              e.currentTarget.blur();
            }
          }}
          title="Click to rename"
          className="col-start-1 row-start-1 h-7 w-full min-w-0 truncate rounded-md bg-transparent px-1.5 text-sm font-medium outline-none transition-colors hover:bg-muted focus:bg-muted focus:ring-1 focus:ring-sky-500/70"
        />
      </span>

      <Select
        value={task.label ?? NO_LABEL}
        onValueChange={(v) =>
          daemon.setTaskLabel(task.id, v === NO_LABEL ? null : (v as TaskLabel)).catch((err) => onError(errorText(err)))
        }
      >
        <SelectTrigger
          size="sm"
          title="Label"
          className="h-7 shrink-0 gap-1 border-transparent px-1.5 text-xs text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground dark:bg-transparent dark:hover:bg-muted [&>svg:last-child]:hidden"
        >
          {task.label ? <LabelPill label={task.label} /> : <><Tag className="size-3.5" /> Label</>}
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem value={NO_LABEL}>No label</SelectItem>
          {LABEL_ORDER.map((l) => (
            <SelectItem key={l} value={l}>
              <span className={cn("size-2 rounded-full", LABELS[l].dot)} />
              {LABELS[l].text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {repos && <ReposButton task={task} repos={repos} onError={onError} />}

      <div className="flex-1" />

      {/* Each repo's pull request (named when there are several), then Ship. */}
      {ship?.repos
        .filter((r) => r.pr)
        .map((r) => (
          <PrBadge key={r.repoId} pr={r.pr!} label={ship.repos.filter((x) => x.pr).length > 1 ? r.name : undefined} onOpen={(url) => onOpenLink?.(url)} />
        ))}
      {onShip && task.repos.length > 0 && (
        <button
          onClick={onShip}
          title={
            ship && !ship.repos.some(hasWork)
              ? "Everything is committed and pushed"
              : "Commit, push and open a pull request for each repo with changes"
          }
          className={cn(
            "flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] transition-colors hover:bg-sky-500/10 hover:text-sky-300",
            ship?.repos.some(hasWork) ? "text-sky-400" : "text-muted-foreground",
          )}
        >
          <Rocket className="size-3.5" />
          Ship
        </button>
      )}
      <EditorButton open={() => daemon.openInEditor(task.id, "")} label="VS Code" title="Open the task's folder (every repo in it) in VS Code" />
      {task.completedAt ? (
        <>
          <span
            className="flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 text-[11px] text-emerald-300"
            title="Completed tasks are deleted a week after completing (never with uncommitted changes)"
          >
            <CircleCheck className="size-3.5" />
            Completed · {deletesIn(task.completedAt).toLowerCase()}
          </span>
          <button
            onClick={() => void daemon.setTaskCompleted(task.id, false).catch((err) => onError(errorText(err)))}
            title="Reopen (stop it being deleted)"
            className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
            Reopen
          </button>
        </>
      ) : (
        <button
          onClick={() => void daemon.setTaskCompleted(task.id, true).catch((err) => onError(errorText(err)))}
          title="Mark as completed (moves it to Completed; deleted after a week)"
          className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-emerald-500/10 hover:text-emerald-300"
        >
          <CircleCheck className="size-3.5" />
          Complete
        </button>
      )}
      {task.branch ? (
        <span
          className="flex min-w-0 items-center gap-1 px-1 font-mono text-[11px] text-muted-foreground"
          title={`Branch: ${task.branch} (the same name in every repo with changes)`}
        >
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">{task.branch}</span>
        </span>
      ) : (
        task.repos.length > 0 && (
          <span
            className="flex shrink-0 items-center gap-1 px-1 text-[11px] text-muted-foreground/60"
            title="A branch named after this task is created automatically once a repo has changes."
          >
            <GitBranch className="size-3" />
            no branch yet
          </span>
        )
      )}
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
        onClick={onRemove}
        title="Delete task"
      >
        <Trash2 className="size-3.5" />
      </Button>
      {onToggleSidePanel && (
        <Button
          variant="ghost"
          size="icon"
          className={cn("size-7 shrink-0 text-muted-foreground", sidePanelOpen && "bg-muted text-foreground")}
          onClick={onToggleSidePanel}
          title={sidePanelOpen ? "Close the side panel (⌘;)" : "Side panel: side chat, changes, files (⌘;)"}
        >
          <PanelRight className="size-3.5" />
        </Button>
      )}
    </header>
  );
}

/**
 * The task's repos, always in reach from the header (the card in an empty chat
 * goes once it has messages): their names, or "Add repo" with none; opens the
 * Repos card to add one.
 */
function ReposButton({ task, repos, onError }: { task: Task; repos: Repo[]; onError: (m: string) => void }) {
  const names = task.repos.map((tr) => repos.find((r) => r.id === tr.repoId)?.name ?? "?");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          title={names.length ? `Repos in this task: ${names.join(", ")}` : "This task has no repos: add one so its agents work on a copy here"}
          className={cn(
            "flex h-7 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs transition-colors hover:bg-muted hover:text-foreground",
            names.length ? "text-muted-foreground" : "text-amber-400/90",
          )}
        >
          {names.length ? <FolderGit2 className="size-3.5 shrink-0" /> : <Plus className="size-3.5 shrink-0" />}
          <span className="truncate">{names.length === 0 ? "Add repo" : names.length <= 2 ? names.join(", ") : `${names[0]} +${names.length - 1}`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[30rem] p-0">
        <TaskRepos task={task} repos={repos} onError={onError} />
      </PopoverContent>
    </Popover>
  );
}

export function TaskRepos({ task, repos, onError }: { task: Task; repos: Repo[]; onError: (m: string) => void }) {
  const [adding, setAdding] = useState(false);
  const available = repos.filter((r) => !task.repos.some((tr) => tr.repoId === r.id));

  const add = async (repoId: string) => {
    setAdding(true);
    try {
      await daemon.addRepoToTask(task.id, repoId);
    } catch (err) {
      onError(errorText(err));
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <span className="text-sm font-medium">
          Repos <span className="text-muted-foreground">· {task.repos.length}</span>
        </span>
        {available.length > 0 && (
          <Select value="" onValueChange={add} disabled={adding}>
            <SelectTrigger size="sm" className="h-7 gap-1 text-xs">
              <Plus className="size-3.5" />
              <SelectValue placeholder={adding ? "Adding…" : "Add repo"} />
            </SelectTrigger>
            <SelectContent>
              {available.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {task.repos.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          No repos yet, so this is a plain chat. Add a repo when the work needs code. Its worktree is created then,
          and a branch (named from the title) once there are changes.
        </p>
      )}
      <ul className="divide-y">
        {task.repos.map((tr) => {
          const repo = repos.find((r) => r.id === tr.repoId);
          return (
            <li key={tr.repoId} className="flex items-center gap-3 px-4 py-2 text-sm">
              <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="shrink-0 font-medium whitespace-nowrap">{repo?.name ?? "?"}</span>
              <span
                className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
                title={tr.branched ? `On ${task.branch}, branched from ${tr.baseBranch}` : "No changes yet, so no branch yet"}
              >
                {tr.branched ? `from ${tr.baseBranch}` : "no branch yet"}
              </span>
              <span className="ml-auto min-w-0 truncate font-mono text-[11px] text-muted-foreground" title={tr.worktreePath}>
                {tr.worktreePath}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function TaskDetails({ task }: { task: Task }) {
  const rows: [string, string][] = [
    ...(task.ticketKey ? [["Ticket", task.ticketKey] as [string, string]] : []),
    ["Folder", task.folderPath],
    ["Dev port", `$PORT=${task.port}`],
    ["Created", new Date(task.createdAt).toLocaleString()],
  ];
  return (
    <div className="rounded-lg border bg-muted/30 p-4 text-sm">
      <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="truncate font-mono text-xs leading-5" title={v}>{v}</dd>
          </div>
        ))}
        <dt className="text-muted-foreground">Attach</dt>
        <dd className="flex min-w-0 items-center gap-2">
          <code className="truncate font-mono text-xs">{attachCommand(task)}</code>
          <CopyButton text={attachCommand(task)} />
        </dd>
      </dl>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="shrink-0 text-muted-foreground hover:text-foreground"
      title="Copy"
      onClick={() => {
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
    </button>
  );
}
