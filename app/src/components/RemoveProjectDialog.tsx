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
import { ItemIcon } from "@/lib/appearance";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Project, Task } from "@/types";

type Unpushed = { task: string; repo: string; unpushed: number };

/**
 * Asks before removing a project. One with tasks asks what happens to them: kept (moved
 * out of the project) or deleted with it, as deleting each task would (with the same
 * warnings about commits not pushed and changes not committed).
 */
export function RemoveProjectDialog({
  project,
  tasks,
  onOpenChange,
  onRemoved,
}: {
  project: Project | null;
  /** The project's tasks. */
  tasks: Task[];
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [how, setHow] = useState<"keep" | "delete">("keep");
  const [unpushed, setUnpushed] = useState<Unpushed[]>([]);
  /** "Task: repo" with changes not committed, once a first try found them. */
  const [dirty, setDirty] = useState<string[] | null>(null);
  const count = tasks.length;
  const taskKey = tasks.map((t) => t.id).join();

  useEffect(() => {
    setHow("keep");
    setError(null);
    setDirty(null);
    setUnpushed([]);
  }, [project?.id]);

  // Deleting: what would be lost for good (commits on a branch no remote has).
  useEffect(() => {
    if (how !== "delete") return;
    let cancelled = false;
    void Promise.all(
      tasks
        .filter((t) => t.branch)
        .map((t) =>
          daemon
            .removeCheck(t.id)
            .then((list) => list.map((u) => ({ task: t.title, repo: u.repo, unpushed: u.unpushed })))
            .catch(() => [] as Unpushed[]),
        ),
    ).then((all) => !cancelled && setUnpushed(all.flat()));
    return () => {
      cancelled = true;
    };
  }, [how, taskKey]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!project) return null;
  const deleting = count > 0 && how === "delete";

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await daemon.removeProject(project.id, count ? { tasks: how, force: deleting && dirty !== null } : {});
      onOpenChange(false);
      onRemoved();
    } catch (err) {
      const msg = errorText(err);
      if (msg.startsWith("UNCOMMITTED_CHANGES:")) setDirty(msg.slice("UNCOMMITTED_CHANGES:".length).split("\n"));
      else setError(msg);
    } finally {
      setBusy(false);
    }
  };

  const folder = (
    <>
      Its folder, with the shared instructions (<code className="font-mono">CLAUDE.md</code>) and <code className="font-mono">docs/</code>, stays on disk at{" "}
      <code className="font-mono break-all">{project.folderPath}</code>.
    </>
  );

  return (
    <AlertDialog
      open
      onOpenChange={(o) => {
        if (busy) return;
        setError(null);
        onOpenChange(o);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {deleting ? `Delete "${project.title}" and its ${count === 1 ? "task" : `${count} tasks`}?` : `Remove "${project.title}"?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {count ? `It has ${count === 1 ? "a task" : `${count} tasks`}. ` : "It leaves Kuroko's sidebar. "}
            {folder}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {count > 0 && (
          <div className="grid gap-2" role="radiogroup">
            <Choice
              on={how === "keep"}
              onPick={() => setHow("keep")}
              disabled={busy}
              title="Keep the tasks"
              detail="They stay in the sidebar, in no project, with their chats, working copies and branches."
            />
            <Choice
              on={how === "delete"}
              onPick={() => setHow("delete")}
              disabled={busy}
              destructive
              title={count === 1 ? "Delete the task too" : `Delete all ${count} tasks too`}
              detail="Closes their terminals and removes their chats, working copies and branches. Anything pushed stays on GitHub (branches and pull requests)."
            />
          </div>
        )}

        {deleting && (
          <ul className="max-h-36 overflow-y-auto rounded-md border px-3 py-2 text-sm">
            {tasks.map((t) => (
              <li key={t.id} className="flex min-w-0 items-center gap-2 py-0.5">
                <ItemIcon icon={t.icon} color={t.color} className="size-3.5 shrink-0" />
                <span className="min-w-0 truncate">{t.title}</span>
                {t.branch && <code className="ml-auto max-w-[45%] min-w-0 shrink-0 truncate font-mono text-xs text-muted-foreground">{t.branch}</code>}
              </li>
            ))}
          </ul>
        )}

        {deleting && unpushed.length > 0 && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">
            Not pushed, and lost for good if deleted:{" "}
            {unpushed.map((u, i) => (
              <span key={`${u.task}-${u.repo}`}>
                {i > 0 && "; "}
                <strong>{u.task}</strong> ({u.repo}, {u.unpushed} {u.unpushed === 1 ? "commit" : "commits"})
              </span>
            ))}
            . Ask Claude to push first to keep them.
          </p>
        )}
        {deleting && dirty && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-600 dark:text-amber-400">
            Uncommitted changes in <strong>{dirty.join("; ")}</strong>. Deleting now discards them for good.
          </p>
        )}
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            {busy
              ? deleting
                ? "Deleting…"
                : "Removing…"
              : deleting
                ? dirty
                  ? "Discard changes and delete"
                  : `Delete project and ${count === 1 ? "task" : `${count} tasks`}`
                : "Remove project"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Choice({
  on,
  onPick,
  disabled,
  destructive,
  title,
  detail,
}: {
  on: boolean;
  onPick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  title: string;
  detail: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex items-start gap-2.5 rounded-md border px-3 py-2 text-left transition-colors hover:bg-muted/50",
        on && (destructive ? "border-destructive/60 bg-destructive/5" : "border-foreground/40 bg-muted/40"),
      )}
    >
      <span
        className={cn(
          "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
          on && (destructive ? "border-destructive" : "border-foreground"),
        )}
      >
        {on && <span className={cn("size-2 rounded-full", destructive ? "bg-destructive" : "bg-foreground")} />}
      </span>
      <span className="min-w-0">
        <span className={cn("block text-sm font-medium", on && destructive && "text-destructive")}>{title}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </button>
  );
}
