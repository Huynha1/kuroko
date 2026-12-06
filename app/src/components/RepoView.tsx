import { useEffect, useState } from "react";
import { FolderGit2, GitBranch, Plus, Trash2 } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { siGithub } from "simple-icons";
import { Button } from "@/components/ui/button";
import { EditorButton } from "@/components/EditorButton";
import { ScrollArea } from "@/components/ui/scroll-area";
import { StatusDot } from "@/components/StatusBadge";
import { daemon, errorText } from "@/lib/daemon";
import type { Repo, RepoInfo, Task } from "@/types";

interface Props {
  repo: Repo;
  tasks: Task[];
  onOpenTask: (id: string) => void;
  onNewTask: () => void;
  onRemoved: () => void;
  onError: (message: string) => void;
}

// Phase 5 adds fetch/pull, per-branch diffs, push and PRs here.
export function RepoView({ repo, tasks, onOpenTask, onNewTask, onRemoved, onError }: Props) {
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const repoTasks = tasks.filter((t) => t.repos.some((r) => r.repoId === repo.id));

  useEffect(() => {
    setInfo(null);
    setInfoError(null);
    daemon.repoInfo(repo.id).then(setInfo).catch((err) => setInfoError(errorText(err)));
  }, [repo.id, tasks]);

  const remove = async () => {
    try {
      await daemon.removeRepo(repo.id);
      onRemoved();
    } catch (err) {
      onError(errorText(err));
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <FolderGit2 className="size-4 text-muted-foreground" />
        <h1 className="truncate text-sm font-medium">{repo.name}</h1>
        <span className="truncate font-mono text-xs text-muted-foreground">{repo.repoPath}</span>
        <div className="flex-1" />
        <EditorButton open={() => daemon.openRepoInEditor(repo.id)} label="Open in VS Code" title="Open the repo in VS Code" />
        <Button size="sm" className="h-7 shrink-0 gap-1.5 text-xs" onClick={onNewTask}>
          <Plus className="size-3.5" /> New task
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          onClick={remove}
          disabled={repoTasks.length > 0}
          title={repoTasks.length ? "Remove its tasks first" : "Remove from the app (the repo itself is untouched)"}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </header>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-3xl space-y-4 p-6">
          {/* What the repo is, in a line or two. */}
          {info?.description && (
            <p className="px-1 text-sm leading-relaxed text-foreground/90 duration-200 animate-in fade-in-0">
              {info.description}
              <span className="ml-2 text-xs text-muted-foreground">
                {info.descriptionFrom === "github" ? "· from GitHub" : info.descriptionFrom === "package" ? "· from package.json" : "· from the README"}
              </span>
            </p>
          )}
          <div className="rounded-lg border bg-muted/30 p-4 text-sm">
            {infoError ? (
              <p className="text-destructive">{infoError}</p>
            ) : !info ? (
              <p className="text-muted-foreground">Loading…</p>
            ) : (
              <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-1.5">
                <dt className="text-muted-foreground">Checked out</dt>
                <dd className="flex items-center gap-1.5 font-mono text-xs leading-5">
                  <GitBranch className="size-3" /> {info.branch}
                </dd>
                <dt className="text-muted-foreground">Uncommitted</dt>
                <dd className="text-xs leading-5">
                  {info.changedFiles === 0 ? "Clean" : `${info.changedFiles} changed file${info.changedFiles === 1 ? "" : "s"}`}
                </dd>
                <dt className="text-muted-foreground">Last commit</dt>
                <dd className="truncate font-mono text-xs leading-5" title={info.lastCommit}>{info.lastCommit}</dd>
                {info.webUrl && (
                  <>
                    <dt className="text-muted-foreground">GitHub</dt>
                    <dd className="min-w-0 text-xs leading-5">
                      <button
                        title={`Open ${info.webUrl}`}
                        onClick={() => void openUrl(info.webUrl!).catch((err) => onError(errorText(err)))}
                        className="inline-flex max-w-full items-center gap-1.5 text-sky-400 hover:underline"
                      >
                        <svg viewBox="0 0 24 24" className="size-3 shrink-0 fill-current" aria-hidden>
                          <path d={siGithub.path} />
                        </svg>
                        <span className="truncate">{info.webUrl.replace(/^https:\/\/github\.com\//, "")}</span>
                      </button>
                    </dd>
                  </>
                )}
              </dl>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              This is your own checkout: tasks never change it. Each task works on its own copy, started from the latest main on GitHub.
            </p>
          </div>

          <div className="rounded-lg border">
            <div className="border-b px-4 py-2 text-sm font-medium">
              Tasks using this repo <span className="text-muted-foreground">· {repoTasks.length}</span>
            </div>
            {repoTasks.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="divide-y">
                {repoTasks.map((t) => (
                  <li key={t.id}>
                    <button
                      onClick={() => onOpenTask(t.id)}
                      className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted/50"
                    >
                      <StatusDot status={t.status} />
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      <span className="max-w-[45%] shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={t.branch || "No changes yet, so no branch yet"}>
                        {t.branch || "no branch yet"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

        </div>
      </ScrollArea>
    </div>
  );
}
