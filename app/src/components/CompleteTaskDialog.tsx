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
import { daemon, errorText } from "@/lib/daemon";
import type { Repo, Task } from "@/types";

const SKIP_KEY = "kuroko.confirmComplete.skip";
const EVENT = "ao:complete-task";

const skipping = () => {
  try {
    return localStorage.getItem(SKIP_KEY) === "1";
  } catch {
    return false;
  }
};

/**
 * Completes a task, asking first when it has copies to free (unless the user said
 * not to ask again). Every Complete button and menu item goes through here.
 */
export function completeTask(task: Task, onError: (m: string) => void) {
  if (!task.repos.some((r) => !r.freed) || skipping()) {
    void daemon.setTaskCompleted(task.id, true).catch((err) => onError(errorText(err)));
    return;
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: task.id }));
}

/** The question, mounted once in the app: completing frees the task's copies straight away. */
export function CompleteTaskDialog({ tasks, repos, onError }: { tasks: Task[]; repos: Repo[]; onError: (m: string) => void }) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [dontAsk, setDontAsk] = useState(false);
  useEffect(() => {
    const onAsk = (e: Event) => {
      setDontAsk(false);
      setTaskId((e as CustomEvent<string>).detail);
    };
    window.addEventListener(EVENT, onAsk);
    return () => window.removeEventListener(EVENT, onAsk);
  }, []);

  const task = tasks.find((t) => t.id === taskId) ?? null;
  if (!task) return null;
  const names = task.repos.filter((r) => !r.freed).map((r) => repos.find((x) => x.id === r.repoId)?.name ?? "a repo");
  const list = names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  const complete = () => {
    if (dontAsk) {
      try {
        localStorage.setItem(SKIP_KEY, "1");
      } catch {
        // asked again next time
      }
    }
    setTaskId(null);
    void daemon.setTaskCompleted(task.id, true).catch((err) => onError(errorText(err)));
  };

  return (
    <AlertDialog open onOpenChange={(o) => !o && setTaskId(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Move "{task.title}" to completed?</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              <p>
                To save space, its {names.length === 1 ? "copy" : "copies"} of <strong className="text-foreground">{list}</strong>{" "}
                {names.length === 1 ? "is" : "are"} freed now: the files are deleted, build output and all.
              </p>
              <p>
                Its branches, chats and notes stay, and <strong className="text-foreground">Reopen</strong> brings the copies back. A copy with changes
                that aren't committed is kept, so nothing is lost. The task itself is deleted a week after completing.
              </p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={dontAsk} onCheckedChange={(v) => setDontAsk(v === true)} />
          Don't ask again
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button onClick={complete} autoFocus>
            Move to completed
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
