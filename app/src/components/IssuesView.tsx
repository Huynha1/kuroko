import { useCallback, useEffect, useMemo, useState } from "react";
import { JiraIcon } from "@/components/JiraIcon";
import { ArrowUpRight, ChevronDown, Link2, Loader2, Play, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Markdown } from "@/components/chat/Markdown";
import { daemon, errorText } from "@/lib/daemon";
import { refreshJira, useJiraStatus } from "@/lib/jira";
import { openExternally } from "@/lib/links";
import { cn } from "@/lib/utils";
import { formatWhen } from "@/lib/duration";
import { JiraStatusMenu, STATUS_COLOR } from "@/components/JiraStatusMenu";
import type { JiraComment, JiraIssue, JiraIssueDetail, Task } from "@/types";

const GROUPS: { id: JiraIssue["statusCategory"]; label: string }[] = [
  { id: "doing", label: "In progress" },
  { id: "todo", label: "To do" },
];

const PRIORITY_COLOR: Record<string, string> = {
  highest: "text-red-400",
  high: "text-orange-400",
  medium: "text-yellow-400",
  low: "text-sky-400",
  lowest: "text-muted-foreground",
};

// Kept while the app runs: going back to Issues shows the last list (and tickets read) at once.
let cached: JiraIssue[] | null = null;
const details = new Map<string, JiraIssueDetail>();
let lastSelected: string | null = null;
/** Comments being written, by ticket: kept while you look at other tickets or pages. */
const commentDrafts = new Map<string, string>();
/** A request failed: ask again whether Jira still takes the token (Settings shows if not). */
const recheck = () => void refreshJira();

/**
 * Issues (sidebar, bottom left; offers to connect Jira until it is): your open Jira tickets, by status, and
 * the one picked, its description and acceptance criteria formatted, its status one click to change. "Start task" makes a task
 * for it, its first message ready to send; a ticket that already has an open task offers that.
 */
export function IssuesView({ tasks, onStartTask, onOpenTask }: { tasks: Task[]; onStartTask: (t: JiraIssueDetail) => void; onOpenTask: (id: string) => void }) {
  const jira = useJiraStatus();
  const [issues, setIssues] = useState<JiraIssue[] | null>(cached);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(lastSelected);
  // The ticket side has focus: the list dims a little (it stays as is the other way round).
  const [ticketFocused, setTicketFocused] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await daemon.jiraIssues();
      cached = list;
      setIssues(list);
      // Read again when shown: a refresh may have changed them.
      details.clear();
    } catch (err) {
      setError(errorText(err));
      recheck();
    } finally {
      setLoading(false);
    }
  }, []);

  const connected = !!jira?.connected;
  useEffect(() => {
    if (connected) void load();
  }, [connected, load]);

  /** A ticket moved (its status menu): the list and its open ticket show the new status. */
  const moved = (key: string, status: string, statusCategory: JiraIssue["statusCategory"]) => {
    const next = (issues ?? []).map((i) => (i.key === key ? { ...i, status, statusCategory } : i));
    cached = next;
    setIssues(next);
    const d = details.get(key);
    if (d) details.set(key, { ...d, status, statusCategory });
  };

  const pick = (key: string | null) => {
    lastSelected = key;
    setSelected(key);
  };
  // The first ticket shows until you pick one.
  useEffect(() => {
    if (issues?.length && (!selected || !issues.some((i) => i.key === selected))) pick(sorted(issues)[0].key);
  }, [issues, selected]);

  // Open tasks by ticket: "Open task" instead of starting a second one.
  const taskFor = useMemo(() => {
    const m = new Map<string, Task>();
    for (const t of tasks) if (t.ticketKey && !t.completedAt && !m.has(t.ticketKey)) m.set(t.ticketKey, t);
    return m;
  }, [tasks]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!issues || !q) return issues ?? [];
    return issues.filter((i) => [i.key, i.summary, i.status, i.project ?? "", i.type ?? ""].some((s) => s.toLowerCase().includes(q)));
  }, [issues, query]);

  if (jira && !connected) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center duration-300 animate-in fade-in-0">
        <JiraIcon className="size-7 text-muted-foreground/60" />
        <p className="text-sm font-medium">Jira isn't connected</p>
        <p className="max-w-72 text-xs leading-relaxed text-muted-foreground">Connect it to see the tickets assigned to you here, comment on them, and start a task from one.</p>
        <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent("ao:settings", { detail: "jira" }))}>
          Connect Jira
        </Button>
      </div>
    );
  }

  const current = issues?.find((i) => i.key === selected) ?? null;

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <JiraIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-medium">Issues</span>
        <span className="text-xs text-muted-foreground">assigned to you{issues ? ` · ${issues.length}` : ""}</span>
        <div className="flex-1" />
        <div className="relative w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter" className="h-7 pl-7 text-xs" />
        </div>
        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void load()} disabled={loading} title="Refresh" aria-label="Refresh">
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button>
      </header>

      {jira?.refused ? (
        <div className="mx-4 mt-3 flex items-center gap-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span className="flex-1">Jira refused your token: it has expired or been revoked.</span>
          <Button size="sm" className="h-6 text-xs" onClick={() => window.dispatchEvent(new CustomEvent("ao:settings", { detail: "jira" }))}>
            Reconnect
          </Button>
        </div>
      ) : (
        error && <p className="mx-4 mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>
      )}

      {!issues ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Reading your tickets…
        </div>
      ) : issues.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">No open tickets assigned to you.</p>
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* The list */}
          <ScrollArea
            className={cn("w-[42%] max-w-md min-w-72 shrink-0 border-r transition-opacity duration-200", ticketFocused && "opacity-80")}
            onPointerDown={() => setTicketFocused(false)}
            onFocus={() => setTicketFocused(false)}
          >
            {shown.length === 0 ? (
              <p className="py-16 text-center text-sm text-muted-foreground">Nothing matches "{query.trim()}".</p>
            ) : (
              <div className="space-y-4 p-3">
                {GROUPS.map((g) => {
                  const list = shown.filter((i) => i.statusCategory === g.id);
                  if (!list.length) return null;
                  return (
                    <section key={g.id}>
                      <h3 className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                        {g.label} <span className="font-normal">{list.length}</span>
                      </h3>
                      <ul className="space-y-px">
                        {list.map((i) => (
                          <li key={i.key}>
                            <button
                              onClick={() => pick(i.key)}
                              className={cn(
                                "w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60",
                                i.key === selected && "bg-muted hover:bg-muted",
                              )}
                            >
                              <div className="flex items-baseline gap-2">
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{i.key}</span>
                                <span className="min-w-0 flex-1 truncate text-sm">{i.summary}</span>
                                {taskFor.has(i.key) && <span className="shrink-0 text-[10px] text-emerald-400">has task</span>}
                              </div>
                              <div className="mt-0.5 flex gap-2 text-[11px] text-muted-foreground">
                                <span>{i.status}</span>
                                {i.priority && <span className={PRIORITY_COLOR[i.priority.toLowerCase()] ?? ""}>{i.priority}</span>}
                                {i.type && <span>{i.type}</span>}
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })}
              </div>
            )}
          </ScrollArea>

          {/* The ticket */}
          <div className="min-w-0 flex-1" onPointerDown={() => setTicketFocused(true)} onFocus={() => setTicketFocused(true)}>
            {current ? (
              <TicketPane key={current.key} issue={current} task={taskFor.get(current.key)} tasks={tasks} onStartTask={onStartTask} onOpenTask={onOpenTask} onMoved={moved} />
            ) : (
              <p className="py-16 text-center text-sm text-muted-foreground">Pick a ticket.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** In progress first, then to do, each as Jira sent them (most recently changed first). */
function sorted(list: JiraIssue[]): JiraIssue[] {
  return GROUPS.flatMap((g) => list.filter((i) => i.statusCategory === g.id));
}

function TicketPane({
  issue,
  task,
  tasks,
  onStartTask,
  onOpenTask,
  onMoved,
}: {
  issue: JiraIssue;
  task: Task | undefined;
  tasks: Task[];
  onStartTask: (t: JiraIssueDetail) => void;
  onOpenTask: (id: string) => void;
  onMoved: (key: string, status: string, category: JiraIssue["statusCategory"]) => void;
}) {
  const [detail, setDetail] = useState<JiraIssueDetail | null>(details.get(issue.key) ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (details.has(issue.key)) return;
    let live = true;
    daemon
      .jiraIssue(issue.key)
      .then((d) => {
        details.set(issue.key, d);
        if (live) setDetail(d);
      })
      .catch((err) => {
        if (live) setError(errorText(err));
        recheck();
      });
    return () => {
      live = false;
    };
  }, [issue.key]);

  const commented = (c: JiraComment) =>
    setDetail((d) => {
      if (!d) return d;
      const next = { ...d, comments: [...d.comments, c] };
      details.set(issue.key, next);
      return next;
    });

  const updated = issue.updated ? new Date(issue.updated).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : null;

  return (
    <ScrollArea className="h-full">
      <div className="mx-auto max-w-3xl px-6 py-5 duration-150 animate-in fade-in-0">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button onClick={() => openExternally(issue.url)} title="Open in Jira" className="font-mono text-muted-foreground hover:text-foreground hover:underline">
            {issue.key}
          </button>
          <JiraStatusMenu ticketKey={issue.key} onMoved={(now) => onMoved(issue.key, now.status, now.statusCategory)}>
            <button title="Change status" className={cn("flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium transition-opacity hover:opacity-80", STATUS_COLOR[issue.statusCategory])}>
              {issue.status}
              <ChevronDown className="size-3 opacity-70" />
            </button>
          </JiraStatusMenu>
          {issue.priority && <span className={PRIORITY_COLOR[issue.priority.toLowerCase()] ?? "text-muted-foreground"}>{issue.priority}</span>}
          {issue.type && <span className="text-muted-foreground">{issue.type}</span>}
          {issue.project && <span className="text-muted-foreground">· {issue.project}</span>}
          {updated && <span className="text-muted-foreground">· updated {updated}</span>}
        </div>
        <h2 className="mt-2 text-lg leading-snug font-semibold">{issue.summary}</h2>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {task ? (
            <>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => onOpenTask(task.id)}>
                Open task
              </Button>
              <span className="min-w-0 truncate text-xs text-muted-foreground" title={task.title}>
                Linked to <span className="text-foreground/80">{task.title}</span>
              </span>
              <button
                onClick={() => void daemon.setTaskTicket(task.id, null).catch((err) => setError(errorText(err)))}
                title="Unlink this ticket from the task"
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Unlink
              </button>
            </>
          ) : (
            <>
              <Button size="sm" className="h-7 gap-1 text-xs" onClick={() => detail && onStartTask(detail)} disabled={!detail}>
                <Play className="size-3" /> Start task
              </Button>
              <LinkTaskButton ticketKey={issue.key} tasks={tasks} onError={setError} />
            </>
          )}
          <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => openExternally(issue.url)}>
            Open in Jira <ArrowUpRight className="size-3" />
          </Button>
        </div>

        <div className="mt-6 border-t pt-5">
          {error && <p className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
          {!detail ? (
            !error && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Reading the ticket…
              </div>
            )
          ) : (
            <TicketBody detail={detail} onCommented={commented} />
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

/** A ticket's description, acceptance criteria and comments (with a box to post one). */
function TicketBody({ detail, onCommented }: { detail: JiraIssueDetail; onCommented: (c: JiraComment) => void }) {
  return (
    <>
      <h3 className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Description</h3>
      {detail.description ? (
        <Markdown text={detail.description} drafts={false} className="[&>:first-child]:mt-0 [&>:last-child]:mb-0" />
      ) : (
        <p className="text-sm text-muted-foreground">No description.</p>
      )}
      {detail.acceptanceCriteria && (
        <>
          <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Acceptance criteria</h3>
          <div className="rounded-lg border bg-muted/20 px-4 py-3">
            <Markdown text={detail.acceptanceCriteria} drafts={false} className="[&>:first-child]:mt-0 [&>:last-child]:mb-0" />
          </div>
        </>
      )}
      <Comments ticketKey={detail.key} comments={detail.comments} onPosted={onCommented} />
    </>
  );
}

/**
 * The side panel's Ticket tab: the task's Jira ticket beside its chat, read fresh each time the
 * tab is opened (the Issues page's copy shows meanwhile). Status and comments as on that page.
 */
export function TicketTab({ ticketKey }: { ticketKey: string }) {
  const jira = useJiraStatus();
  const [detail, setDetail] = useState<JiraIssueDetail | null>(details.get(ticketKey) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const connected = !!jira?.connected;

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    let live = true;
    daemon
      .jiraIssue(ticketKey)
      .then((d) => {
        details.set(ticketKey, d);
        if (live) setDetail(d);
      })
      .catch((err) => {
        if (live) setError(errorText(err));
        recheck();
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [ticketKey]);
  useEffect(() => {
    setDetail(details.get(ticketKey) ?? null);
    if (connected) return load();
  }, [ticketKey, connected, load]);

  const set = (next: JiraIssueDetail) => {
    details.set(ticketKey, next);
    setDetail(next);
  };

  if (jira && !connected)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <JiraIcon className="size-7 text-muted-foreground/60" />
        <p className="text-sm font-medium">{ticketKey}</p>
        <p className="max-w-64 text-xs leading-relaxed text-muted-foreground">Connect Jira to read this ticket here, comment on it and change its status.</p>
        <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent("ao:settings", { detail: "jira" }))}>
          Connect Jira
        </Button>
      </div>
    );

  const url = detail?.url ?? (jira?.site ? `${jira.site}/browse/${encodeURIComponent(ticketKey)}` : null);
  return (
    <ScrollArea className="h-full">
      <div className="px-4 py-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-muted-foreground">{ticketKey}</span>
          {detail && (
            <JiraStatusMenu ticketKey={ticketKey} onMoved={(now) => set({ ...detail, status: now.status, statusCategory: now.statusCategory })}>
              <button title="Change status" className={cn("flex items-center gap-0.5 rounded px-1.5 py-0.5 font-medium transition-opacity hover:opacity-80", STATUS_COLOR[detail.statusCategory])}>
                {detail.status}
                <ChevronDown className="size-3 opacity-70" />
              </button>
            </JiraStatusMenu>
          )}
          {detail?.priority && <span className={PRIORITY_COLOR[detail.priority.toLowerCase()] ?? "text-muted-foreground"}>{detail.priority}</span>}
          {detail?.type && <span className="text-muted-foreground">{detail.type}</span>}
          <span className="flex-1" />
          <button onClick={() => void load()} disabled={loading} title="Read the ticket again" className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </button>
          {url && (
            <button onClick={() => openExternally(url)} title="Open in Jira" className="flex items-center gap-0.5 rounded px-1 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground">
              Open in Jira <ArrowUpRight className="size-3" />
            </button>
          )}
        </div>
        {detail && <h2 className="mt-2 text-base leading-snug font-semibold">{detail.summary}</h2>}
        <div className="mt-4 border-t pt-4">
          {error && <p className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
          {detail ? (
            <TicketBody detail={detail} onCommented={(c) => set({ ...detail, comments: [...detail.comments, c] })} />
          ) : (
            !error && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Reading the ticket…
              </div>
            )
          )}
        </div>
      </div>
    </ScrollArea>
  );
}

/** The ticket's comments, oldest first, and a box to post one (⌘↩). */
function Comments({ ticketKey, comments, onPosted }: { ticketKey: string; comments: JiraComment[]; onPosted: (c: JiraComment) => void }) {
  const [text, setTextState] = useState(() => commentDrafts.get(ticketKey) ?? "");
  const setText = (t: string) => {
    setTextState(t);
    if (t) commentDrafts.set(ticketKey, t);
    else commentDrafts.delete(ticketKey);
  };
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async () => {
    if (!text.trim() || posting) return;
    setPosting(true);
    setError(null);
    try {
      onPosted(await daemon.jiraComment(ticketKey, text));
      setText("");
    } catch (err) {
      setError(errorText(err));
      recheck();
    } finally {
      setPosting(false);
    }
  };
  return (
    <section className="mt-8">
      <h3 className="mb-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Comments {comments.length > 0 && <span className="font-normal">{comments.length}</span>}
      </h3>
      {comments.length > 0 && (
        <ul className="mb-4 space-y-4">
          {comments.map((c) => (
            <li key={c.id} className="flex gap-3">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                {initials(c.author)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2 text-xs">
                  <span className="font-medium">{c.author}</span>
                  {c.created && <span className="text-muted-foreground">{formatWhen(c.created)}</span>}
                </div>
                {c.body ? (
                  <Markdown text={c.body} drafts={false} className="mt-0.5 [&>:first-child]:mt-0 [&>:last-child]:mb-0" />
                ) : (
                  <p className="mt-0.5 text-sm text-muted-foreground">(empty)</p>
                )}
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
          placeholder="Add a comment…"
          rows={2}
          className="min-h-14 resize-none border-0 bg-transparent text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <div className="flex items-center justify-end gap-2 px-2 pb-2">
          {error && <span className="mr-auto px-1 text-xs text-destructive">{error}</span>}
          <span className="text-[11px] text-muted-foreground">⌘↩</span>
          <Button size="sm" className="h-7 text-xs" onClick={() => void post()} disabled={!text.trim() || posting}>
            {posting ? <Loader2 className="size-3 animate-spin" /> : "Comment"}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** "Sam Lee" → "SL". */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1][0] ?? "") : "")).toUpperCase() || "?";
}

/** Links the ticket to a task you already have (its own ticket, if any, is replaced). */
function LinkTaskButton({ ticketKey, tasks, onError }: { ticketKey: string; tasks: Task[]; onError: (e: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const open_ = tasks.filter((t) => !t.completedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const q = query.trim().toLowerCase();
  const shown = (q ? open_.filter((t) => [t.title, t.ticketKey ?? "", t.name].some((s) => s.toLowerCase().includes(q))) : open_).slice(0, 50);
  const link = (t: Task) => {
    setOpen(false);
    void daemon.setTaskTicket(t.id, ticketKey).catch((err) => onError(errorText(err)));
  };
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), setQuery(""))}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs">
          <Link2 className="size-3" /> Link to task
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-0 p-1 text-xs">
        <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a task" className="mb-1 h-7 text-xs" />
        <div className="max-h-64 overflow-y-auto">
          {shown.length === 0 && <p className="px-2 py-2 text-muted-foreground">No tasks match.</p>}
          {shown.map((t) => (
            <button key={t.id} onClick={() => link(t)} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted">
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              {t.ticketKey && (
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground" title={`Linked to ${t.ticketKey} now: linking replaces it`}>
                  {t.ticketKey}
                </span>
              )}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
