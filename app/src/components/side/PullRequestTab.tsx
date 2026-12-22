import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  CircleDot,
  CircleSlash,
  GitMerge,
  Hand,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Markdown } from "@/components/chat/Markdown";
import { daemon, errorText } from "@/lib/daemon";
import { useOpenLink } from "@/lib/links";
import { openSideTab } from "@/lib/sidePanel";
import { formatWhen } from "@/lib/duration";
import { cn } from "@/lib/utils";
import type { MergeState, TaskPr, TaskPrAction, TaskPrCheck, TaskPullRequests } from "@/types";

// The task's pull request in the side panel: its description, checks, reviews and conversation,
// and what you can do to it. Read through `gh` when the tab opens, after each action, and on refresh.

/** Kept per task between visits, so the tab shows at once and refreshes behind. */
const cache = new Map<string, TaskPullRequests>();
const commentDrafts = new Map<string, string>();
const MERGE_KEY = "kuroko.pr.mergeMethod";

type Method = "squash" | "merge" | "rebase";
const METHODS: { id: Method; label: string; hint: string }[] = [
  { id: "squash", label: "Squash and merge", hint: "One commit on the base branch" },
  { id: "merge", label: "Merge commit", hint: "Every commit, plus a merge commit" },
  { id: "rebase", label: "Rebase and merge", hint: "Every commit, replayed on the base" },
];

const STATE_ICON = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed };
const STATE_COLOR = { open: "text-emerald-400", draft: "text-muted-foreground", merged: "text-violet-400", closed: "text-red-400" };
const STATE_LABEL = { open: "Open", draft: "Draft", merged: "Merged", closed: "Closed" };

export function PullRequestTab({ taskId, active, onChanged }: { taskId: string; active: boolean; onChanged?: () => void }) {
  const load = useCallback(() => daemon.taskPullRequests(taskId), [taskId]);
  const act = useCallback((pr: TaskPr, action: TaskPrAction) => daemon.taskPullRequestAction(taskId, pr.repoId, pr.number, action), [taskId]);
  return <PullRequestDetail cacheKey={taskId} load={load} act={act} active={active} onChanged={onChanged} empty="This task's branch has no pull request yet." />;
}

/**
 * A pull request: title, state, actions, standing, checks, reviewers, description and conversation.
 * The task's Pull request tab and the Pull requests page both show it; `load` and `act` say where
 * it comes from (a task's branch, or a repo and number). `load` and `act` must keep their identity.
 */
export function PullRequestDetail({
  cacheKey,
  load: loader,
  act: actor,
  active,
  onChanged,
  empty,
}: {
  cacheKey: string;
  load: () => Promise<TaskPullRequests>;
  act: (pr: TaskPr, action: TaskPrAction) => Promise<void>;
  active: boolean;
  onChanged?: () => void;
  empty: string;
}) {
  const [data, setData] = useState<TaskPullRequests | null>(() => cache.get(cacheKey) ?? null);
  // In the side panel: GitHub opens in its browser; on the Pull requests page, in your web browser.
  const openLink = useOpenLink();
  // The one shown, by its address (a task can have two in one repo: one by branch, one linked by hand).
  const [shownUrl, setShownUrl] = useState<string | null>(() => wanted.get(cacheKey) ?? null);
  useEffect(() => {
    const show = (e: Event) => {
      const d = (e as CustomEvent<ShowPr>).detail;
      if (d.taskId === cacheKey) setShownUrl(d.url);
    };
    window.addEventListener(SHOW_PR, show);
    return () => window.removeEventListener(SHOW_PR, show);
  }, [cacheKey]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<TaskPrAction["kind"] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await loader();
      cache.set(cacheKey, r);
      setData(r);
      setError(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  }, [cacheKey, loader]);
  // Another pull request picked: show its last read (if any) at once, not the previous one's.
  useEffect(() => {
    setData(cache.get(cacheKey) ?? null);
    setError(null);
  }, [cacheKey]);
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const pr = data?.prs.find((p) => p.url === shownUrl) ?? data?.prs[0] ?? null;

  const act = async (action: TaskPrAction): Promise<boolean> => {
    if (!pr || busy) return false;
    setBusy(action.kind);
    setError(null);
    try {
      await actor(pr, action);
      await load();
      onChanged?.();
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (!data) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        {error ? <span className="px-6 text-center text-destructive">{error}</span> : <><Loader2 className="size-4 animate-spin" /> Reading the pull request…</>}
      </div>
    );
  }
  if (data.gh !== "ready") {
    return (
      <p className="p-6 text-center text-sm leading-relaxed text-muted-foreground">
        {data.gh === "missing" ? "GitHub's gh isn't installed: brew install gh, then gh auth login." : "gh isn't signed in to GitHub: run gh auth login, then refresh."}
      </p>
    );
  }
  if (!pr) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <GitPullRequest className="size-6 text-muted-foreground/60" />
        <p className="text-sm text-muted-foreground">{empty}</p>
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} /> Refresh
        </Button>
      </div>
    );
  }

  const Icon = STATE_ICON[pr.state];
  const live = pr.state === "open" || pr.state === "draft";
  // What "Re-run" can do: failed or cancelled GitHub Actions jobs (not ones waiting for approval).
  const failed = pr.checks.filter((c) => (c.state === "fail" || c.state === "cancelled") && c.actions).length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl px-5 py-4">
        {data.prs.length > 1 && (
          <div className="mb-3 flex flex-wrap gap-1">
            {data.prs.map((p) => (
              <button
                key={p.url}
                onClick={() => {
                  wanted.set(cacheKey, p.url);
                  setShownUrl(p.url);
                }}
                className={cn("rounded-md px-2 py-0.5 text-xs", p.url === pr.url ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60")}
              >
                {p.repoName} #{p.number}
              </button>
            ))}
          </div>
        )}

        {/* Title and where it goes. */}
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-base leading-snug font-semibold">
            {pr.title} <span className="font-normal text-muted-foreground">#{pr.number}</span>
          </h2>
          <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </Button>
          <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2" onClick={() => openLink(pr.url)} title="Open on GitHub" aria-label="Open on GitHub">
            <ArrowUpRight className="size-3.5" />
          </Button>
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className={cn("flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium", STATE_COLOR[pr.state])}>
            <Icon className="size-3.5" /> {STATE_LABEL[pr.state]}
          </span>
          <span className="font-mono">
            {pr.branch} → {pr.base}
          </span>
          <span className="tabular-nums">
            <span className="text-emerald-400">+{pr.additions}</span> <span className="text-red-400">−{pr.deletions}</span> · {pr.changedFiles} file{pr.changedFiles === 1 ? "" : "s"}
          </span>
        </div>

        {/* What you can do. */}
        {live ? (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {pr.state === "draft" ? (
              <Button size="sm" className="h-7 text-xs" onClick={() => void act({ kind: "ready" })} disabled={!!busy}>
                {busy === "ready" ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3.5" />} Ready for review
              </Button>
            ) : (
              <MergeButton pr={pr} busy={busy} onMerge={(method, auto) => act({ kind: "merge", method, auto })} onCancelAuto={() => act({ kind: "cancelAutoMerge" })} />
            )}
            {pr.state === "open" && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void act({ kind: "draft" })} disabled={!!busy}>
                {busy === "draft" ? <Loader2 className="size-3 animate-spin" /> : <GitPullRequestDraft className="size-3.5" />} Mark as draft
              </Button>
            )}
            {pr.behind && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void act({ kind: "updateBranch" })} disabled={!!busy} title={`Replay this branch on the latest ${pr.base}, on GitHub. Checks run again, and some repos ask for approval again.`}>
                {busy === "updateBranch" ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3.5" />} Rebase branch
              </Button>
            )}
            <MoreMenu pr={pr} busy={!!busy} failed={failed} onAct={act} />
          </div>
        ) : (
          pr.state === "closed" && (
            <div className="mt-3">
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void act({ kind: "reopen" })} disabled={!!busy}>
                {busy === "reopen" ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3.5" />} Reopen
              </Button>
            </div>
          )
        )}
        {error && <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}

        {/* Where it stands: review, conflicts, auto-merge. */}
        {live && <Standing pr={pr} />}

        <Checks checks={pr.checks} failed={failed} busy={busy === "rerun"} onRerun={() => void act({ kind: "rerun" })} live={live} requiredKnown={pr.requiredKnown} mergeState={pr.mergeState} />
        <Reviewers pr={pr} busy={busy === "reviewers"} live={live} onAdd={(who) => act({ kind: "reviewers", reviewers: who })} />

        <section className="mt-6">
          <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Description</h3>
          {pr.body.trim() ? (
            <Markdown text={pr.body} drafts={false} html className="[&>:first-child]:mt-0 [&>:last-child]:mb-0" />
          ) : (
            <p className="text-sm text-muted-foreground">No description.</p>
          )}
        </section>

        <Conversation pr={pr} taskId={cacheKey} busy={busy === "comment"} onComment={(body) => act({ kind: "comment", body })} />
      </div>
    </div>
  );
}

/** Merging is open (GitHub's verdict): every required check and review is through. */
export const canMerge = (s: MergeState | undefined) => s === "clean" || s === "unstable" || s === "hooks";

/** GitHub's verdict on merging, as the first line of where it stands. */
function mergeLine(pr: TaskPr): { icon: typeof Check; text: string; className: string } | null {
  switch (pr.mergeState) {
    case "clean":
    case "hooks":
      return { icon: Check, text: "Ready to merge", className: "text-emerald-400" };
    case "unstable":
      return { icon: Check, text: "Ready to merge: some optional checks haven't passed", className: "text-emerald-400" };
    case "blocked": {
      const req = pr.checks.filter((c) => c.required);
      const why =
        req.some((c) => c.state === "fail") ? "a required check failed"
        : req.some((c) => c.state === "pending" || c.state === "blocked") ? "required checks aren't through yet"
        : pr.review !== "approved" ? "it needs an approving review"
        : "the repo's rules aren't met yet";
      return { icon: X, text: `Can't merge yet: ${why}`, className: req.some((c) => c.state === "fail") ? "text-red-400" : "text-amber-400" };
    }
    case "draft":
      return { icon: GitPullRequestDraft, text: "Draft: mark it ready for review to merge", className: "text-muted-foreground" };
    default:
      return null; // behind and conflicts have their own lines below; unknown: GitHub is still working it out
  }
}

function Standing({ pr }: { pr: TaskPr }) {
  const items: { icon: typeof Check; text: string; className: string }[] = [];
  const merge = mergeLine(pr);
  if (merge) items.push(merge);
  if (pr.mergeable === "conflicts") items.push({ icon: X, text: `Conflicts with ${pr.base}: resolve them in the task (ask the agent) and push`, className: "text-red-400" });
  if (pr.behind) items.push({ icon: CircleDot, text: `${pr.base} has moved on: rebase the branch before merging`, className: "text-amber-400" });
  if (pr.review === "approved") items.push({ icon: Check, text: "Approved", className: "text-emerald-400" });
  else if (pr.review === "changes") items.push({ icon: CircleDot, text: "Changes requested", className: "text-amber-400" });
  else if (pr.review === "waiting" && pr.state === "open") items.push({ icon: CircleDashed, text: "Waiting for a review", className: "text-muted-foreground" });
  if (pr.autoMerge) items.push({ icon: GitMerge, text: "Merges on its own once checks and reviews pass", className: "text-violet-400" });
  if (!items.length) return null;
  return (
    <ul className="mt-3 space-y-1 text-xs">
      {items.map((i) => (
        <li key={i.text} className={cn("flex items-center gap-1.5", i.className)}>
          <i.icon className="size-3.5 shrink-0" /> {i.text}
        </li>
      ))}
    </ul>
  );
}

function MergeButton({ pr, busy, onMerge, onCancelAuto }: { pr: TaskPr; busy: TaskPrAction["kind"] | null; onMerge: (m: Method, auto: boolean) => Promise<boolean>; onCancelAuto: () => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [method, setMethodState] = useState<Method>(() => {
    try {
      const v = localStorage.getItem(MERGE_KEY);
      return v === "merge" || v === "rebase" ? v : "squash";
    } catch {
      return "squash";
    }
  });
  const setMethod = (m: Method) => {
    setMethodState(m);
    try {
      localStorage.setItem(MERGE_KEY, m);
    } catch {}
  };
  if (pr.autoMerge) {
    return (
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void onCancelAuto()} disabled={!!busy}>
        {busy === "cancelAutoMerge" ? <Loader2 className="size-3 animate-spin" /> : <X className="size-3.5" />} Cancel auto-merge
      </Button>
    );
  }
  // GitHub's verdict when it has one (optional checks don't hold a merge up); else a guess from the checks.
  const ready =
    pr.mergeState && pr.mergeState !== "unknown"
      ? canMerge(pr.mergeState)
      : pr.mergeable !== "conflicts" && pr.checks.every((c) => c.state !== "fail" && c.state !== "pending" && c.state !== "blocked") && pr.review !== "changes";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {/* As GitHub shows it: "Merge" (purple) once it can merge; "Merge when ready" while it's waiting on checks or reviews. */}
        <Button
          size="sm"
          variant={ready ? "default" : "outline"}
          className={cn("h-7 text-xs", ready && "bg-violet-600 text-white hover:bg-violet-500")}
          disabled={!!busy || pr.mergeable === "conflicts"}
          title={ready ? "Merge it (pick how)" : "GitHub can't merge it yet: merge it on its own once checks and reviews pass"}
        >
          {busy === "merge" ? <Loader2 className="size-3 animate-spin" /> : <GitMerge className="size-3.5" />} {ready ? "Merge…" : "Merge when ready…"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2">
        <p className="px-1 pb-2 text-xs text-muted-foreground">
          Merge #{pr.number} into <span className="font-mono">{pr.base}</span>
        </p>
        <div className="space-y-0.5">
          {METHODS.map((m) => (
            <button key={m.id} onClick={() => setMethod(m.id)} className={cn("flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted", method === m.id && "bg-muted")}>
              <span className={cn("mt-1 size-2.5 shrink-0 rounded-full border", method === m.id && "border-violet-400 bg-violet-400")} />
              <span>
                <span className="block text-sm">{m.label}</span>
                <span className="block text-[11px] text-muted-foreground">{m.hint}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-col gap-1.5 border-t pt-2">
          {ready ? (
            <>
              <Button size="sm" className="h-7 bg-violet-600 text-xs text-white hover:bg-violet-500" onClick={() => void onMerge(method, false).then((ok) => ok && setOpen(false))} disabled={!!busy}>
                Confirm {METHODS.find((m) => m.id === method)!.label.toLowerCase()}
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void onMerge(method, true).then((ok) => ok && setOpen(false))} disabled={!!busy} title="GitHub merges it once checks and reviews pass (the repo must allow auto-merge)">
                Merge when ready
              </Button>
            </>
          ) : (
            <>
              {/* Not mergeable yet: merging when ready comes first, as on GitHub. */}
              <p className="px-1 text-[11px] leading-snug text-amber-400">Checks or reviews aren't all through yet. GitHub merges it on its own once they are (the repo must allow auto-merge).</p>
              <Button size="sm" className="h-7 bg-violet-600 text-xs text-white hover:bg-violet-500" onClick={() => void onMerge(method, true).then((ok) => ok && setOpen(false))} disabled={!!busy}>
                Merge when ready
              </Button>
              <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => void onMerge(method, false).then((ok) => ok && setOpen(false))} disabled={!!busy} title="Try merging now: the repo's rules may refuse it">
                Try to merge now
              </Button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MoreMenu({ pr, busy, failed, onAct }: { pr: TaskPr; busy: boolean; failed: number; onAct: (a: TaskPrAction) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const item = "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50";
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="ghost" className="h-7 px-2" disabled={busy} title="More" aria-label="More actions">
            <MoreHorizontal className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-1">
          <button className={item} disabled={!failed} onClick={() => (setOpen(false), void onAct({ kind: "rerun" }))}>
            <RotateCcw className="size-3.5" /> Re-run failed checks
          </button>
          <button className={item} onClick={() => (setOpen(false), void onAct({ kind: "updateBranch" }))}>
            <RefreshCw className="size-3.5" /> Rebase branch on {pr.base}
          </button>
          <button className={item} onClick={() => (setOpen(false), navigator.clipboard.writeText(pr.url).catch(() => {}))}>
            <ArrowUpRight className="size-3.5" /> Copy link
          </button>
          <div className="my-1 h-px bg-border" />
          <button className={cn(item, "text-red-400")} onClick={() => (setOpen(false), setClosing(true))}>
            <GitPullRequestClosed className="size-3.5" /> Close pull request…
          </button>
        </PopoverContent>
      </Popover>
      <AlertDialog open={closing} onOpenChange={setClosing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Close #{pr.number} without merging?</AlertDialogTitle>
            <AlertDialogDescription>The branch and its commits stay; you can reopen it from this tab or on GitHub.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button variant="destructive" onClick={() => (setClosing(false), void onAct({ kind: "close" }))} autoFocus>
              Close pull request
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

const CHECK_ICON: Record<TaskPrCheck["state"], { icon: typeof Check; className: string }> = {
  pass: { icon: Check, className: "text-emerald-400" },
  fail: { icon: X, className: "text-red-400" },
  pending: { icon: CircleDot, className: "text-amber-400" },
  skipped: { icon: CircleDashed, className: "text-muted-foreground" },
  blocked: { icon: Hand, className: "text-amber-400" },
  cancelled: { icon: CircleSlash, className: "text-muted-foreground" },
};

/** Failures first, then ones waiting for a person, running, cancelled, passed, skipped. */
const CHECK_ORDER: Record<TaskPrCheck["state"], number> = { fail: 0, blocked: 1, pending: 2, cancelled: 3, pass: 4, skipped: 5 };

/** Whether the Checks list was left open (kept while the app runs). */
let checksOpen = false;
/** Asks a Pull request tab that's already showing: { taskId, url, checks }. */
const SHOW_PR = "ao:show-pull-request";
type ShowPr = { taskId: string; url: string; checks: boolean };
/** The pull request each task's tab should show, when it has several (one per repo). */
const wanted = new Map<string, string>();

/** The task's Pull request tab at this pull request; `checks`: with its Checks list open. */
export function openPullRequest(taskId: string, url: string, { checks = false } = {}) {
  wanted.set(taskId, url);
  if (checks) checksOpen = true;
  openSideTab(taskId, "pr");
  window.dispatchEvent(new CustomEvent<ShowPr>(SHOW_PR, { detail: { taskId, url, checks } }));
}

/**
 * Checks, folded to one line by default (counts, and any failing ones under it). Opened, the whole
 * list (failing first) sits in a box of its own height that scrolls, so a long list doesn't push the
 * rest of the pull request down.
 */
function Checks({
  checks,
  failed,
  busy,
  onRerun,
  live,
  requiredKnown = false,
  mergeState,
}: {
  checks: TaskPrCheck[];
  failed: number;
  busy: boolean;
  onRerun: () => void;
  live: boolean;
  /** Which checks the repo requires is known: the summary goes by those. */
  requiredKnown?: boolean;
  mergeState?: MergeState;
}) {
  const [open, setOpenState] = useState(checksOpen);
  // The git bar's CI status clicked while this is already showing.
  useEffect(() => {
    const show = (e: Event) => (e as CustomEvent<ShowPr>).detail.checks && setOpenState(true);
    window.addEventListener(SHOW_PR, show);
    return () => window.removeEventListener(SHOW_PR, show);
  }, []);
  const openLink = useOpenLink();
  // The open list's scroll: faded edges (and a "more below" line) say there's more to scroll to.
  const list = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const measure = useCallback(() => {
    const el = list.current;
    if (!el) return setEdges({ top: false, bottom: false });
    const next = { top: el.scrollTop > 2, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 2 };
    setEdges((was) => (was.top === next.top && was.bottom === next.bottom ? was : next));
  }, []);
  useLayoutEffect(measure, [measure, open, checks.length]);
  // The folded height: down to the bottom of the last row shown folded.
  const [previewHeight, setPreviewHeight] = useState(0);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const rows = el.children;
    const n = Math.min(rows.length, previewCount.current);
    const last = rows[n - 1] as HTMLElement | undefined;
    setPreviewHeight(last ? last.offsetTop + last.offsetHeight : 0);
  });
  const previewCount = useRef(4);
  if (!checks.length) return null;
  const setOpen = (v: boolean) => {
    checksOpen = v;
    setOpenState(v);
  };
  // By state (failures first), required ones first within each.
  const sorted = [...checks].sort((a, b) => CHECK_ORDER[a.state] - CHECK_ORDER[b.state] || Number(!!b.required) - Number(!!a.required));
  const count = (st: TaskPrCheck["state"]) => checks.filter((c) => c.state === st).length;
  const passed = count("pass");
  const skipped = count("skipped");
  const pending = count("pending");
  const failing = count("fail");
  const blocked = count("blocked");
  const cancelled = count("cancelled");
  // The summary goes by what holds a merge up. Required checks known: by those (red: one failed;
  // amber: some not through; green: all passed), optional ones counted apart, in grey. A repo that
  // requires none: grey (no check holds it up). Not known: by GitHub's verdict, else every check.
  const required = requiredKnown ? checks.filter((c) => c.required) : [];
  const reqPassed = required.filter((c) => c.state === "pass" || c.state === "skipped").length;
  const optionalNotPassing = requiredKnown ? checks.filter((c) => !c.required && c.state !== "pass" && c.state !== "skipped").length : 0;
  const allThrough = passed + skipped === checks.length;
  const tone = !live
    ? "text-muted-foreground"
    : requiredKnown
      ? !required.length
        ? "text-muted-foreground"
        : required.some((c) => c.state === "fail") ? "text-red-400" : reqPassed === required.length ? "text-emerald-400" : "text-amber-400"
      : canMerge(mergeState) ? (allThrough ? "text-emerald-400" : "text-muted-foreground")
        : failing ? "text-red-400" : allThrough ? "text-emerald-400" : "text-amber-400";
  // Folded: the first few (failures and ones waiting for approval first, all of those however many),
  // then a line to show the rest. Opened: every check, in a box that scrolls.
  const attention = sorted.filter((c) => c.state === "fail" || c.state === "blocked").length;
  const PREVIEW = Math.min(Math.max(4, attention), 8);
  previewCount.current = PREVIEW;
  // Every check is drawn; folded, the box is as tall as the first few, and it grows (animated) to the
  // full list, which then scrolls inside it.
  const shown = sorted;
  const hidden = Math.max(0, checks.length - PREVIEW);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center gap-2">
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 items-center gap-1.5 rounded text-left hover:text-foreground"
          title={open ? "Fold the checks" : "Show every check"}
        >
          <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Checks</h3>
          <span className="truncate text-xs text-muted-foreground">
            {requiredKnown && required.length ? (
              <>
                <span className={tone}>
                  {reqPassed}/{required.length} required passing
                </span>
                {optionalNotPassing ? <span> · {optionalNotPassing} optional not passing</span> : null}
                <span> · {checks.length} in all</span>
              </>
            ) : (
              <>
                <span className={tone}>
                  {passed}/{checks.length} passing
                </span>
                {requiredKnown && <span> · none required</span>}
                {failing ? <span className={requiredKnown ? "" : "text-red-400"}> · {failing} failing</span> : null}
                {blocked ? <span className={requiredKnown ? "" : "text-amber-400"}> · {blocked} need{blocked === 1 ? "s" : ""} approval</span> : null}
                {pending ? <span className={requiredKnown ? "" : "text-amber-400"}> · {pending} running</span> : null}
                {cancelled ? <span> · {cancelled} cancelled</span> : null}
                {skipped ? <span> · {skipped} skipped</span> : null}
              </>
            )}
          </span>
        </button>
        {live && failed > 0 && (
          <Button size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" onClick={onRerun} disabled={busy}>
            {busy ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3" />} Re-run failed
          </Button>
        )}
      </div>
      <div className="relative overflow-hidden rounded-md border">
        <ul
          ref={list}
          onScroll={measure}
          // Measured again once it's done growing or shrinking (mid-way it looks like there's more).
          onTransitionEnd={measure}
          className={cn("transition-[max-height] duration-300 ease-out", open ? "overflow-y-auto overscroll-contain" : "overflow-hidden")}
          style={{ maxHeight: open ? 288 : previewHeight || undefined }}
        >
          {shown.map((c, i) => {
            const st = CHECK_ICON[c.state];
            return (
              <li key={`${c.name}:${i}`} className={cn("flex items-center gap-2 px-3 py-1.5 text-xs", i > 0 && "border-t")}>
                <st.icon className={cn("size-3.5 shrink-0", st.className)} />
                <span className="min-w-0 flex-1 truncate" title={c.workflow ? `${c.workflow} / ${c.name}` : c.name}>
                  {c.workflow && <span className="text-muted-foreground">{c.workflow} / </span>}
                  {c.name}
                </span>
                {c.required && (
                  <span className="shrink-0 rounded border px-1 text-[10px] text-muted-foreground" title="The repo requires this check before merging">
                    required
                  </span>
                )}
                {c.url && (
                  <button onClick={() => openLink(c.url!)} className="shrink-0 text-muted-foreground hover:text-foreground" title={c.state === "fail" && c.actions ? "Open its log" : c.state === "blocked" ? "Waiting for someone's approval: open it on GitHub" : "Open"}>
                    {c.state === "fail" && c.actions ? "Log" : c.state === "blocked" ? "Approve" : <ArrowUpRight className="size-3.5" />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {/* Scrolled down: a fade at the top; more below: a fade at the bottom (above the Hide bar). */}
        {open && edges.top && <div className="pointer-events-none absolute inset-x-0 top-0 h-6 bg-gradient-to-b from-background to-transparent" />}
        {open && edges.bottom && <div className="pointer-events-none absolute inset-x-0 bottom-7 h-8 bg-gradient-to-t from-background to-transparent" />}
        {hidden > 0 && (
          <button
            onClick={() => {
              if (open && list.current) list.current.scrollTop = 0;
              setOpen(!open);
            }}
            className="flex w-full items-center justify-center gap-1 border-t py-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
          >
            <ChevronDown className={cn("size-3 transition-transform duration-300", open && "rotate-180")} />
            {open ? "Hide checks" : `Show all ${checks.length} checks (${hidden} more)`}
          </button>
        )}
      </div>
    </section>
  );
}

const REVIEW_STATE: Record<string, { label: string; className: string }> = {
  APPROVED: { label: "approved", className: "text-emerald-400" },
  CHANGES_REQUESTED: { label: "asked for changes", className: "text-amber-400" },
  COMMENTED: { label: "commented", className: "text-muted-foreground" },
  DISMISSED: { label: "review dismissed", className: "text-muted-foreground" },
};

function Reviewers({ pr, busy, live, onAdd }: { pr: TaskPr; busy: boolean; live: boolean; onAdd: (who: string[]) => Promise<boolean> }) {
  const [adding, setAdding] = useState(false);
  const [who, setWho] = useState("");
  // Each reviewer's latest verdict (a comment doesn't replace an approval).
  const latest = new Map<string, { state: string; at: string }>();
  for (const r of pr.reviews) {
    const had = latest.get(r.author);
    if (!had || r.state !== "COMMENTED" || had.state === "COMMENTED") latest.set(r.author, { state: r.state, at: r.at });
  }
  const submit = async () => {
    const list = who.split(/[\s,]+/).filter(Boolean);
    if (list.length && (await onAdd(list))) {
      setWho("");
      setAdding(false);
    }
  };
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Reviewers</h3>
        {live && !adding && (
          <Button size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" onClick={() => setAdding(true)}>
            <UserPlus className="size-3" /> Request review
          </Button>
        )}
      </div>
      {adding && (
        <form
          className="mb-2 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input autoFocus value={who} onChange={(e) => setWho(e.target.value)} placeholder="GitHub usernames or org/team, comma-separated" className="h-7 text-xs" />
          <Button size="sm" type="submit" className="h-7 text-xs" disabled={busy || !who.trim()}>
            {busy ? <Loader2 className="size-3 animate-spin" /> : "Request"}
          </Button>
          <Button size="sm" type="button" variant="ghost" className="h-7 px-2" onClick={() => setAdding(false)} aria-label="Cancel">
            <X className="size-3.5" />
          </Button>
        </form>
      )}
      {latest.size === 0 && pr.reviewRequests.length === 0 ? (
        <p className="text-xs text-muted-foreground">No reviewers yet.</p>
      ) : (
        <ul className="space-y-1 text-xs">
          {[...latest].map(([author, r]) => {
            const s = REVIEW_STATE[r.state] ?? { label: r.state.toLowerCase(), className: "text-muted-foreground" };
            return (
              <li key={author} className="flex items-center gap-2">
                <span className="font-medium">{author}</span>
                <span className={s.className}>{s.label}</span>
                {r.at && <span className="ml-auto text-muted-foreground">{formatWhen(r.at)}</span>}
              </li>
            );
          })}
          {pr.reviewRequests
            .filter((r) => !latest.has(r))
            .map((r) => (
              <li key={r} className="flex items-center gap-2">
                <span className="font-medium">{r}</span>
                <span className="text-muted-foreground">asked, no review yet</span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}

function Conversation({ pr, taskId, busy, onComment }: { pr: TaskPr; taskId: string; busy: boolean; onComment: (body: string) => Promise<boolean> }) {
  const draftKey = `${taskId}:${pr.url}`;
  const openLink = useOpenLink();
  const [text, setTextState] = useState(() => commentDrafts.get(draftKey) ?? "");
  const setText = (t: string) => {
    setTextState(t);
    if (t) commentDrafts.set(draftKey, t);
    else commentDrafts.delete(draftKey);
  };
  const post = async () => {
    if (!text.trim() || busy) return;
    if (await onComment(text)) setText("");
  };
  // Reviews with words in them read as comments too.
  const items = [
    ...pr.comments.map((c) => ({ ...c, verdict: null as string | null })),
    ...pr.reviews.filter((r) => r.body.trim()).map((r) => ({ author: r.author, body: r.body, at: r.at, path: null, line: null, url: null, verdict: r.state })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  return (
    <section className="mt-8">
      <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Conversation {items.length > 0 && <span className="font-normal">{items.length}</span>}
      </h3>
      {items.length > 0 && (
        <ul className="mb-6 space-y-6">
          {items.map((c, i) => (
            <li key={`${c.at}:${i}`} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground uppercase">{c.author.slice(0, 2)}</span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <span className="font-medium">{c.author}</span>
                  {c.verdict && REVIEW_STATE[c.verdict] && <span className={REVIEW_STATE[c.verdict].className}>{REVIEW_STATE[c.verdict].label}</span>}
                  {c.path && (
                    <button onClick={() => c.url && openLink(c.url)} className="truncate font-mono text-muted-foreground hover:text-foreground" title="Open on GitHub">
                      {c.path}
                      {c.line ? `:${c.line}` : ""}
                    </button>
                  )}
                  {c.at && <span className="text-muted-foreground">{formatWhen(c.at)}</span>}
                </div>
                <Markdown text={c.body} drafts={false} html className="mt-1 [&>:first-child]:mt-0 [&>:last-child]:mb-0" />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="rounded-lg border focus-within:ring-1 focus-within:ring-sky-500/70">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.metaKey) {
              e.preventDefault();
              void post();
            }
          }}
          placeholder="Comment on the pull request…"
          rows={2}
          className="min-h-14 resize-none border-0 bg-transparent text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex items-center justify-end gap-2 px-2 pb-2">
          <span className="text-[11px] text-muted-foreground">⌘↩</span>
          <Button size="sm" className="h-7 text-xs" onClick={() => void post()} disabled={!text.trim() || busy}>
            {busy ? <Loader2 className="size-3 animate-spin" /> : "Comment"}
          </Button>
        </div>
      </div>
    </section>
  );
}
