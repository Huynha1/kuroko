import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Check, CircleAlert, GitBranch, GitPullRequest, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { daemon, errorText } from "@/lib/daemon";
import { cn } from "@/lib/utils";
import type { DaemonEvent, PullRequest, ShipRepo, ShipResult, ShipStatus, ShipStep, Task } from "@/types";

const DRAFT_KEY = "kuroko.ship.draft";

/** Whether a repo has anything to ship: changes not committed, or commits not pushed. */
export const hasWork = (r: ShipRepo) => (r.branch ? r.uncommitted > 0 || r.unpushed > 0 : r.files > 0);

/** A pull request's state as a small coloured label (open, draft, merged, closed). */
export function PrBadge({ pr, label, onOpen }: { pr: PullRequest; label?: string; onOpen: (url: string) => void }) {
  const color = {
    open: "text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20",
    draft: "text-muted-foreground bg-muted hover:bg-muted/70",
    merged: "text-violet-400 bg-violet-500/10 hover:bg-violet-500/20",
    closed: "text-red-400 bg-red-500/10 hover:bg-red-500/20",
  }[pr.state];
  return (
    <button
      onClick={() => onOpen(pr.url)}
      title={`${pr.title}\n${pr.state === "draft" ? "Draft" : pr.state[0].toUpperCase() + pr.state.slice(1)} · ${pr.url}`}
      className={cn("flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors", color)}
    >
      <GitPullRequest className="size-3" />
      {label ? `${label} ` : ""}#{pr.number}
    </button>
  );
}

interface Form {
  on: boolean;
  commit: string;
  title: string;
  body: string;
  base: string;
  /** Typed in by the user: the draft no longer replaces it. */
  touched: Set<string>;
}

/**
 * Ship a task: for each repo with changes, commit what's uncommitted, push the
 * branch and open a pull request (or push to the open one). Messages are drafted
 * by a small model and can be edited first.
 */
export function ShipDialog({
  task,
  open,
  onOpenChange,
  onOpenLink,
  onShipped,
}: {
  task: Task;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenLink: (url: string) => void;
  /** After shipping: the header refreshes its PR state. */
  onShipped: () => void;
}) {
  const [status, setStatus] = useState<ShipStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, Form>>({});
  const [drafting, setDrafting] = useState(false);
  const [asDraft, setAsDraft] = useState(() => {
    try {
      return localStorage.getItem(DRAFT_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [steps, setSteps] = useState<Record<string, ShipStep>>({});
  const [results, setResults] = useState<ShipResult[] | null>(null);
  const [running, setRunning] = useState(false);
  const opened = useRef(0);

  // Each time it opens: read the repos' state, then draft messages for those with work.
  useEffect(() => {
    if (!open) return;
    const n = ++opened.current;
    setStatus(null);
    setError(null);
    setResults(null);
    setSteps({});
    setForms({});
    daemon
      .shipStatus(task.id)
      .then((s) => {
        if (n !== opened.current) return;
        setStatus(s);
        const work = s.repos.filter(hasWork);
        setForms(
          Object.fromEntries(
            s.repos.map((r) => [r.repoId, { on: hasWork(r), commit: "", title: r.pr?.title ?? "", body: "", base: r.base, touched: new Set<string>() }]),
          ),
        );
        if (!work.length) return;
        setDrafting(true);
        void daemon
          .shipDraft(task.id, work.map((r) => r.repoId))
          .then((drafts) => {
            if (n !== opened.current) return;
            setForms((f) => {
              const next = { ...f };
              for (const d of drafts) {
                const cur = next[d.repoId];
                if (!cur) continue;
                next[d.repoId] = {
                  ...cur,
                  commit: cur.touched.has("commit") ? cur.commit : d.commit,
                  title: cur.touched.has("title") || cur.title ? cur.title : d.title,
                  body: cur.touched.has("body") ? cur.body : d.body,
                };
              }
              return next;
            });
          })
          .catch(() => {})
          .finally(() => n === opened.current && setDrafting(false));
      })
      .catch((err) => n === opened.current && setError(errorText(err)));
  }, [open, task.id]);

  // Steps as they happen.
  useEffect(() => {
    if (!open) return;
    const un = listen<DaemonEvent>("daemon-event", ({ payload }) => {
      if (payload.event === "ship" && payload.taskId === task.id) setSteps((s) => ({ ...s, [payload.repoId]: payload.step }));
    });
    return () => void un.then((f) => f());
  }, [open, task.id]);

  const set = (repoId: string, change: Partial<Form>, field?: string) =>
    setForms((f) => ({ ...f, [repoId]: { ...f[repoId], ...change, touched: field ? new Set(f[repoId].touched).add(field) : f[repoId].touched } }));

  const chosen = status?.repos.filter((r) => forms[r.repoId]?.on && hasWork(r)) ?? [];
  const missingMessage = chosen.some((r) => r.uncommitted > 0 && !forms[r.repoId].commit.trim());

  const ship = () => {
    setRunning(true);
    setError(null);
    setSteps({});
    try {
      localStorage.setItem(DRAFT_KEY, asDraft ? "1" : "0");
    } catch {
      // not remembered
    }
    daemon
      .shipRun(
        task.id,
        chosen.map((r) => {
          const f = forms[r.repoId];
          return { repoId: r.repoId, commitMessage: r.uncommitted > 0 ? f.commit : null, title: f.title, body: f.body, base: f.base.trim() || r.base, draft: asDraft };
        }),
      )
      .then((res) => {
        setResults(res);
        onShipped();
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setRunning(false));
  };

  const done = !!results;
  const field = "w-full rounded-md border bg-transparent px-2 py-1 text-sm outline-none transition-colors focus:border-sky-500/70";

  return (
    <Dialog open={open} onOpenChange={(o) => !running && onOpenChange(o)}>
      <DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Ship “{task.title}”</DialogTitle>
          <DialogDescription>
            For each repo: commit what isn't committed yet, push <code className="font-mono text-[0.9em]">{task.branch || "the task's branch"}</code>, and
            open a pull request (or push to its open one).
          </DialogDescription>
        </DialogHeader>

        {status?.gh === "missing" && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-400">
            gh (GitHub's command-line tool) isn't installed, so Ship will commit and push, and you'll open the pull request on
            GitHub. To open them from here: <code>brew install gh</code>, then <code>gh auth login</code>.
          </p>
        )}
        {status?.gh === "logged-out" && (
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-400">
            gh isn't logged in to GitHub, so Ship will commit and push only. Run <code>gh auth login</code> in a terminal to open
            pull requests from here.
          </p>
        )}

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1">
          {!status && !error && (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Checking the repos…
            </div>
          )}
          {status?.repos.length === 0 && <p className="py-4 text-sm text-muted-foreground">This task has no repos.</p>}
          {status?.repos.map((r) => {
            const f = forms[r.repoId];
            if (!f) return null;
            const work = hasWork(r);
            const step = steps[r.repoId];
            const result = results?.find((x) => x.repoId === r.repoId);
            const pushingToPr = r.pr && (r.pr.state === "open" || r.pr.state === "draft");
            return (
              <section key={r.repoId} className={cn("rounded-lg border text-sm transition-opacity", (!work || !f.on) && !result && "opacity-60")}>
                <div className="flex items-center gap-2.5 px-3 py-2">
                  <Checkbox checked={f.on && work} disabled={!work || running || done} onCheckedChange={(v) => set(r.repoId, { on: v === true })} />
                  <span className="font-medium">{r.name}</span>
                  <span className="flex min-w-0 items-center gap-1 font-mono text-[11px] text-muted-foreground">
                    <GitBranch className="size-3 shrink-0" />
                    <span className="truncate">{r.branch ?? "new branch"}</span>
                    <span className="shrink-0">→ {f.base || r.base}</span>
                  </span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                    {r.files > 0 && (
                      <span>
                        {r.files} {r.files === 1 ? "file" : "files"} <span className="text-emerald-400">+{r.additions}</span>{" "}
                        <span className="text-red-400">−{r.deletions}</span>
                      </span>
                    )}
                    {r.pr && <PrBadge pr={r.pr} onOpen={onOpenLink} />}
                  </span>
                </div>

                {r.error && <p className="border-t px-3 py-2 text-xs text-red-400">{r.error}</p>}
                {!work && !r.error && (
                  <p className="border-t px-3 py-2 text-xs text-muted-foreground">
                    {r.branch ? "Everything is committed and pushed." : "No changes yet."}
                  </p>
                )}

                {/* What it'll do, and how far it's got. */}
                {work && f.on && (step || result) && (
                  <div className="border-t px-3 py-2 text-xs">
                    {result ? (
                      result.ok ? (
                        <div className="flex flex-wrap items-center gap-2 text-emerald-400">
                          <Check className="size-3.5" />
                          {[result.committed && "Committed", result.pushed && "pushed"].filter(Boolean).join(", ") || "Done"}
                          {result.pr && (
                            <button className="text-sky-400 hover:underline" onClick={() => onOpenLink(result.pr!.url)}>
                              Pull request #{result.pr.number}
                            </button>
                          )}
                          {result.note && <span className="text-muted-foreground">{result.note}</span>}
                        </div>
                      ) : (
                        <div className="flex items-start gap-2 text-red-400">
                          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                          <span>
                            {[result.committed && "Committed", result.pushed && "pushed"].filter(Boolean).join(", ")}
                            {(result.committed || result.pushed) && ". "}
                            {result.error}
                          </span>
                        </div>
                      )
                    ) : (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Loader2 className="size-3.5 animate-spin" />
                        {step === "commit" ? "Committing…" : step === "push" ? "Pushing…" : step === "pr" ? "Opening the pull request…" : "Waiting…"}
                      </div>
                    )}
                  </div>
                )}

                {work && f.on && !done && (
                  <div className="space-y-2.5 border-t px-3 py-2.5">
                    {r.uncommitted > 0 && (
                      <label className="block space-y-1">
                        <span className="text-xs text-muted-foreground">
                          Commit message · {r.uncommitted} uncommitted {r.uncommitted === 1 ? "file" : "files"}
                        </span>
                        <textarea
                          rows={2}
                          value={f.commit}
                          disabled={running}
                          placeholder={drafting ? "Writing a message…" : "What changed"}
                          onChange={(e) => set(r.repoId, { commit: e.target.value }, "commit")}
                          className={cn(field, "resize-y font-mono text-xs", drafting && !f.commit && "shimmer-text")}
                        />
                      </label>
                    )}
                    {pushingToPr ? (
                      <p className="text-xs text-muted-foreground">Pull request #{r.pr!.number} is open: pushing adds these commits to it.</p>
                    ) : (
                      <>
                        <label className="block space-y-1">
                          <span className="text-xs text-muted-foreground">Pull request title</span>
                          <input
                            value={f.title}
                            disabled={running}
                            placeholder={drafting ? "Writing a title…" : "Title"}
                            onChange={(e) => set(r.repoId, { title: e.target.value }, "title")}
                            className={field}
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-xs text-muted-foreground">Description</span>
                          <textarea
                            rows={5}
                            value={f.body}
                            disabled={running}
                            placeholder={drafting ? "Writing a description…" : "What and why (Markdown)"}
                            onChange={(e) => set(r.repoId, { body: e.target.value }, "body")}
                            className={cn(field, "resize-y text-xs leading-relaxed")}
                          />
                        </label>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          Into
                          <input
                            value={f.base}
                            disabled={running}
                            onChange={(e) => set(r.repoId, { base: e.target.value }, "base")}
                            spellCheck={false}
                            className="h-6 w-40 rounded-md border bg-transparent px-1.5 font-mono text-[11px] text-foreground outline-none focus:border-sky-500/70"
                          />
                        </label>
                      </>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}

        <DialogFooter className="items-center sm:justify-between">
          {!done ? (
            <label className={cn("flex items-center gap-2 text-xs text-muted-foreground", status?.gh !== "ready" && "invisible")}>
              <Checkbox checked={asDraft} disabled={running} onCheckedChange={(v) => setAsDraft(v === true)} />
              Open new pull requests as drafts
            </label>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            {done ? (
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            ) : (
              <>
                <Button variant="ghost" disabled={running} onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  disabled={running || !chosen.length || missingMessage}
                  onClick={ship}
                  title={missingMessage ? "Write a commit message first" : undefined}
                  className="gap-1.5 bg-sky-500/90 text-white hover:bg-sky-500"
                >
                  {running && <Loader2 className="size-3.5 animate-spin" />}
                  {running ? "Shipping…" : chosen.length > 1 ? `Ship ${chosen.length} repos` : "Ship"}
                </Button>
              </>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
