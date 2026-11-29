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
import { AppearanceButton } from "@/components/AppearanceDialog";
import { Layers, MessageSquare } from "lucide-react";
import { ItemIcon } from "@/lib/appearance";
import { daemon, errorText, previewTaskName } from "@/lib/daemon";
import type { Project, Repo, Task } from "@/types";

const NO_PROJECT = "none";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: Project[];
  repos: Repo[];
  defaultProjectId?: string | null;
  /** Pre-ticked repos, e.g. the repo you're looking at. Otherwise the project's defaults. */
  defaultRepoIds?: string[];
  onCreated: (task: Task) => void;
}

export function NewTaskDialog({ open, onOpenChange, projects, repos, defaultProjectId, defaultRepoIds, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [projectId, setProjectId] = useState<string>(NO_PROJECT);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [icon, setIcon] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const pid = defaultProjectId && projects.some((p) => p.id === defaultProjectId) ? defaultProjectId : NO_PROJECT;
    setTitle("");
    setError(null);
    setIcon(null);
    setColor(null);
    setProjectId(pid);
    // Only a repo's own page starts with that repo ticked; otherwise agents add repos as they need them.
    setSelected(new Set(defaultRepoIds ?? []));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changeProject = (id: string) => setProjectId(id);

  const name = previewTaskName(title);
  // Empty: the task is named from its first chat. Otherwise the title needs a letter or number.
  const untitled = !title.trim();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!untitled && !name) return;
    setBusy(true);
    setError(null);
    try {
      const task = await daemon.createTask(
        title,
        repos.filter((r) => selected.has(r.id)).map((r) => r.id),
        projectId === NO_PROJECT ? null : projectId,
      );
      if (icon || color) {
        // Applied right after creating; if it fails the task still exists, so just report it.
        await daemon.setAppearance("task", task.id, icon, color).catch((err) => setError(errorText(err)));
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
            <DialogTitle>New task</DialogTitle>
            <DialogDescription>
              A task gets its own folder and branch. Its agents make the task's own copy of each repo they work on, so you don't have to pick any.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="task-title">Task or ticket</Label>
            <div className="flex gap-2">
              <AppearanceButton
                icon={icon}
                color={color}
                fallback={MessageSquare}
                onChange={(i, c) => {
                  setIcon(i);
                  setColor(c);
                }}
              />
              <Input
                id="task-title"
                autoFocus
                placeholder="e.g. PROJ-123 Fix checkout total (or leave it empty)"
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
