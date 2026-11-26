import { useEffect, useState } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { daemon, errorText } from "@/lib/daemon";
import type { Task } from "@/types";

interface Props {
  task: Task | null;
  onOpenChange: (open: boolean) => void;
}

export function RemoveTaskDialog({ task, onOpenChange }: Props) {
  const [deleteBranches, setDeleteBranches] = useState(false);
  const [dirtyRepos, setDirtyRepos] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDeleteBranches(false);
    setDirtyRepos(null);
    setError(null);
  }, [task?.id]);

  if (!task) return null;
  const repoCount = task.repos.length;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await daemon.removeTask(task.id, { deleteBranches, force: dirtyRepos !== null });
      onOpenChange(false);
    } catch (err) {
      const msg = errorText(err);
      if (msg.startsWith("UNCOMMITTED_CHANGES:")) setDirtyRepos(msg.slice("UNCOMMITTED_CHANGES:".length).split(","));
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <AlertDialog open={!!task} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove "{task.title}"?</AlertDialogTitle>
          <AlertDialogDescription>
            This closes the task's terminal session and removes its {repoCount === 1 ? "worktree" : `${repoCount} worktrees`}.
            {task.branch ? (
              !deleteBranches && (
                <>
                  {" "}The branch <code className="font-mono">{task.branch}</code> is kept if it has commits, so work isn't
                  lost; if it has none it's removed too.
                </>
              )
            ) : (
              repoCount > 0 && " There's no branch yet (no changes were made), so nothing else is left behind."
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {task.branch && (
          <div className="flex items-start gap-2">
            <Checkbox
              id="delete-branches"
              className="mt-0.5"
              checked={deleteBranches}
              onCheckedChange={(v) => setDeleteBranches(v === true)}
            />
            {/* One run of text: Label is a flex row, which would split it into columns. */}
            <Label htmlFor="delete-branches" className="block leading-snug font-normal">
              <span>
                Also delete the branch <code className="font-mono text-[0.9em] break-all">{task.branch}</code>
                {repoCount > 1 ? ` in all ${repoCount} repos` : ""}, even if it has commits
              </span>
            </Label>
          </div>
        )}

        {dirtyRepos && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">
            Uncommitted changes in <strong>{dirtyRepos.join(", ")}</strong>. Removing now will permanently discard them.
          </p>
        )}
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            {busy ? "Removing…" : dirtyRepos ? "Discard changes and remove" : "Remove task"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
