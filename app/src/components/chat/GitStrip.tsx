import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, CircleDot, EyeOff, GitBranch, GitPullRequest, Hand, Loader2, X } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import { useOpenLink } from "@/lib/links";
import { openSideTab, showDiff } from "@/lib/sidePanel";
import { openPullRequest } from "@/components/side/PullRequestTab";
import { useTaskGit, type TaskGit } from "@/lib/taskChanges";
import { cn } from "@/lib/utils";
import type { DiffFile, IncomingCommits, MergeState, PullRequest, Task, TaskPrCheck } from "@/types";

const OPEN_KEY = "kuroko.gitStrip.open";
const HIDDEN_KEY = "kuroko.gitStrip.hidden";

const PR_COLOR: Record<PullRequest["state"], string> = {
  open: "text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20",
  draft: "text-muted-foreground bg-muted hover:bg-muted/70",
  merged: "text-violet-400 bg-violet-500/10 hover:bg-violet-500/20",
  closed: "text-red-400 bg-red-500/10 hover:bg-red-500/20",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A remembered yes/no (this browser; every task shares it). */
function useRemembered(key: string): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  });
  const set = (v: boolean) => {
    setValue(v);
    try {
      localStorage.setItem(key, v ? "1" : "0");
    } catch {
      // not remembered
    }
  };
  return [value, set];
}

/** Grows open and shrinks shut (its height and opacity), instead of jumping. */
function Reveal({ shown, children, className }: { shown: boolean; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn("grid transition-[grid-template-rows,opacity] duration-300 ease-out", shown ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0", className)}
      aria-hidden={!shown}
      inert={!shown}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * The task's git state at the end of the chat: what's changed, where it is
 * (not committed, to push, pushed), the GitHub branch, pull requests, and
 * whether main has moved on. Its buttons send Claude a normal message
 * ("Commit and push", "Push", "Rebase on main"); a file opens its diff in the
 * side panel. One line by default; opened, every changed file (scrolling).
 * It can be hidden down to a small button, and that's remembered.
 */
export function GitStrip({
  task,
  onSend,
  waiting = false,
  working = false,
}: {
  task: Task;
  onSend: (text: string) => void;
  /** Claude is waiting for an answer: answer that first. */
  waiting?: boolean;
  /** Claude is working (or queued): a button already pressed shows it's on it. */
  working?: boolean;
}) {
  const git = useTaskGit(task.id);
  const openLink = useOpenLink();
  const [open, setOpen] = useRemembered(OPEN_KEY);
  const [hidden, setHidden] = useRemembered(HIDDEN_KEY);
  // The file list is read the first time the card opens, then kept (so closing animates).
  const [listed, setListed] = useState(open);
  // A button pressed: they all wait until Claude has finished that (so it isn't sent twice).
  const [sent, setSent] = useState<string | null>(null);
  const [sawWork, setSawWork] = useState(false);
  useEffect(() => {
    if (!sent) return;
    if (working) setSawWork(true);
    else if (sawWork) {
      setSent(null);
      setSawWork(false);
    }
  }, [working, sent, sawWork]);
  // If the turn never starts (the message failed), the buttons come back after a while.
  useEffect(() => {
    if (!sent || sawWork) return;
    const t = setTimeout(() => setSent(null), 8000);
    return () => clearTimeout(t);
  }, [sent, sawWork]);
  // Held in a ref too, so a second click in the same instant (before the button redraws
  // as locked) doesn't send it again.
  const sentRef = useRef<string | null>(null);
  sentRef.current = sent;
  const send = (text: string) => {
    if (sentRef.current) return;
    sentRef.current = text;
    setSent(text);
    setSawWork(false);
    // Files left out stay out: Claude would otherwise commit them, or stop at them.
    const out = git.leftOut;
    const note = out.length && text !== openPr?.text ? ` Leave these files out, they aren't part of this work: ${out.slice(0, 20).join(", ")}${out.length > 20 ? ` and ${out.length - 20} more` : ""}.` : "";
    onSend(text + note);
  };
  useEffect(() => {
    if (open) setListed(true);
  }, [open]);

  const c = git.changes;
  // The base's commits this branch hasn't got: read when it's behind (and again when that changes).
  const behindNow = c?.behind ?? 0;
  const [incoming, setIncoming] = useState<IncomingCommits[] | null>(null);
  useEffect(() => {
    if (!behindNow) return setIncoming(null);
    let gone = false;
    daemon
      .shipIncoming(task.id)
      .then((r) => !gone && setIncoming(r))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [task.id, behindNow]);
  const prs = git.prs;
  if (!c && !prs.length) return null;

  const uncommitted = (c?.uncommittedFiles ?? 0) > 0;
  const unpushed = (c?.unpushed ?? 0) > 0;
  // Nothing left to commit or push: on GitHub (its own branch, or already in main).
  const pushed = !!c && !uncommitted && !unpushed;
  const inBase = pushed && c!.files === 0;
  const behind = c?.behind ?? 0;
  const base = c?.base ?? "main";
  const showChanges = () => openSideTab(task.id, "changes");
  // The task's pull request: its Pull request tab in the side panel (checks, reviews, merge). An
  // earlier branch's (that tab shows the current one): its page, in a browser.
  const showPr = (p: (typeof prs)[number]) => (p.current ? openPullRequest(task.id, p.pr.url) : openLink(p.pr.url));

  const primary = uncommitted
    ? { label: "Commit and push", text: "Commit and push." }
    : unpushed
      ? { label: "Push", text: "Push." }
      : null;
  // Working on the base branch itself (main): catching up is a pull, not a rebase.
  const onBase = git.branches.length > 0 && git.branches.every((b) => b.local === base);
  const rebase =
    behind > 0
      ? onBase
        ? { label: "Pull", text: `Pull the latest ${base}.` }
        : { label: `Rebase on ${base}`, text: `Rebase this branch on the latest ${base}.` }
      : null;
  // Collapsed, behind and with work to send: one button does both (committing first: a rebase
  // needs a clean tree), so the push lands on the latest base. Opened, they're separate.
  const combined =
    primary && rebase
      ? uncommitted
        ? onBase
          ? { label: "Commit, pull and push", text: `Commit, pull the latest ${base}, then push.` }
          : { label: "Commit, rebase and push", text: `Commit, rebase this branch on the latest ${base}, then push.` }
        : onBase
          ? { label: "Pull and push", text: `Pull the latest ${base}, then push.` }
          : { label: "Rebase and push", text: `Rebase this branch on the latest ${base}, then push.` }
      : null;
  // All pushed to the task's own branch on GitHub, not in the base yet, and no pull request: the
  // one state with no next step otherwise. Once one exists its #number shows instead.
  const openPr =
    git.prsKnown && pushed && !inBase && !rebase && !prs.some((p) => p.current) && git.branches.some((b) => b.pushed && !!b.url && b.local !== base)
      ? { label: "Open pull request", text: "Open a pull request for this branch." }
      : null;
  // The current pull request's real failures (GitHub Actions jobs with a log): Claude can read
  // and fix those. Ones waiting for approval, cancelled, or from outside Actions aren't offered.
  const fixable = prs.filter((p) => p.current && (p.pr.state === "open" || p.pr.state === "draft")).flatMap((p) => (p.pr.checks ?? []).filter((c) => c.state === "fail" && c.actions).map((c) => ({ c, p })));
  const fixChecks =
    pushed && fixable.length
      ? {
          label: "Fix failing checks",
          text:
            `Fix the failing checks on ${[...new Set(fixable.map((x) => `#${x.p.pr.number}`))].join(", ")}: ${fixable.map((x) => (x.c.workflow ? `${x.c.workflow} / ${x.c.name}` : x.c.name)).join(", ")}. ` +
            "Read their logs (gh run view --log-failed). Fix only failures caused by the code; if a log shows the cause is outside it (an approval, permissions, a secret, a flaky runner), say so and change nothing. Then commit and push the fix.",
        }
      : null;
  // The dot on the hidden button: amber while there's something to do, green once pushed.
  const dot = uncommitted || unpushed || behind > 0 ? "bg-amber-400" : pushed ? "bg-emerald-400" : "bg-muted-foreground";

  const state = uncommitted ? (
    <button onClick={showChanges} title="Show the changes in the side panel (⌘⇧G)" className="-my-1 flex items-center gap-2 rounded-md px-1.5 py-1 transition-colors hover:bg-muted">
      <span className="size-2 shrink-0 rounded-full bg-amber-400" />
      <span className="font-medium text-foreground">{plural(c!.uncommittedFiles, "file")}</span>
      <span className="font-mono text-xs">
        <span className="text-emerald-400">+{c!.uncommittedAdditions}</span> <span className="text-red-400">−{c!.uncommittedDeletions}</span>
      </span>
    </button>
  ) : unpushed ? (
    <button onClick={showChanges} title="Show the changes in the side panel (⌘⇧G)" className="-my-1 rounded-md px-1.5 py-1 font-medium text-amber-400 transition-colors hover:bg-muted">
      ↑ {plural(c!.unpushed, "commit")} to push
    </button>
  ) : pushed ? (
    <button
      onClick={showChanges}
      title={inBase ? `Nothing to commit or push: the work is in ${base} on GitHub` : "Nothing to commit or push: everything is on GitHub"}
      className="-my-1 flex items-center gap-1 rounded-md px-1.5 py-1 font-medium text-emerald-400 transition-colors hover:bg-muted">
      <Check className="size-3.5" /> Up to date
    </button>
  ) : null;

  return (
    // Appears (fading and rising into place) once the task has something in git.
    <div className="mt-4 duration-300 ease-out animate-in fade-in-0 slide-in-from-bottom-2">
      {/* Hidden: a small button in its place brings it back. */}
      <Reveal shown={hidden}>
        <div className="flex justify-end">
          <button
            onClick={() => setHidden(false)}
            title="Show the git bar"
            aria-label="Show the git bar"
            className="flex items-center gap-1.5 rounded-full border border-input px-2.5 py-1 text-xs text-muted-foreground transition-[background-color,color,transform] hover:bg-muted hover:text-foreground active:scale-95 dark:bg-input/30"
          >
            <GitBranch className="size-3.5" />
            <span className={cn("size-1.5 rounded-full", dot)} />
          </button>
        </div>
      </Reveal>

      <Reveal shown={!hidden}>
        <div className="overflow-hidden rounded-xl border border-input text-[13px] text-muted-foreground dark:bg-input/30">
          {/* The line: state · branch · (PR, behind) · buttons · hide · open */}
          <div className="flex items-start gap-1 py-1.5 pr-1.5 pl-2">
            {/* Wraps onto more lines when narrow; the hide and open buttons stay at the top right. */}
            <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
              {state}
              {git.branches.length > 0 && <BranchLinks taskId={task.id} branches={git.branches} />}
              {!open && behind > 0 && (
                <span
                  className="text-amber-400"
                  title={incoming ? `New on ${base}:\n${incoming.flatMap((r) => r.commits).slice(0, 5).map((c) => `• ${c.subject}`).join("\n")}` : undefined}
                >
                  ↓ {behind} behind {base}
                </span>
              )}
              {!open &&
                prs.slice(0, 2).map((p) => (
                  <button
                    key={p.pr.url}
                    onClick={() => showPr(p)}
                    title={`${p.pr.title} · ${p.pr.branch}\n${p.current ? "Click: its Pull request tab in the side panel" : "Click: open it on GitHub"}`}
                    className={cn("flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap transition-colors", PR_COLOR[p.pr.state])}
                  >
                    <GitPullRequest className="size-3" />
                    {git.multiRepo && <span className="text-muted-foreground">{p.repo}</span>}#{p.pr.number}
                  </button>
                ))}
              {!open && prs.filter((p) => p.current && p.pr.checks?.length).slice(0, 2).map((p) => <ChecksBadge key={`c:${p.pr.url}`} checks={p.pr.checks!} mergeState={p.pr.mergeState} onOpen={() => openPullRequest(task.id, p.pr.url, { checks: true })} />)}
              <span className="flex-1" />
              {!open && (combined ?? primary ?? rebase ?? fixChecks ?? openPr) && (
                <ActionButton
                  action={(combined ?? primary ?? rebase ?? fixChecks ?? openPr)!}
                  tone={(rebase || fixChecks) && !primary ? "warn" : "primary"}
                  onSend={send}
                  disabled={waiting}
                  working={working}
                  sent={sent}
                />
              )}
            </div>
            <button
              onClick={() => setHidden(true)}
              title="Hide the git bar (a small button stays to bring it back)"
              aria-label="Hide the git bar"
              className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted hover:text-foreground"
            >
              <EyeOff className="size-3.5" />
            </button>
            <button
              onClick={() => setOpen(!open)}
              title={open ? "Collapse" : "Show every change"}
              aria-label={open ? "Collapse the git bar" : "Open the git bar"}
              className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-muted hover:text-foreground"
            >
              <ChevronDown className={cn("size-4 transition-transform duration-300", open && "rotate-180")} />
            </button>
          </div>

          <Reveal shown={open}>
            <div className="border-t">
              {listed && c && (
                <FileList taskId={task.id} version={`${c?.files}:${c?.additions}:${c?.deletions}:${c?.uncommittedFiles}`} multiRepo={git.multiRepo} />
              )}
              {prs.length > 0 && (
                <div className="flex flex-wrap gap-2 px-3 pb-3">
                  {prs.map((p) => (
                    <button
                      key={p.pr.url}
                      onClick={() => showPr(p)}
                      title={p.current ? "Its Pull request tab in the side panel" : "Open it on GitHub"}
                      className={cn("flex min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors", PR_COLOR[p.pr.state])}
                    >
                      <GitPullRequest className="size-3.5 shrink-0" />
                      <span className="shrink-0 font-medium whitespace-nowrap">
                        {git.multiRepo ? `${p.repo} ` : ""}#{p.pr.number}
                      </span>
                      <span className="truncate text-muted-foreground">{p.pr.title}</span>
                      {/* Open goes without saying (the pill's green); draft, merged, closed don't. */}
                      {p.pr.state !== "open" && <span className="shrink-0 capitalize">{p.pr.state}</span>}
                    </button>
                  ))}
                  {prs.filter((p) => p.current && p.pr.checks?.length).map((p) => (
                    <ChecksBadge key={`c:${p.pr.url}`} checks={p.pr.checks!} mergeState={p.pr.mergeState} onOpen={() => openPullRequest(task.id, p.pr.url, { checks: true })} />
                  ))}
                </div>
              )}
              {behind > 0 && (
                <p className="mx-3 mb-3 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed">
                  <span className="font-medium text-amber-400">↓ {plural(behind, "commit")} behind {base}.</span>{" "}
                  {onBase ? "Pulling brings them in, so the work starts from the latest." : "Rebasing replays this branch on top of them, so the pull request merges cleanly."}
                  {incoming && incoming.length > 0 && <IncomingList repos={incoming} />}
                </p>
              )}
              {(primary || rebase || openPr || fixChecks) && (
                <div className="flex items-center justify-end gap-2 border-t px-2 py-2">
                  {openPr && <ActionButton action={openPr} tone="primary" onSend={send} disabled={waiting} working={working} sent={sent} />}
                  {fixChecks && <ActionButton action={fixChecks} tone="warn" onSend={send} disabled={waiting} working={working} sent={sent} />}
                  {rebase && <ActionButton action={rebase} tone="warn" onSend={send} disabled={waiting} working={working} sent={sent} />}
                  {primary && <ActionButton action={primary} tone="primary" onSend={send} disabled={waiting} working={working} sent={sent} />}
                </div>
              )}
            </div>
          </Reveal>
        </div>
      </Reveal>
    </div>
  );
}

/**
 * The GitHub branch the work is on (or started from). Clicking opens its pull
 * request if it has one, else the branch on GitHub (main, if that's where it is).
 * Every repo on the same branch: shown once; otherwise one per repo.
 */
function BranchLinks({ taskId, branches }: { taskId: string; branches: TaskGit["branches"] }) {
  const openLink = useOpenLink();
  const same = new Set(branches.map((b) => b.remote)).size === 1;
  const shown = same ? [branches[0]] : branches;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      {shown.map((b) => {
        const label = same ? b.remote : `${b.repo}: ${b.remote}`;
        const opensPr = !!b.url && b.url.includes("/pull/");
        return b.url ? (
          <button
            key={b.repo}
            // Its pull request, in the side panel's Pull request tab; with none, the branch on GitHub.
            onClick={() => (opensPr ? openPullRequest(taskId, b.url!) : openLink(b.url!))}
            title={opensPr ? `Its pull request, in the side panel (${b.remote})` : `Open ${b.remote.replace(/^[^/]+\//, "")} on GitHub`}
            className="-my-1 flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-xs transition-colors hover:bg-muted hover:text-foreground"
          >
            <GitBranch className="size-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ) : (
          <span key={b.repo} className="flex min-w-0 items-center gap-1.5 px-1.5 font-mono text-xs" title="The branch the work is on, or started from">
            <GitBranch className="size-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </span>
        );
      })}
    </span>
  );
}

/**
 * A pull request's CI at a glance: ✗ failing (red), ✋ waiting for approval (amber), ◌ running
 * (amber), else ✓ passed. Hovering names the ones not passed; clicking opens the Checks list.
 */
function ChecksBadge({ checks, mergeState, onOpen }: { checks: TaskPrCheck[]; mergeState?: MergeState; onOpen: () => void }) {
  // GitHub says it can merge (only optional checks are left): the ones not passing show in grey.
  const optional = mergeState === "clean" || mergeState === "unstable" || mergeState === "hooks";
  const of = (s: TaskPrCheck["state"]) => checks.filter((c) => c.state === s);
  const fail = of("fail");
  const blocked = of("blocked");
  const pending = of("pending");
  const done = checks.filter((c) => c.state === "pass" || c.state === "skipped").length;
  const parts: { icon: typeof Check; text: string; className: string }[] = [];
  if (fail.length) parts.push({ icon: X, text: `${fail.length} failing`, className: optional ? "text-muted-foreground" : "text-red-400" });
  if (blocked.length) parts.push({ icon: Hand, text: `${blocked.length} need${blocked.length === 1 ? "s" : ""} approval`, className: optional ? "text-muted-foreground" : "text-amber-400" });
  if (pending.length) parts.push({ icon: CircleDot, text: `${pending.length} running`, className: optional ? "text-muted-foreground" : "text-amber-400" });
  if (optional && parts.length) parts.unshift({ icon: Check, text: "Can merge", className: "text-emerald-400" });
  if (!parts.length) parts.push({ icon: Check, text: of("cancelled").length ? `${done}/${checks.length} passed` : "Checks passed", className: "text-emerald-400" });
  const name = (c: TaskPrCheck) => (c.workflow ? `${c.workflow} / ${c.name}` : c.name);
  const title = [
    ...fail.map((c) => `✗ ${name(c)}${c.actions ? "" : " (outside GitHub Actions)"}`),
    ...blocked.map((c) => `✋ ${name(c)}: needs approval`),
    ...of("cancelled").map((c) => `⊘ ${name(c)}: cancelled`),
    ...pending.map((c) => `◌ ${name(c)}`),
  ]
    .slice(0, 12)
    .join("\n");
  return (
    <button
      onClick={onOpen}
      title={(title ? `${title}\n\n` : "") + (optional && title ? "None of these hold up merging (they're optional).\n" : "") + "Show the checks"}
      className="-my-1 flex items-center gap-2 rounded-md px-1.5 py-1 text-xs whitespace-nowrap transition-colors hover:bg-muted"
    >
      {parts.map((x) => (
        <span key={x.text} className={cn("flex items-center gap-1", x.className)}>
          <x.icon className="size-3" /> {x.text}
        </span>
      ))}
    </button>
  );
}

function ActionButton({
  action,
  tone,
  onSend,
  disabled,
  working,
  sent,
}: {
  action: { label: string; text: string };
  tone: "primary" | "warn";
  onSend: (text: string) => void;
  disabled?: boolean;
  /** Claude is busy: wait until it's free (a press would only queue another). */
  working: boolean;
  /** The text of a button already pressed (all wait for Claude to finish it), if any. */
  sent: string | null;
}) {
  const mine = sent === action.text;
  return (
    <button
      onClick={() => onSend(action.text)}
      disabled={disabled || working || !!sent}
      title={
        disabled
          ? "Answer Claude's request above first"
          : sent
            ? "Claude is on it"
            : working
              ? "Claude is working: this comes back when it's done"
              : `Asks Claude: “${action.text}”`
      }
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-[background-color,transform,opacity] active:scale-95 disabled:cursor-not-allowed disabled:active:scale-100",
        mine ? "" : "disabled:opacity-40",
        tone === "primary" ? "bg-sky-600 text-white hover:bg-sky-500 disabled:hover:bg-sky-600" : "border border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20",
      )}
    >
      {mine && <Loader2 className="size-3.5 animate-spin" />}
      {action.label}
    </button>
  );
}

/**
 * Every changed file, in the Changes panel's order, in a box that scrolls past
 * a few rows. A file opens the side panel's Changes at its diff. Read again
 * when the task's figures change (`version`).
 */
const LEAVE_OUT_TIP = "Not part of your work (a file a dev server writes, say): not counted, and Claude keeps it out of commits. For every task in this repo, until you put it back. The file itself isn't touched.";

function FileList({ taskId, version, multiRepo }: { taskId: string; version: string; multiRepo: boolean }) {
  const [repos, setRepos] = useState<{ repoId: string; name: string; files: DiffFile[] }[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped after leaving files out or putting them back, to read the list again.
  const [again, setAgain] = useState(0);
  const leave = (repoId: string, files: DiffFile[], out: boolean) =>
    void daemon.leaveOut(taskId, repoId, files.map((f) => f.path), out).then(
      () => {
        setAgain((n) => n + 1);
        window.dispatchEvent(new CustomEvent("ao:recount"));
      },
      (err) => setError(errorText(err)),
    );
  useEffect(() => {
    let cancelled = false;
    daemon
      .taskChanges(taskId)
      .then((r) => {
        if (cancelled) return;
        setRepos(r.map((x) => ({ repoId: x.repoId, name: x.name, files: x.files })));
        setError(null);
      })
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [taskId, version, again]);
  if (error) return <p className="px-3 py-2 text-xs text-red-400">{error}</p>;
  if (!repos) return <p className="px-3 py-2 text-xs">Reading the changes…</p>;
  const withFiles = repos.filter((r) => r.files.length);
  if (!withFiles.length) return <p className="px-3 py-2.5 text-xs">Nothing differs from the base branch: the changes are in it.</p>;
  return (
    <div className="max-h-56 overflow-y-auto overscroll-contain p-1.5 font-mono text-xs">
      {withFiles.map((r) => {
        const kept = r.files.filter((f) => !f.leftOut);
        const pending = kept.filter((f) => f.uncommitted);
        const left = r.files.filter((f) => f.leftOut);
        const row = (f: DiffFile) => (
          <div key={f.path} className={cn("group/file flex items-center rounded-md transition-colors hover:bg-muted", f.leftOut && "opacity-60")}>
            <button
              onClick={() => showDiff(taskId, `${r.repoId}:${f.path}`)}
              title={`${f.path}: open its diff in the side panel`}
              className="flex min-w-0 flex-1 items-center gap-2.5 px-2 py-1.5 text-left"
            >
              <span className={cn("w-3 shrink-0 text-center", f.status === "added" || f.status === "untracked" ? "text-emerald-400" : f.status === "deleted" ? "text-red-400" : f.status === "renamed" ? "text-sky-400" : "text-amber-400")}>
                {f.status === "added" ? "A" : f.status === "untracked" ? "U" : f.status === "deleted" ? "D" : f.status === "renamed" ? "R" : "M"}
              </span>
              <span className="min-w-0 flex-1 truncate text-foreground/90">{f.path}</span>
              {f.additions > 0 && <span className="text-emerald-400">+{f.additions}</span>}
              {f.deletions > 0 && <span className="text-red-400">−{f.deletions}</span>}
            </button>
            {f.uncommitted && (
              <button
                onClick={() => leave(r.repoId, [f], !f.leftOut)}
                title={f.leftOut ? "Count it again, and let it be committed" : LEAVE_OUT_TIP}
                className="mr-1 hidden shrink-0 rounded px-1.5 py-0.5 font-sans text-[11px] text-muted-foreground group-hover/file:block hover:bg-background hover:text-foreground focus-visible:block"
              >
                {f.leftOut ? "Put back" : "Leave out"}
              </button>
            )}
          </div>
        );
        const heading = "flex items-center justify-between gap-2 px-2 pt-1.5 pb-1 font-sans text-[11px] text-muted-foreground";
        const all = "rounded px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground";
        return (
          <div key={r.repoId}>
            {multiRepo && <div className="px-2 pt-1.5 pb-1 font-sans text-[11px] font-medium text-muted-foreground">{r.name}</div>}
            {pending.length > 1 && (
              <div className={heading}>
                <span>{pending.length} not committed</span>
                <button onClick={() => leave(r.repoId, pending, true)} title={LEAVE_OUT_TIP} className={all}>
                  Leave all out
                </button>
              </div>
            )}
            {kept.map(row)}
            {left.length > 0 && (
              <>
                <div className={heading}>
                  <span title={LEAVE_OUT_TIP}>Left out · {left.length}</span>
                  <button onClick={() => leave(r.repoId, left, false)} className={all}>
                    Put {left.length > 1 ? "all " : ""}back
                  </button>
                </div>
                {left.map(row)}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** "3h", "2d": how long ago a commit was made. */
function ago(at: string): string {
  const s = (Date.now() - Date.parse(at)) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

/** What a rebase would bring in: the newest few commits' headings, and the rest on request (scrolling). */
function IncomingList({ repos }: { repos: IncomingCommits[] }) {
  const [all, setAll] = useState(false);
  const FEW = 3;
  const many = repos.length > 1;
  const total = repos.reduce((n, r) => n + r.total, 0);
  return (
    <span className="mt-1.5 block">
      <span className={cn("block", all && "max-h-56 overflow-y-auto pr-1")}>
        {repos.map((r) => (
          <span key={r.repoId} className="block">
            {many && <span className="mt-1 block text-[11px] font-medium text-muted-foreground">{r.name}</span>}
            {(all ? r.commits : r.commits.slice(0, FEW)).map((c) => (
              <span key={c.sha} className="flex min-w-0 items-baseline gap-2 py-0.5" title={`${c.subject}\n${c.sha} · ${c.author}`}>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground/70">{c.sha}</span>
                <span className="min-w-0 flex-1 truncate text-foreground/90">{c.subject}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground/70">{ago(c.at)}</span>
              </span>
            ))}
            {all && r.total > r.commits.length && (
              <span className="block py-0.5 text-[11px] text-muted-foreground">and {r.total - r.commits.length} older</span>
            )}
          </span>
        ))}
      </span>
      {total > FEW * repos.length && (
        <button onClick={() => setAll((a) => !a)} className="mt-1 flex items-center gap-1 text-[11px] text-amber-400/90 hover:text-amber-300">
          <ChevronDown className={cn("size-3 transition-transform", all && "rotate-180")} />
          {all ? "Show fewer" : `Show all ${total}`}
        </button>
      )}
    </span>
  );
}
