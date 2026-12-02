import { useState } from "react";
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
import type { Project } from "@/types";

/** Asks before removing a project (only an empty one can be removed). */
export function RemoveProjectDialog({
  project,
  onOpenChange,
  onRemoved,
}: {
  project: Project | null;
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!project) return null;

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await daemon.removeProject(project.id);
      onOpenChange(false);
      onRemoved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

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
          <AlertDialogTitle>Remove "{project.title}"?</AlertDialogTitle>
          <AlertDialogDescription>
            It leaves Kuroko's sidebar. Its folder, with the shared instructions (<code className="font-mono">CLAUDE.md</code>) and{" "}
            <code className="font-mono">docs/</code>, stays on disk at <code className="font-mono break-all">{project.folderPath}</code>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button variant="destructive" onClick={remove} disabled={busy}>
            Remove project
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
