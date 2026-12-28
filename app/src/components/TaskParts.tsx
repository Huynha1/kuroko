import { useEffect, useState } from "react";
import {
  CircleAlert,
  Loader2,
  CircleCheck,
  FolderGit2,
  Layers,
  RotateCcw,
  Tag,
  Trash2,
  PanelRight,
  Check,
  GitBranch,
  ArrowUpRight,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from "@/components/ui/select";
import { WAIT, WaitIcon, type WaitKind } from "@/lib/waiting";
import { completeTask } from "@/components/CompleteTaskDialog";
import { daemon, deletesIn, errorText } from "@/lib/daemon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ItemIcon } from "@/lib/appearance";
import { LABELS, LABEL_ORDER, LabelPill } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { useJiraStatus } from "@/lib/jira";
import { useSidebarCollapsed } from "@/lib/sidebarState";
import { JiraStatusMenu } from "@/components/JiraStatusMenu";
import { openExternally } from "@/lib/links";
import { openSideTab } from "@/lib/sidePanel";
import type { Project, Repo, Task, TaskLabel } from "@/types";

const NO_PROJECT = "none";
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
  repos,
  onCloseSplit,
}: {
  /** In a split view: closes this half. The header is tighter there. */
  onCloseSplit?: () => void;
  /** Every repo the app knows (to name the task's repos). */
  repos?: Repo[];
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
  // The label picker: left out while the sidebar, which shows the label, is open.
  const inSplit = !!onCloseSplit;
  const showLabel = useSidebarCollapsed() && !inSplit;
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
      {/* The project's icon edits its icon and colour, like the task's. */}
      {project && (
        <button
          onClick={() => onEditAppearance("project", project.id)}
          title="Project icon and colour"
          className="-mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted"
        >
          <ItemIcon icon={project.icon} color={project.color} />
        </button>
      )}
      {/* The project's name opens its page. Moving the task is the chevron beside it, a menu
          that says so: a list of projects under the name read as switching projects. */}
      {project ? (
        <button
          onClick={() => onOpenProject(project.id)}
          title="Open project page"
          className={cn("flex h-7 min-w-0 shrink", inSplit ? "max-w-24" : "max-w-48", "items-center rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground")}
        >
          <span className="truncate">{project.title}</span>
        </button>
      ) : inSplit ? null : (
        <span className="flex h-7 shrink-0 items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
          <Layers className="size-3.5 shrink-0" /> No project
        </span>
      )}
      {!inSplit && (
      <Select value={task.projectId ?? NO_PROJECT} onValueChange={moveToProject}>
        <SelectTrigger
          size="sm"
          title="Move this task to another project"
          aria-label="Move this task to another project"
          className="-ml-1 h-7 shrink-0 gap-0 border-transparent px-1 shadow-none transition-colors hover:bg-muted dark:bg-transparent dark:hover:bg-muted"
        />
        <SelectContent align="start">
          <SelectGroup>
            <SelectLabel>Move this task to</SelectLabel>
            <SelectItem value={NO_PROJECT}>
              <Layers className="size-3.5 shrink-0 text-muted-foreground" /> No project
            </SelectItem>
            {projects.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                <ItemIcon icon={p.icon} color={p.color} /> {p.title}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      )}
      {(project || !inSplit) && <span className="shrink-0 text-muted-foreground/50">/</span>}

      {/* Only when it needs you: waiting on you, or an error. Working shows on the chat
          tab and in the sidebar already. */}
      {wait ? (
        <span title={WAIT[wait].label} className="flex shrink-0 items-center pl-1">
          <WaitIcon kind={wait} />
        </span>
      ) : task.status === "error" ? (
        <span title="An agent hit an error" className="flex shrink-0 items-center pl-1">
          <CircleAlert className="size-3.5 text-red-400" />
        </span>
      ) : null}
      {task.urgent && urgentButton}
      {task.ticketKey && !task.title.toUpperCase().startsWith(task.ticketKey) && <TicketChip ticketKey={task.ticketKey} taskId={task.id} />}
      {/* Grows with its text: an invisible copy of the title sets the width. */}
      <span className={cn("inline-grid min-w-0", !inSplit && "max-w-[45%]")}>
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

      {showLabel && (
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
      )}
      {repos && <ReposButton task={task} repos={repos} />}
      {!inSplit && <BranchChip task={task} />}
      {/* Disk work after completing or reopening (it runs on after the task is marked). */}
      {task.copyWork && (
        <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground duration-200 animate-in fade-in-0">
          <Loader2 className="size-3 animate-spin" />
          {task.copyWork === "freeing" ? "Freeing its copies…" : "Bringing its copies back…"}
        </span>
      )}
      {!task.copyWork && task.copyError && (
        <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-amber-400" title={task.copyError}>
          <CircleAlert className="size-3 shrink-0" />
          <span className="truncate">{task.completedAt ? "Couldn't free every copy" : "Couldn't bring every copy back"}</span>
        </span>
      )}

      <div className="flex-1" />

      {task.completedAt ? (
        <>
          <span
            className="flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-emerald-500/10 px-2 text-[11px] text-emerald-300"
            title={
              task.repos.some((r) => !r.freed)
                ? "Its copies were freed, except where there are uncommitted changes. The task itself is deleted a week after completing (never with uncommitted changes)."
                : "Its copies were freed (branches, chats and notes kept: Reopen brings the copies back). The task itself is deleted a week after completing."
            }
          >
            <CircleCheck className="size-3.5" />
            Completed · {deletesIn(task.completedAt).toLowerCase()}
          </span>
          <button
            onClick={() => void daemon.setTaskCompleted(task.id, false).catch((err) => onError(errorText(err)))}
            title="Reopen: brings its copies back and stops it being deleted"
            className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <RotateCcw className="size-3.5" />
            Reopen
          </button>
        </>
      ) : (
        <button
          onClick={() => completeTask(task, onError)}
          title="Move to completed: frees its copies to save space (Reopen brings them back); the task is deleted after a week"
          className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[11px] text-muted-foreground transition-colors hover:bg-emerald-500/10 hover:text-emerald-300"
        >
          <CircleCheck className="size-3.5" />
          {!inSplit && "Move to completed"}
        </button>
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
          title={sidePanelOpen ? "Close the side panel (⌘;)" : "Side panel: side chat, changes, files, notes (⌘;)"}
        >
          <PanelRight className="size-3.5" />
        </Button>
      )}
      {onCloseSplit && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0 text-muted-foreground"
          onClick={onCloseSplit}
          title="Close this side of the split view (the task and its agent carry on)"
          aria-label="Close this side of the split view"
        >
          <X className="size-3.5" />
        </Button>
      )}
    </header>
  );
}

/**
 * The repos this task works on, shown in the header once it has any (agents add
 * them as they need them): their names; opens the list of the task's copies.
 */
/**
 * The task's own branch (each task works in its own copy of the repos, on its own branch), so
 * two tasks in one project can be told apart at a glance. Dimmed until it exists: a copy goes
 * on its branch with its first change. Click copies the name.
 */
function BranchChip({ task }: { task: Task }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(t);
  }, [copied]);
  const live = task.repos.filter((r) => !r.freed);
  if (!task.branch || !live.length) return null;
  const made = live.some((r) => r.branched);
  const base = [...new Set(live.map((r) => r.baseBranch))].join(", ");
  return (
    <button
      onClick={() => void navigator.clipboard.writeText(task.branch).then(() => setCopied(true))}
      title={`${made ? `Working on ${task.branch}` : `Will work on ${task.branch} (made with the first change)`}, from ${base}\nClick to copy the branch name`}
      className={cn(
        "flex h-7 min-w-0 shrink items-center gap-1 rounded-md px-1.5 font-mono text-[11px] transition-colors hover:bg-muted hover:text-foreground",
        made ? "text-muted-foreground" : "text-muted-foreground/50",
      )}
    >
      {copied ? <Check className="size-3.5 shrink-0 text-emerald-400" /> : <GitBranch className="size-3.5 shrink-0" />}
      <span className="max-w-56 truncate">{copied ? "Copied" : task.branch}</span>
    </button>
  );
}

function ReposButton({ task, repos }: { task: Task; repos: Repo[] }) {
  const names = task.repos.map((tr) => repos.find((r) => r.id === tr.repoId)?.name ?? "?");
  if (!names.length) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          title={`Repos in this task: ${names.join(", ")}`}
          className="flex h-7 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <FolderGit2 className="size-3.5 shrink-0" />
          <span className="truncate">{names.length <= 2 ? names.join(", ") : `${names[0]} +${names.length - 1}`}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[30rem] p-0">
        <TaskRepos task={task} repos={repos} />
      </PopoverContent>
    </Popover>
  );
}

export function TaskRepos({ task, repos }: { task: Task; repos: Repo[] }) {
  return (
    <div className="rounded-lg border">
      <div className="flex items-center justify-between border-b px-4 py-2">
        <span className="text-sm font-medium">
          Repos <span className="text-muted-foreground">· {task.repos.length}</span>
        </span>
      </div>
      {task.repos.length === 0 && (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          None yet. When the work needs a repo, the agent gets this task its own copy of it, and its changes show
          in the side panel (⌘⇧G).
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
                title={
                  tr.freed
                    ? "Its files were freed when the task was completed (its branch is kept). Reopening the task brings them back."
                    : tr.branched
                      ? `On ${task.branch}, branched from ${tr.baseBranch}`
                      : "No changes yet, so no branch yet"
                }
              >
                {tr.freed ? "freed" : tr.branched ? `from ${tr.baseBranch}` : "no branch yet"}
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

/** The task's Jira ticket, beside its title: opens the ticket when Jira is connected. */
/** The task's ticket: with Jira connected, a click shows its status, to move it or open it in Jira. */
function TicketChip({ ticketKey, taskId }: { ticketKey: string; taskId: string }) {
  const jira = useJiraStatus();
  const site = jira?.connected ? jira.site : null;
  const cls = "shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground";
  if (!site) return <span className={cls}>{ticketKey}</span>;
  return (
    <JiraStatusMenu
      ticketKey={ticketKey}
      footer={
        <>
        <button onClick={() => openSideTab(taskId, "ticket")} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted">
          <span className="flex-1">Show ticket</span>
          <PanelRight className="size-3 text-muted-foreground" />
        </button>
        <button
          onClick={() => openExternally(`${site}/browse/${encodeURIComponent(ticketKey)}`)}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted"
        >
          <span className="flex-1">Open in Jira</span>
          <ArrowUpRight className="size-3 text-muted-foreground" />
        </button>
        </>
      }
    >
      <button title="Ticket status" className={cn(cls, "transition-colors hover:text-foreground")}>
        {ticketKey}
      </button>
    </JiraStatusMenu>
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
      </dl>
    </div>
  );
}

