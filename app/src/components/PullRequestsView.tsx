import { useCallback, useEffect, useMemo, useState } from "react";
import { GitMerge, GitPullRequest, GitPullRequestDraft, Link2, Loader2, RefreshCw, Search, SquareTerminal, Unlink } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { openSideTab } from "@/lib/sidePanel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { prParts } from "@/components/RepoView";
import { TicketIcon } from "@/components/JiraIcon";
import { PullRequestDetail } from "@/components/side/PullRequestTab";
import { daemon, errorText } from "@/lib/daemon";
import { useJiraStatus } from "@/lib/jira";
import { openExternally } from "@/lib/links";
import { cn } from "@/lib/utils";
import type { MyPullRequest, MyPullRequests, Task, TaskPr, TaskPrAction } from "@/types";

// Your pull requests on GitHub, across every repo: what's waiting on your review, yours, others'
// you're involved in, and yours merged this week. Read through `gh` when the page opens. Picking one
// shows it beside the list (as Issues shows a ticket): checks, reviews, conversation and actions.

/** The pull request picked last (its URL), kept while the app runs. */
let lastPicked: string | null = null;

const GROUPS: { id: MyPullRequest["group"]; title: string }[] = [
  { id: "review", title: "Waiting on your review" },
  { id: "mine", title: "Yours" },
  { id: "involved", title: "You're involved in" },
  { id: "merged", title: "Merged this week" },
];
const GROUP_LABEL: Record<string, string> = { review: "waiting on your review", mine: "yours", involved: "you're involved in", merged: "merged this week" };

/** Kept between visits, so the page shows at once and refreshes behind. */
let cached: MyPullRequests | null = null;

/** A Jira key in the title or branch ("PAY-431 Fix…", "pay-431-fix-…"). */
function ticketKeyOf(pr: MyPullRequest): string | null {
  const m = pr.title.match(/\b([A-Z][A-Z0-9]+-\d+)\b/) ?? pr.branch.match(/(?:^|[/_-])([a-z][a-z0-9]+-\d+)(?=$|[/_-])/i);
  return m ? m[1].toUpperCase() : null;
}

function ago(iso: string): string {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${Math.max(min, 1)}m`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

export function PullRequestsView({ tasks, onOpenTask }: { tasks: Task[]; onOpenTask: (id: string) => void }) {
  const [data, setData] = useState(cached);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [picked, setPickedState] = useState<string | null>(lastPicked);
  const pick = (url: string) => {
    lastPicked = url;
    setPickedState(url);
  };
  const jira = useJiraStatus();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await daemon.myPullRequests();
      cached = r;
      setData(r);
    } catch (err) {
      const text = errorText(err);
      // GitHub gave up (busy, or the search took too long): say so plainly.
      setError(/HTTP 50[234]/.test(text) ? `GitHub didn't answer in time (${text.match(/HTTP 50[234]/)![0]}). Refresh to try again.` : text);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);
  // Pull requests linked to tasks by hand (URL → task id).
  const [links, setLinks] = useState<Record<string, string>>({});
  const loadLinks = useCallback(() => void daemon.prLinks().then(setLinks, () => {}), []);
  useEffect(loadLinks, [loadLinks]);
  const link = (url: string, taskId: string | null) =>
    void daemon
      .linkPr(url, taskId)
      .then(loadLinks)
      .catch((err) => setError(errorText(err)));

  // Tasks by branch: a pull request from a task's branch opens that task.
  const byBranch = useMemo(() => {
    const m = new Map<string, Task>();
    for (const t of tasks) for (const b of t.branches.length ? t.branches : [t.branch]) if (b && !m.has(b)) m.set(b, t);
    return m;
  }, [tasks]);
  /** Its task: linked by hand first (it says so), else by branch. */
  const taskOf = (p: MyPullRequest): { task: Task; manual: boolean } | null => {
    const hand = links[p.url] ? tasks.find((t) => t.id === links[p.url]) : undefined;
    if (hand) return { task: hand, manual: true };
    const b = byBranch.get(p.branch);
    return b ? { task: b, manual: false } : null;
  };

  const q = query.trim().toLowerCase();
  const shown = (data?.prs ?? []).filter((p) => !q || [p.title, p.repo, p.author, p.branch, `#${p.number}`].some((s) => s.toLowerCase().includes(q)));
  // The one picked, else the first shown (as Issues does).
  const current = shown.find((p) => p.url === picked) ?? shown[0] ?? null;
  const site = jira?.connected && jira.site ? (jira.site.startsWith("http") ? jira.site : `https://${jira.site}`).replace(/\/+$/, "") : null;

  if (data && data.gh !== "ready") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center duration-300 animate-in fade-in-0">
        <GitPullRequest className="size-7 text-muted-foreground/60" />
        <p className="text-sm font-medium">{data.gh === "missing" ? "GitHub's gh isn't installed" : "gh isn't signed in to GitHub"}</p>
        <p className="max-w-80 text-xs leading-relaxed text-muted-foreground">
          {data.gh === "missing" ? "Install it (brew install gh), then sign in with gh auth login." : "Run gh auth login in a terminal, then refresh."}
        </p>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          Refresh
        </Button>
      </div>
    );
  }

  const row = (p: MyPullRequest) => {
    const task = taskOf(p)?.task;
    const key = ticketKeyOf(p);
    const parts = prParts(p);
    const Icon = p.state === "merged" ? GitMerge : p.state === "draft" ? GitPullRequestDraft : GitPullRequest;
    return (
      <li key={p.url}>
        <div
          role="button"
          tabIndex={0}
          aria-current={current?.url === p.url ? "true" : undefined}
          onClick={() => pick(p.url)}
          onKeyDown={(e) => e.key === "Enter" && pick(p.url)}
          onDoubleClick={() => openExternally(p.url)}
          title={`Show #${p.number} (double-click: open on GitHub)`}
          className={cn(
            "group flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 hover:bg-muted/60",
            current?.url === p.url && "bg-muted hover:bg-muted",
            p.state === "merged" && current?.url !== p.url && "opacity-70",
          )}
        >
          <Icon className={cn("mt-0.5 size-4 shrink-0", p.state === "merged" ? "text-violet-400" : p.state === "draft" ? "text-muted-foreground" : "text-emerald-400")} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 truncate text-sm">{p.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-muted-foreground tabular-nums">{ago(p.updatedAt)}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
              <span className="font-mono">
                {p.repo} #{p.number}
              </span>
              {p.group !== "mine" && p.group !== "merged" && p.author && <span>by {p.author}</span>}
              {parts.map((x) => (
                <span key={x.label} className={cn("flex items-center gap-0.5", x.className)}>
                  <x.icon className="size-3" />
                  {x.label}
                </span>
              ))}
              {task && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenTask(task.id);
                  }}
                  title={`Open the task "${task.title}"`}
                  className="flex max-w-48 items-center gap-1 rounded-full border px-1.5 py-px hover:bg-muted hover:text-foreground"
                >
                  <SquareTerminal className="size-3 shrink-0" />
                  <span className="truncate">{task.title}</span>
                </button>
              )}
              {key && site && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    openExternally(`${site}/browse/${encodeURIComponent(key)}`);
                  }}
                  title={`Open ${key} in Jira`}
                  className="flex items-center gap-1 rounded-full border px-1.5 py-px font-mono hover:bg-muted hover:text-foreground"
                >
                  <TicketIcon className="size-3" />
                  {key}
                </button>
              )}
            </div>
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <GitPullRequest className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-medium">Pull requests</span>
        <span className="truncate text-xs text-muted-foreground">on GitHub{data ? ` · ${data.prs.filter((p) => p.group !== "merged").length} open` : ""}</span>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button>
      </header>
      {error && <p className="mx-4 mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
      {!error && !!data?.missed?.length && (
        <p className="mx-4 mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
          GitHub didn't answer for {data.missed.map((g) => GROUP_LABEL[g] ?? g).join(", ")}, so those aren't shown. Refresh to try again.
        </p>
      )}
      {!data ? (
        !error && (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading your pull requests…
          </div>
        )
      ) : data.prs.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">No open pull requests of yours, none waiting on you, and nothing merged this week.</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* The list, then the one picked beside it. */}
          <div className="flex w-[42%] max-w-md min-w-72 shrink-0 flex-col border-r">
          <div className="w-full shrink-0 px-3 pt-3 pb-1">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by title, repo, branch or person" className="h-7 pl-7 text-xs" />
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <div className="w-full space-y-4 px-2 pt-2 pb-6">
              {shown.length === 0 && <p className="py-16 text-center text-sm text-muted-foreground">Nothing matches "{query.trim()}".</p>}
              {GROUPS.map((g) => {
                const list = shown.filter((p) => p.group === g.id);
                if (!list.length) return null;
                return (
                  <section key={g.id}>
                    <h3 className={cn("mb-1 px-2 text-[11px] font-medium tracking-wide uppercase", g.id === "review" ? "text-sky-400" : "text-muted-foreground")}>
                      {g.title} · {list.length}
                    </h3>
                    <ul>{list.map(row)}</ul>
                  </section>
                );
              })}
            </div>
          </ScrollArea>
          </div>
          <div className="min-w-0 flex-1">
            {current ? (
              <div className="flex h-full flex-col">
                <PrTaskBar
                  link={taskOf(current)}
                  tasks={tasks}
                  onOpen={(id) => {
                    onOpenTask(id);
                    openSideTab(id, "pr");
                  }}
                  onLink={(id) => link(current.url, id)}
                />
                <div className="min-h-0 flex-1">
                  <PrPane key={current.url} pr={current} onChanged={() => void load()} />
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

/** The picked pull request, read by its repo and number; an action refreshes the list too. */
function PrPane({ pr, onChanged }: { pr: MyPullRequest; onChanged: () => void }) {
  const { repo, number } = pr;
  const load = useCallback(() => daemon.pullRequest(repo, number), [repo, number]);
  const act = useCallback((_p: TaskPr, action: TaskPrAction) => daemon.pullRequestAction(repo, number, action), [repo, number]);
  return <PullRequestDetail cacheKey={`gh:${repo}#${number}`} load={load} act={act} active onChanged={onChanged} empty="GitHub didn't find this pull request." />;
}

/**
 * Above the picked pull request: its task (Open task: the task, its Pull request tab beside the
 * chat), or "Link to a task…" when none is tied to it by branch. A link made by hand can be undone.
 */
function PrTaskBar({ link, tasks, onOpen, onLink }: { link: { task: Task; manual: boolean } | null; tasks: Task[]; onOpen: (id: string) => void; onLink: (id: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const live = tasks.filter((t) => !t.completedAt);
  const shown = live.filter((t) => !q.trim() || [t.title, t.ticketKey ?? "", t.branch].some((x) => x.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 30);
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-5 py-1.5 text-xs">
      {link ? (
        <>
          <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate" title={link.task.title}>
            {link.task.title}
          </span>
          <span className="shrink-0 text-muted-foreground">{link.manual ? "· linked" : "· by its branch"}</span>
          <span className="flex-1" />
          {link.manual && (
            <button onClick={() => onLink(null)} className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Unlink it from this task">
              <Unlink className="size-3" /> Unlink
            </button>
          )}
          <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-xs" onClick={() => onOpen(link.task.id)} title="Open the task, with this pull request beside its chat">
            Open task
          </Button>
        </>
      ) : (
        <>
          <span className="text-muted-foreground">No task for this pull request</span>
          <span className="flex-1" />
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline" className="h-6 shrink-0 px-2 text-xs" disabled={!live.length} title={live.length ? "Tie it to a task: it shows in that task's Pull request tab" : "No open tasks"}>
                <Link2 className="size-3" /> Link to a task…
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 gap-0 p-1 text-xs">
              <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a task" className="mb-1 h-7 text-xs" />
              <div className="max-h-64 overflow-y-auto">
                {shown.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">No task matches.</p>}
                {shown.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      onLink(t.id);
                      setOpen(false);
                    }}
                    className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted"
                  >
                    <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">{t.title}</span>
                    {t.ticketKey && <span className="ml-auto shrink-0 font-mono text-[10px] text-muted-foreground">{t.ticketKey}</span>}
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
        </>
      )}
    </div>
  );
}
