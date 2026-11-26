import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { daemon, errorText, previewTaskName } from "@/lib/daemon";
import type { Repo, Task } from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repos: Repo[];
  /** Pre-ticked repos, e.g. the repo you're looking at. */
  defaultRepoIds?: string[];
  onCreated: (task: Task) => void;
}

export function NewTaskDialog({ open, onOpenChange, repos, defaultRepoIds, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setError(null);
    setSelected(new Set(defaultRepoIds ?? (repos.length === 1 ? [repos[0].id] : [])));
  }, [open, defaultRepoIds, repos]);

  const name = previewTaskName(title);
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      // Keep the sidebar's repo order rather than click order.
      const task = await daemon.createTask(title, repos.filter((r) => selected.has(r.id)).map((r) => r.id));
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
              Each repo gets its own worktree on the same branch, all in one task folder.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="task-title">Task or ticket</Label>
            <Input
              id="task-title"
              autoFocus
              placeholder="e.g. PROJ-123 Fix checkout total"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            {name && <p className="font-mono text-xs text-muted-foreground">branch agent/{name}</p>}
          </div>

          <div className="space-y-2">
            <Label>Repos</Label>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
              {repos.map((repo) => (
                <label
                  key={repo.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded px-1.5 py-1 hover:bg-muted"
                >
                  <Checkbox checked={selected.has(repo.id)} onCheckedChange={(v) => toggle(repo.id, v === true)} />
                  <span className="text-sm">{repo.name}</span>
                  <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">{repo.repoPath}</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">You can add more repos to the task later.</p>
          </div>

          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name || selected.size === 0 || busy}>
              {busy ? "Creating…" : "Create task"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
