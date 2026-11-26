import { Checkbox } from "@/components/ui/checkbox";
import type { Repo } from "@/types";

/** A scrollable list of repos with checkboxes, used in the task and project dialogs. */
export function RepoChecklist({
  repos,
  selected,
  onChange,
}: {
  repos: Repo[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onChange(next);
  };

  if (repos.length === 0) {
    return <p className="rounded-md border px-3 py-2 text-sm text-muted-foreground">No repos added yet.</p>;
  }

  return (
    <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
      {repos.map((repo) => (
        <label key={repo.id} className="flex cursor-pointer items-center gap-2.5 rounded px-1.5 py-1 hover:bg-muted">
          <Checkbox checked={selected.has(repo.id)} onCheckedChange={(v) => toggle(repo.id, v === true)} />
          <span className="shrink-0 text-sm whitespace-nowrap">{repo.name}</span>
          <span className="ml-auto min-w-0 truncate font-mono text-[11px] text-muted-foreground">{repo.repoPath}</span>
        </label>
      ))}
    </div>
  );
}
