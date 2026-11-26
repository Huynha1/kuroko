import { useEffect, useRef, useState } from "react";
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
import { daemon, errorText } from "@/lib/daemon";
import type { Task } from "@/types";

/** Rename a task (from the sidebar's right-click menu). */
export function RenameTaskDialog({ task, onOpenChange }: { task: Task | null; onOpenChange: (open: boolean) => void }) {
  // Keep showing the last task while the dialog animates closed.
  const last = useRef<Task | null>(null);
  if (task) last.current = task;
  const shown = task ?? last.current;

  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setError(null);
  }, [task]);

  const trimmed = title.trim();
  const unchanged = trimmed === shown?.title;

  const save = async () => {
    if (!task || !trimmed) return;
    if (unchanged) return onOpenChange(false);
    setBusy(true);
    setError(null);
    try {
      await daemon.renameTask(task.id, trimmed);
      onOpenChange(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={task !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Rename task</DialogTitle>
            <DialogDescription>
              {shown?.branch
                ? `Only the name shown in the app changes. The folder and branch (${shown.branch}) keep their names.`
                : "Only the name shown in the app changes. A branch created later is named from the new title."}
            </DialogDescription>
          </DialogHeader>
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            autoFocus
            placeholder="e.g. PROJ-123 Fix checkout total"
          />
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!trimmed || busy}>
              {busy ? "Renaming…" : "Rename"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
