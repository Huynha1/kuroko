import { useEffect, useState } from "react";
import { Check, ChevronRight, CircleDot, FolderGit2, GitBranch, GitMerge, GitPullRequest, GitPullRequestDraft, Plus, Trash2, X } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { siGithub } from "simple-icons";
import { Button } from "@/components/ui/button";
import { EditorButton } from "@/components/EditorButton";
import { ScrollArea } from "@/components/ui/scroll-area";
import { StatusDot } from "@/components/StatusBadge";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { Repo, RepoInfo, RepoPullRequest, Task } from "@/types";

interface Props {
  repo: Repo;
  tasks: Task[];
  onOpenTask: (id: string) => void;
  onNewTask: () => void;
  onRemoved: () => void;
  onError: (message: string) => void;
}

export function RepoView({ repo, tasks, onOpenTask, onNewTask, onRemoved, onError }: Props) {
  const [info, setInfo] = useState<RepoInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const repoTasks = tasks.filter((t) => t.repos.some((r) => r.repoId === repo.id));

  useEffect(() => {
    setInfo(null);
    setInfoError(null);
    daemon.repoInfo(repo.id).then(setInfo).catch((err) => setInfoError(errorText(err)));
  }, [repo.id, tasks]);

  // Your pull requests here (read once when the page opens: gh asks GitHub, so not on every update).
  // A task's own show on its row; the rest (opened by hand) in their own list.
  const [prs, setPrs] = useState<RepoPullRequest[] | null>(null);
  useEffect(() => {
    let live = true;
    setPrs(null);
    daemon
      .repoPullRequests(repo.id)
      .then((r) => live && setPrs(r.prs))
      .catch(() => live && setPrs([]));
    return () => {
      live = false;
    };
  }, [repo.id]);
  const prsOf = (t: Task) => (prs ?? []).filter((p) => (t.branches.length ? t.branches : [t.branch]).includes(p.branch));
  const otherPrs = (prs ?? []).filter((p) => !repoTasks.some((t) => prsOf(t).includes(p)));
  const openUrlSafe = (url: string) => void openUrl(url).catch((err) => onError(errorText(err)));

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
                    {/* A div, not a button: its pull request badges are buttons of their own. */}
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenTask(t.id)}
                      onKeyDown={(e) => e.key === "Enter" && onOpenTask(t.id)}
                      className="flex w-full cursor-default items-center gap-3 px-4 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:bg-muted/50"
                    >
                      <StatusDot status={t.status} />
                      <span className="min-w-0 flex-1 truncate">{t.title}</span>
                      {prsOf(t).map((p) => (
                        <PrBadge key={p.number} pr={p} onOpen={() => openUrlSafe(p.url)} />
                      ))}
                      <span className="max-w-[35%] shrink-0 truncate font-mono text-[11px] text-muted-foreground" title={t.branch || "No changes yet, so no branch yet"}>
                        {t.branch || "no branch yet"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Only when there are some: most pull requests come from tasks, and show on their rows above. */}
          {otherPrs.length > 0 && <OtherPrs prs={otherPrs} onOpen={openUrlSafe} />}
        </div>
      </ScrollArea>
    </div>
  );
}

/** What a pull request is waiting on, in a word or two, with its colour. */
export function prParts(pr: RepoPullRequest): { label: string; className: string; icon: typeof Check }[] {
  if (pr.state === "merged") return [{ label: "Merged", className: "text-violet-400", icon: GitMerge }];
  const parts: { label: string; className: string; icon: typeof Check }[] = [];
  if (pr.state === "draft") parts.push({ label: "Draft", className: "text-muted-foreground", icon: GitPullRequestDraft });
  if (pr.checks === "fail") parts.push({ label: "Checks failing", className: "text-red-400", icon: X });
  else if (pr.checks === "pending") parts.push({ label: "Checks running", className: "text-amber-400", icon: CircleDot });
  if (pr.state !== "draft") {
    if (pr.review === "changes") parts.push({ label: "Changes requested", className: "text-amber-400", icon: CircleDot });
    else if (pr.review === "approved") parts.push({ label: "Approved", className: "text-emerald-400", icon: Check });
    else if (pr.review === "waiting") parts.push({ label: "Awaiting review", className: "text-muted-foreground", icon: CircleDot });
    else if (pr.checks === "pass") parts.push({ label: "Checks pass", className: "text-emerald-400", icon: Check });
  }
  return parts;
}

function prTip(pr: RepoPullRequest): string {
  const checks = pr.checks === "fail" ? "checks failing" : pr.checks === "pending" ? "checks running" : pr.checks === "pass" ? "checks pass" : null;
  const review = pr.review === "approved" ? "approved" : pr.review === "changes" ? "changes requested" : pr.review === "waiting" ? "awaiting review" : null;
  const what = pr.state === "merged" ? `merged ${new Date(pr.mergedAt ?? "").toLocaleDateString()}` : [pr.state === "draft" ? "draft" : null, review, checks].filter(Boolean).join(", ");
  return `#${pr.number} ${pr.title}${what ? ` (${what})` : ""}. Open on GitHub`;
}

/** A task's pull request on its row: its number and what it's waiting on. Opens it on GitHub. */
function PrBadge({ pr, onOpen }: { pr: RepoPullRequest; onOpen: () => void }) {
  const parts = prParts(pr);
  return (
    <button
      title={prTip(pr)}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className="flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] whitespace-nowrap duration-200 animate-in fade-in-0 hover:bg-muted"
    >
      <GitPullRequest className={cn("size-3", pr.state === "merged" ? "text-violet-400" : "text-muted-foreground")} />
      <span className="tabular-nums">#{pr.number}</span>
      {parts.map((p) => (
        <span key={p.label} className={cn("flex items-center gap-0.5", p.className)}>
          <p.icon className="size-3" />
          {p.label}
        </span>
      ))}
    </button>
  );
}

/** Your pull requests no task made (opened by hand): open ones, and merged this week folded away. */
function OtherPrs({ prs, onOpen }: { prs: RepoPullRequest[]; onOpen: (url: string) => void }) {
  const open = prs.filter((p) => p.state !== "merged");
  const merged = prs.filter((p) => p.state === "merged");
  const [showMerged, setShowMerged] = useState(false);
  const row = (p: RepoPullRequest) => (
    <li key={p.number}>
      <button onClick={() => onOpen(p.url)} title={prTip(p)} className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted/50">
        {p.state === "merged" ? <GitMerge className="size-3.5 shrink-0 text-violet-400" /> : p.state === "draft" ? <GitPullRequestDraft className="size-3.5 shrink-0 text-muted-foreground" /> : <GitPullRequest className="size-3.5 shrink-0 text-emerald-400" />}
        <span className="min-w-0 flex-1 truncate">
          {p.title} <span className="text-muted-foreground tabular-nums">#{p.number}</span>
        </span>
        {p.state !== "merged" &&
          prParts(p).map((part) => (
            <span key={part.label} className={cn("flex shrink-0 items-center gap-0.5 text-[11px]", part.className)}>
              <part.icon className="size-3" />
              {part.label}
            </span>
          ))}
        <span className="max-w-[30%] shrink-0 truncate font-mono text-[11px] text-muted-foreground">{p.branch}</span>
      </button>
    </li>
  );
  return (
    <div className="rounded-lg border duration-200 animate-in fade-in-0">
      <div className="border-b px-4 py-2 text-sm font-medium" title="Your pull requests here that no task made">
        Other pull requests <span className="text-muted-foreground">· {open.length}</span>
      </div>
      {open.length > 0 && <ul className="divide-y">{open.map(row)}</ul>}
      {merged.length > 0 && (
        <>
          <button
            onClick={() => setShowMerged((v) => !v)}
            className={cn("flex w-full items-center gap-1.5 px-4 py-2 text-left text-xs text-muted-foreground hover:text-foreground", open.length > 0 && "border-t")}
          >
            <ChevronRight className={cn("size-3 transition-transform duration-200", showMerged && "rotate-90")} />
            Merged this week · {merged.length}
          </button>
          {showMerged && <ul className="divide-y border-t duration-200 animate-in fade-in-0 slide-in-from-top-1">{merged.map(row)}</ul>}
        </>
      )}
    </div>
  );
}
