import { useState } from "react";
import { ArrowUp, Check, Copy, FolderGit2, GitBranch, Layers, Plus, SquareTerminal, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { StatusDot, statusLabel } from "@/components/StatusBadge";
import { attachCommand, daemon, errorText } from "@/lib/daemon";
import type { Project, Repo, Task } from "@/types";

interface Props {
  task: Task;
  project: Project | null;
  onOpenProject: (id: string) => void;
  repos: Repo[];
  terminalOpen: boolean;
  onToggleTerminal: () => void;
  onRemove: () => void;
  onError: (message: string) => void;
}

export function TaskView({ task, project, onOpenProject, repos, terminalOpen, onToggleTerminal, onRemove, onError }: Props) {
  const [draft, setDraft] = useState("");

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <StatusDot status={task.status} />
        <h1 className="max-w-[40%] shrink-0 truncate text-sm font-medium">{task.title}</h1>
        <Badge variant="outline" className="min-w-0 shrink gap-1 font-mono text-[11px]">
          <GitBranch className="size-3 shrink-0" />
          <span className="truncate">{task.branch}</span>
        </Badge>
        <span className="shrink-0 text-xs text-muted-foreground">{statusLabel(task.status)}</span>
        {project && (
          <button
            onClick={() => onOpenProject(project.id)}
            className="flex min-w-0 shrink items-center gap-1 text-xs text-primary hover:underline"
            title="Open project"
          >
            <Layers className="size-3 shrink-0" />
            <span className="truncate">{project.title}</span>
          </button>
        )}
        <div className="flex-1" />
        <Button
          variant={terminalOpen ? "secondary" : "ghost"}
          size="sm"
          className="h-7 shrink-0 gap-1.5 text-xs"
          onClick={onToggleTerminal}
          title="Toggle terminal (⌘J)"
        >
          <SquareTerminal className="size-3.5" />
          Terminal
        </Button>
        <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={onRemove} title="Remove task">
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          <TaskRepos task={task} repos={repos} onError={onError} />
          <TaskDetails task={task} />
          <p className="text-center text-sm text-muted-foreground">
            Agent chat arrives in Phase 4. For now, use the terminal to work in the task folder.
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
          <Button size="icon" disabled title="Send (Phase 4)">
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
      <ul className="divide-y">
        {task.repos.map((tr) => {
          const repo = repos.find((r) => r.id === tr.repoId);
          return (
            <li key={tr.repoId} className="flex items-center gap-3 px-4 py-2 text-sm">
              <FolderGit2 className="size-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">{repo?.name ?? "?"}</span>
              <span className="text-xs text-muted-foreground">from {tr.baseBranch}</span>
              <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground" title={tr.worktreePath}>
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
