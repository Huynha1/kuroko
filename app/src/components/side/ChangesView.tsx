import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, FileDiff, GitBranch, RefreshCw } from "lucide-react";
import { daemon, errorText } from "@/lib/daemon";
import { takePendingDiff } from "@/lib/sidePanel";
import { useTaskGit } from "@/lib/taskChanges";
import { EditorButton } from "@/components/EditorButton";
import { TOOLBAR_BUTTON } from "@/lib/tabStyle";
import { cn } from "@/lib/utils";
import type { DiffFile, RepoChanges } from "@/types";

const STATUS: Record<DiffFile["status"], { letter: string; label: string; color: string }> = {
  added: { letter: "A", label: "Added", color: "text-emerald-400" },
  untracked: { letter: "U", label: "New, not tracked by git yet", color: "text-emerald-400" },
  modified: { letter: "M", label: "Modified", color: "text-amber-400" },
  deleted: { letter: "D", label: "Deleted", color: "text-red-400" },
  renamed: { letter: "R", label: "Renamed", color: "text-sky-400" },
};

/** Lines of one file's diff drawn at most (a huge file shows its start). */
const MAX_LINES = 3000;

/**
 * Changes: what the task's agents have changed in each repo since the task
 * started (commits and uncommitted edits, plus new files). Kept current while
 * shown; each file opens to its diff.
 */
export function ChangesView({ taskId, active }: { taskId: string; active: boolean }) {
  const [repos, setRepos] = useState<RepoChanges[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());

  /** `shown`: spin the refresh icon (a click), not for the quiet refresh every few seconds. */
  const load = useCallback((shown = false) => {
    if (shown) setLoading(true);
    daemon
      .taskChanges(taskId)
      .then((r) => {
        setRepos(r);
        setError(null);
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setLoading(false));
  }, [taskId]);

  // While shown: now, then every few seconds (agents keep editing), skipped while the window is hidden.
  useEffect(() => {
    if (!active) return;
    load();
    const id = setInterval(() => document.visibilityState === "visible" && load(), 5_000);
    return () => clearInterval(id);
  }, [active, load]);

  // A file asked for from the git strip: open its diff and bring it into view, once
  // it's loaded (now, or when the panel has read the changes).
  const [askTick, setAskTick] = useState(0);
  useEffect(() => {
    const onAsk = (e: Event) => (e as CustomEvent<{ taskId: string }>).detail.taskId === taskId && setAskTick((n) => n + 1);
    window.addEventListener("ao:show-diff", onAsk);
    return () => window.removeEventListener("ao:show-diff", onAsk);
  }, [taskId]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!repos) return;
    const key = takePendingDiff(taskId);
    if (!key || !repos.some((r) => r.files.some((f) => `${r.repoId}:${f.path}` === key))) return;
    setOpen((s) => new Set(s).add(key));
    requestAnimationFrame(() =>
      scroller.current?.querySelector(`[data-diff-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }),
    );
  }, [repos, askTick, taskId]);

  const files = repos?.flatMap((r) => r.files.map((f) => ({ key: `${r.repoId}:${f.path}`, f }))) ?? [];
  const additions = files.reduce((n, x) => n + x.f.additions, 0);
  const deletions = files.reduce((n, x) => n + x.f.deletions, 0);
  const allOpen = files.length > 0 && files.every((x) => open.has(x.key));
  const toggle = (key: string) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {repos ? (files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} changed` : "No changes") : "Loading…"}
        </span>
        {files.length > 0 && (
          <span className="shrink-0 tabular-nums">
            <span className="text-emerald-400">+{additions}</span> <span className="text-red-400">−{deletions}</span>
          </span>
        )}
        <span className="ml-auto flex items-center gap-0.5">
          <EditorButton open={() => daemon.openInEditor(taskId, "")} title="Open the task's folder in VS Code" className="px-1" />
          {files.length > 0 && (
            <button
              className={TOOLBAR_BUTTON}
              title={allOpen ? "Collapse all" : "Expand all"}
              onClick={() => setOpen(allOpen ? new Set() : new Set(files.map((x) => x.key)))}
            >
              {allOpen ? <ChevronsDownUp className="size-3.5" /> : <ChevronsUpDown className="size-3.5" />}
            </button>
          )}
          <button className={TOOLBAR_BUTTON} title="Refresh (it also refreshes every few seconds)" onClick={() => load(true)}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </button>
        </span>
      </div>

      {files.length > 0 && <WhereItIs taskId={taskId} />}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {error && <p className="px-3 py-3 text-sm text-red-400">{error}</p>}
        {repos?.length === 0 && (
          <Empty title="No repos in this task yet" text="When this task's agents work on a repo, they get their own copy of it, and its changes show here." />
        )}
        {repos && repos.length > 0 && files.length === 0 && !repos.some((r) => r.error) && (
          <Empty title="No changes yet" text="What the task's agents change in its repos shows here, file by file." />
        )}
        {repos?.map((r) => (
          <section key={r.repoId}>
            {/* Several repos: each gets a heading; one is clear enough from the files. */}
            {(repos.length > 1 || r.error) && (
              <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 border-b bg-background/95 px-3 py-1.5 text-xs backdrop-blur">
                <GitBranch className="size-3.5 text-muted-foreground" />
                <span className="font-medium">{r.name}</span>
                <span className="text-muted-foreground">from {r.base}</span>
                <span className="ml-auto text-muted-foreground tabular-nums">
                  {r.files.length} {r.files.length === 1 ? "file" : "files"}
                </span>
              </div>
            )}
            {r.error && <p className="px-3 py-2 text-xs text-red-400">{r.error}</p>}
            {repos.length > 1 && !r.error && r.files.length === 0 && <p className="px-3 py-2 text-xs text-muted-foreground">No changes yet.</p>}
            {r.files.map((f) => {
              const key = `${r.repoId}:${f.path}`;
              const line = Number(/^@@ -\d+(?:,\d+)? \+(\d+)/m.exec(f.patch)?.[1] ?? 0);
              return (
                <FileRow
                  key={key}
                  diffKey={key}
                  file={f}
                  open={open.has(key)}
                  onToggle={() => toggle(key)}
                  onOpenInEditor={f.status === "deleted" ? undefined : () => daemon.openInEditor(taskId, r.folder ? `${r.folder}/${f.path}` : f.path, line || undefined)}
                />
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * One line under the header saying where these changes are, so diffs still listed after a
 * push don't look like a mistake: they stay until the branch is in main.
 */
function WhereItIs({ taskId }: { taskId: string }) {
  const git = useTaskGit(taskId);
  const c = git.changes;
  if (!c) return null;
  const base = c.base;
  let dot = "bg-amber-400";
  let text: string;
  if (c.uncommittedFiles > 0 || c.unpushed > 0) {
    text = [
      c.uncommittedFiles > 0 && `${plural(c.uncommittedFiles, "file")} not committed yet`,
      c.unpushed > 0 && `${plural(c.unpushed, "commit")} not pushed yet`,
    ]
      .filter(Boolean)
      .join(" · ");
  } else {
    const branch = git.branches.find((b) => b.pushed)?.remote.replace(/^[^/]+\//, "");
    if (!branch || branch === base) return null;
    const pr = git.prs.find((p) => p.current && (p.pr.state === "open" || p.pr.state === "draft"));
    dot = "bg-emerald-400";
    text = `Pushed to ${branch}, not in ${base} yet${pr ? ` · pull request #${pr.pr.number}` : ""}`;
  }
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground" title={text}>
      <span className={cn("size-1.5 shrink-0 rounded-full", dot)} />
      <span className="min-w-0 truncate">{text}</span>
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex flex-col items-center gap-2 px-8 py-16 text-center duration-200 animate-in fade-in-0">
      <FileDiff className="size-6 text-muted-foreground/60" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-72 text-xs leading-relaxed text-muted-foreground">{text}</p>
    </div>
  );
}

function FileRow({ file: f, diffKey, open, onToggle, onOpenInEditor }: { file: DiffFile; diffKey: string; open: boolean; onToggle: () => void; onOpenInEditor?: () => Promise<unknown> }) {
  const st = STATUS[f.status];
  const slash = f.path.lastIndexOf("/");
  return (
    <div className="group/file scroll-mt-1 border-b" data-diff-key={diffKey}>
      <div className="flex items-start transition-colors hover:bg-muted/40">
      {/* A long path wraps onto more lines (at its slashes first) rather than being cut off. */}
      <button
        onClick={onToggle}
        className="flex min-w-0 flex-1 items-start gap-2 py-1.5 pl-3 text-left text-xs leading-[18px]"
      >
        <ChevronRight className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", open && "rotate-90")} />
        <span className={cn("w-3 shrink-0 text-center font-mono font-medium", st.color)} title={st.label}>
          {st.letter}
        </span>
        <span className="min-w-0 flex-1 font-mono [overflow-wrap:anywhere]" title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}>
          {slash >= 0 && (
            <span className="text-muted-foreground">
              {f.path
                .slice(0, slash)
                .split("/")
                .map((part, i) => (
                  <Fragment key={i}>
                    {part}/<wbr />
                  </Fragment>
                ))}
            </span>
          )}
          {f.path.slice(slash + 1)}
        </span>
        <span className="shrink-0 font-mono tabular-nums">
          {f.binary ? (
            <span className="text-muted-foreground">binary</span>
          ) : f.additions + f.deletions === 0 ? (
            <span className="text-muted-foreground">{f.status === "renamed" ? "renamed" : "no changes"}</span>
          ) : (
            <>
              {f.additions > 0 && <span className="text-emerald-400">+{f.additions}</span>}{" "}
              {f.deletions > 0 && <span className="text-red-400">−{f.deletions}</span>}
            </>
          )}
        </span>
      </button>
      <span className="w-3" />
      </div>
      {open && (
        <>
          {/* Opened: the file in VS Code, at its first change (not for a deleted file). */}
          {onOpenInEditor && (
            <div className="flex justify-end border-t bg-[#09090b] px-2 py-1 duration-150 animate-in fade-in-0">
              <EditorButton open={onOpenInEditor} label="Open in VS Code" title="Open this file in VS Code, at its first change" />
            </div>
          )}
          <Diff file={f} />
        </>
      )}
    </div>
  );
}

/** A file's hunks, with old and new line numbers. */
function Diff({ file: f }: { file: DiffFile }) {
  if (f.binary) return <p className="px-3 pb-2 text-xs text-muted-foreground duration-150 animate-in fade-in-0">Binary file: no text to compare.</p>;
  if (!f.patch.trim()) {
    return (
      <p className="px-3 pb-2 text-xs text-muted-foreground duration-150 animate-in fade-in-0">
        {f.status === "renamed" ? `Renamed from ${f.oldPath}, contents unchanged.` : "No content changes."}
      </p>
    );
  }
  const rows: { kind: "hunk" | "add" | "del" | "ctx" | "note"; text: string; a: number | null; b: number | null }[] = [];
  let a = 0;
  let b = 0;
  const lines = f.patch.replace(/\n$/, "").split("\n");
  for (const line of lines.slice(0, MAX_LINES)) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      a = Number(h[1]);
      b = Number(h[2]);
      rows.push({ kind: "hunk", text: line, a: null, b: null });
    } else if (line.startsWith("+")) rows.push({ kind: "add", text: line.slice(1), a: null, b: b++ });
    else if (line.startsWith("-")) rows.push({ kind: "del", text: line.slice(1), a: a++, b: null });
    else if (line.startsWith("\\")) rows.push({ kind: "note", text: line.slice(2), a: null, b: null });
    else rows.push({ kind: "ctx", text: line.slice(1), a: a++, b: b++ });
  }
  const cut = lines.length > MAX_LINES || f.truncated;
  return (
    // Long lines wrap (the side panel is narrow), so nothing is cut off at the right.
    <div className="border-t border-border/40 bg-[#09090b] font-mono text-[11px] leading-[18px] duration-150 animate-in fade-in-0">
      <table className="w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-10" />
          <col className="w-10" />
          <col className="w-4" />
          <col />
        </colgroup>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={i}
              className={cn(
                r.kind === "add" && "bg-emerald-500/10",
                r.kind === "del" && "bg-red-500/10",
                r.kind === "hunk" && "bg-sky-500/5 text-muted-foreground",
              )}
            >
              <td className="w-10 pr-2 text-right align-top text-muted-foreground/50 select-none">{r.a ?? ""}</td>
              <td className="w-10 pr-2 text-right align-top text-muted-foreground/50 select-none">{r.b ?? ""}</td>
              <td className={cn("w-4 text-center align-top select-none", r.kind === "add" ? "text-emerald-400" : r.kind === "del" ? "text-red-400" : "text-transparent")}>
                {r.kind === "add" ? "+" : r.kind === "del" ? "−" : " "}
              </td>
              <td
                className={cn("pr-3 whitespace-pre-wrap [tab-size:4] [overflow-wrap:anywhere]", r.kind === "note" && "text-muted-foreground italic", r.kind === "hunk" && "py-0.5")}
                // A wrapped line carries on 2 characters in from the line's own indent.
                style={{ paddingLeft: `${hang(r.text)}ch`, textIndent: `-${hang(r.text)}ch` }}
              >
                {r.text || " "}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {cut && <p className="border-t px-3 py-1.5 font-sans text-xs text-muted-foreground">This diff is long: only its start is shown.</p>}
    </div>
  );
}

/** How far a diff line's wrapped part is indented: its own indent (tabs as 4), plus 2. */
function hang(text: string): number {
  const lead = /^[ \t]*/.exec(text)![0];
  return Math.min([...lead].reduce((n, c) => n + (c === "\t" ? 4 : 1), 0), 24) + 2;
}
