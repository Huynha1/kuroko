import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RepoChecklist } from "@/components/RepoChecklist";
import { Layers } from "lucide-react";
import { ItemIcon } from "@/lib/appearance";
import { daemon, errorText, previewTaskName } from "@/lib/daemon";
import { seedDraft } from "@/lib/draftSeed";
import { ticketPrompt } from "@/lib/jira";
import { cn } from "@/lib/utils";
import type { JiraIssueDetail, Project, Repo, Task } from "@/types";

const NO_PROJECT = "none";
/** The project tasks from Jira tickets went in last: the next one starts there. */
const TICKET_PROJECT_KEY = "kuroko.ticketProject";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  repos: Repo[];
  defaultProjectId?: string | null;
  /** Pre-ticked repos, e.g. the repo you're looking at. Otherwise the project's defaults. */
  defaultRepoIds?: string[];
  /** Starting from a Jira ticket (Issues): the title is its summary, its key kept apart, and the first message is ready to send. */
  ticket?: JiraIssueDetail;
  onCreated: (task: Task) => void;
}

export function NewTaskDialog({ open, onOpenChange, projects, repos, defaultProjectId, defaultRepoIds, ticket, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<string>(NO_PROJECT);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const remembered = ticket ? localStorage.getItem(TICKET_PROJECT_KEY) : null;
    const wanted = defaultProjectId ?? remembered;
    const pid = wanted && projects.some((p) => p.id === wanted) ? wanted : NO_PROJECT;
    setTitle(ticket?.summary ?? "");
    setError(null);
    setProjectId(pid);
    // Only a repo's own page starts with that repo ticked; otherwise agents add repos as they need them.
    setSelected(new Set(ticket ? [] : (defaultRepoIds ?? [])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changeProject = (id: string) => setProjectId(id);

  // From a ticket, the key leads the folder and branch name, though not the title.
  const name = previewTaskName(ticket ? `${ticket.key} ${title}` : title);
  // Empty: the task is named from its first chat. Otherwise the title needs a letter or number.
  const untitled = !title.trim() && !ticket;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!untitled && !name) return;
    setBusy(true);
    setError(null);
    try {
      const task = await daemon.createTask(
        ticket && !title.trim() ? ticket.summary : title,
        repos.filter((r) => selected.has(r.id)).map((r) => r.id),
        projectId === NO_PROJECT ? null : projectId,
        ticket?.key ?? null,
      );
      if (ticket) {
        // The first chat's message box opens with the ticket in it, to edit and send.
        seedDraft(task.id, "main", ticketPrompt(ticket));
        try {
          localStorage.setItem(TICKET_PROJECT_KEY, projectId);
        } catch {
          // not remembered
        }
      }
      onCreated(task);
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{ticket ? `Start task for ${ticket.key}` : "New task"}</DialogTitle>
            {/* From a ticket, the dialog speaks for itself (screen readers still get a line). */}
            <DialogDescription className={cn(ticket && "sr-only")}>
              {ticket
                ? "The first chat opens with the ticket ready to send."
                : "A task gets its own folder and branch. Its agents make the task's own copy of each repo they work on, so you don't have to pick any."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="task-title">{ticket ? "Title" : "Task or ticket"}</Label>
            <div className="flex items-center gap-2">
              {ticket && <span className="shrink-0 rounded-md bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">{ticket.key}</span>}
              <Input
                id="task-title"
                autoFocus
                placeholder={ticket ? ticket.summary : "e.g. PROJ-123 Fix checkout total (or leave it empty)"}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            {name && selected.size > 0 && (
              <p className="text-xs text-muted-foreground">
                Branch <code className="font-mono">agent/{name}</code>, created once there are changes.
              </p>
            )}
          </div>

          {projects.length > 0 && (
            <div className="space-y-2">
              <Label htmlFor="task-project">Project</Label>
              <Select value={projectId} onValueChange={changeProject}>
                <SelectTrigger id="task-project" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PROJECT}>
                    <Layers className="size-3.5 shrink-0 text-muted-foreground" /> No project
                  </SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      <ItemIcon icon={p.icon} color={p.color} /> {p.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {projectId !== NO_PROJECT && (
                <p className="text-xs text-muted-foreground">The agent gets this project's shared instructions and docs.</p>
              )}
            </div>
          )}

          {/* From a ticket: no repos to pick; agents add the ones they need as they go. */}
          {!ticket && (
          <div className="space-y-2">
            <Label>
              Repos <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            {repos.length > 0 && <RepoChecklist repos={repos} selected={selected} onChange={setSelected} />}
            <p className="text-xs text-muted-foreground">
              {selected.size === 0
                ? "None picked: agents add the repos they need as they go (leave the name empty too, and the first message names the task)."
                : "Copies of these are made now; agents add any others they need."}
            </p>
          </div>
          )}

          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={(!untitled && !name) || busy}>
              {busy ? "Creating…" : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
