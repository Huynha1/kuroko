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
import { Textarea } from "@/components/ui/textarea";
import { RepoChecklist } from "@/components/RepoChecklist";
import { AppearanceButton } from "@/components/AppearanceDialog";
import { daemon, errorText } from "@/lib/daemon";
import type { Project, Repo } from "@/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  repos: Repo[];
  onCreated: (project: Project) => void;
}

export function NewProjectDialog({ open, onOpenChange, repos, onCreated }: Props) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [icon, setIcon] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
    setSelected(new Set());
    setIcon(null);
    setColor(null);
    setError(null);
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const project = await daemon.createProject(title, description, repos.filter((r) => selected.has(r.id)).map((r) => r.id));
      if (icon || color) {
        // Applied right after creating; if it fails the project still exists, so just report it.
        await daemon.setAppearance("project", project.id, icon, color).catch((err) => setError(errorText(err)));
      }
      onCreated(project);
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
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              Groups related tasks, like an epic. Every task in it shares the project's instructions and reference
              files.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="project-title">Name</Label>
            <div className="flex gap-2">
              <AppearanceButton
                icon={icon}
                color={color}
                onChange={(i, c) => {
                  setIcon(i);
                  setColor(c);
                }}
              />
              <Input
                id="project-title"
                autoFocus
                placeholder="e.g. Checkout revamp"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="project-description">What's it about?</Label>
            <Textarea
              id="project-description"
              placeholder="The goal, background, key constraints… Every agent in this project reads this."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="max-h-48 min-h-24 resize-y"
            />
            <p className="text-xs text-muted-foreground">Optional. You can expand it later on the project page.</p>
          </div>

          <div className="space-y-2">
            <Label>Default repos</Label>
            <RepoChecklist repos={repos} selected={selected} onChange={setSelected} />
            <p className="text-xs text-muted-foreground">Pre-ticked when you create a task in this project. Optional.</p>
          </div>

          {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!title.trim() || busy}>
              {busy ? "Creating…" : "Create project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
