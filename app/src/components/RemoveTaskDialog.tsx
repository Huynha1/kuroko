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
import { daemon, errorText } from "@/lib/daemon";
import type { Task } from "@/types";

interface Props {
  task: Task | null;
  onOpenChange: (open: boolean) => void;
}

export function RemoveTaskDialog({ task, onOpenChange }: Props) {
  const [dirtyRepos, setDirtyRepos] = useState<string[] | null>(null);
  /** Branches with commits no remote has: deleting the task loses them. */
  const [unpushed, setUnpushed] = useState<{ repo: string; branch: string; unpushed: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDirtyRepos(null);
    setError(null);
    setUnpushed([]);
    if (task?.branch) void daemon.removeCheck(task.id).then(setUnpushed).catch(() => {});
  }, [task?.id, task?.branch]);

  if (!task) return null;
  const repoCount = task.repos.length;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await daemon.removeTask(task.id, { deleteBranches: true, force: dirtyRepos !== null });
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
            This closes the task's terminals and removes its {repoCount === 1 ? "working copy" : `${repoCount} working copies`}
            {task.branch ? (
              <>
                {" "}and its branch <code className="font-mono">{task.branch}</code>. Anything pushed stays on GitHub (the branch
                there, and any pull request).
              </>
            ) : (
              "."
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {unpushed.length > 0 && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">
            {unpushed.map((u, i) => (
              <span key={u.repo}>
                {i > 0 && "; "}
                <strong>{u.repo}</strong> has {u.unpushed} {u.unpushed === 1 ? "commit" : "commits"} that {u.unpushed === 1 ? "isn't" : "aren't"} pushed
              </span>
            ))}
            . Deleting the task deletes {unpushed.length === 1 && unpushed[0].unpushed === 1 ? "it" : "them"} for good: ask Claude to push first to keep them.
          </p>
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
