import { useEffect, useState } from "react";
import {
  ArrowUp,
  Check,
  CircleAlert,
  Copy,
  FolderGit2,
  GitBranch,
  Layers,
  MessageSquare,
  Plus,
  Tag,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot, statusLabel } from "@/components/StatusBadge";
import { attachCommand, daemon, errorText } from "@/lib/daemon";
import { ItemIcon } from "@/lib/appearance";
import { LABELS, LABEL_ORDER, LabelPill } from "@/lib/labels";
import { cn } from "@/lib/utils";
import type { Project, Repo, Task, TaskLabel } from "@/types";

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
}: {
  task: Task;
  projects: Project[];
  onOpenProject: (id: string) => void;
  onEditAppearance: (kind: "task" | "project", id: string) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}) {
  const project = projects.find((p) => p.id === task.projectId);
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
      <Select value={task.projectId ?? NO_PROJECT} onValueChange={moveToProject}>
        <SelectTrigger
          size="sm"
          title="Move to another project"
          className="h-7 max-w-48 min-w-0 shrink gap-1.5 border-transparent px-2 text-xs text-muted-foreground shadow-none transition-colors hover:bg-muted hover:text-foreground dark:bg-transparent dark:hover:bg-muted"
        >
          {project ? <ItemIcon icon={project.icon} color={project.color} /> : <Layers className="size-3.5 shrink-0" />}
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem value={NO_PROJECT}>No project</SelectItem>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.title}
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

      <span title={statusLabel(task.status)} className="flex shrink-0 items-center pl-1">
        <StatusDot status={task.status} />
      </span>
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

      <div className="flex-1" />

      {!task.urgent && urgentButton}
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
    </header>
  );
}

/** The chat tab. Phase 4 replaces the details with the agent conversation. */
export function TaskChat({ task, repos, onError }: { task: Task; repos: Repo[]; onError: (m: string) => void }) {
  const [draft, setDraft] = useState("");

  return (
    <div className="flex h-full flex-col bg-background">
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          <TaskRepos task={task} repos={repos} onError={onError} />
          <TaskDetails task={task} />
          <p className="text-center text-sm text-muted-foreground">
            Agent chat arrives in Phase 4. For now, use the terminal tabs to work in the task folder.
          </p>
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t p-3">
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Message the agent… (wired up in Phase 4)"
            className="max-h-48 min-h-10 resize-none"
            rows={1}
          />
          <Button size="icon" className="size-10 shrink-0" disabled title="Send (Phase 4)">
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function TaskRepos({ task, repos, onError }: { task: Task; repos: Repo[]; onError: (m: string) => void }) {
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

function TaskDetails({ task }: { task: Task }) {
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
