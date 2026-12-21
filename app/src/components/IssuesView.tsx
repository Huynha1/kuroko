import { useCallback, useEffect, useMemo, useState } from "react";
import { JiraIcon } from "@/components/JiraIcon";
import { ArrowUpRight, Check, ChevronDown, Link2, ListFilter, Loader2, Play, RefreshCw, Search, Zap } from "lucide-react";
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
import type { JiraAssignee, JiraComment, JiraIssue, JiraIssueDetail, JiraParent, JiraSprintView, Task } from "@/types";

const GROUPS: { id: JiraIssue["statusCategory"]; label: string }[] = [
  { id: "doing", label: "In progress" },
  { id: "todo", label: "To do" },
];
/** The Sprint view has done tickets too: last, dimmed. */
const SPRINT_GROUPS: typeof GROUPS = [...GROUPS, { id: "done", label: "Done" }];

type Mode = "mine" | "sprint";
const MODE_KEY = "kuroko.issues.mode";
const SPRINT_KEY = "kuroko.issues.sprint";
const STATUS_KEY = "kuroko.issues.statuses";
/** The Status filter's ticks, per view, as you left them. */
const storedStatuses = (): Record<Mode, string[]> => {
  try {
    const v = JSON.parse(localStorage.getItem(STATUS_KEY) ?? "{}") as Partial<Record<Mode, unknown>>;
    const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
    return { mine: list(v.mine), sprint: list(v.sprint) };
  } catch {
    return { mine: [], sprint: [] };
  }
};
const storedMode = (): Mode => {
  try {
    return localStorage.getItem(MODE_KEY) === "sprint" ? "sprint" : "mine";
  } catch {
    return "mine";
  }
};
/** The sprint you picked last (when you're in more than one). */
const rememberedSprint = (): number | null => {
  try {
    const n = Number(localStorage.getItem(SPRINT_KEY));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
};

const PRIORITY_COLOR: Record<string, string> = {
  highest: "text-red-400",
  high: "text-orange-400",
  medium: "text-yellow-400",
  low: "text-sky-400",
  lowest: "text-muted-foreground",
};

// Kept while the app runs: going back to Issues shows the last list (and tickets read) at once.
let cached: JiraIssue[] | null = null;
let cachedSprint: JiraSprintView | null = null;
let lastMode: Mode = storedMode();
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
  const [mode, setModeState] = useState<Mode>(lastMode);
  const [issues, setIssues] = useState<JiraIssue[] | null>(cached);
  const [view, setView] = useState<JiraSprintView | null>(cachedSprint);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** Statuses ticked in the Status filter, per view; empty: all. */
  const [statusPick, setStatusPick] = useState<Record<Mode, string[]>>(storedStatuses);
  const [selected, setSelected] = useState<string | null>(lastSelected);
  // The ticket side has focus: the list dims a little (it stays as is the other way round).
  const [ticketFocused, setTicketFocused] = useState(false);

  const setMode = (m: Mode) => {
    lastMode = m;
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
    setModeState(m);
  };

  const load = useCallback(async (m: Mode, sprintId?: number) => {
    setLoading(true);
    setError(null);
    try {
      if (m === "mine") {
        const list = await daemon.jiraIssues();
        cached = list;
        setIssues(list);
      } else {
        const v = await daemon.jiraSprint(sprintId ?? rememberedSprint() ?? undefined);
        cachedSprint = v;
        setView(v);
      }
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
    if (connected) void load(mode);
  }, [connected, mode, load]);

  const pickSprint = (id: number) => {
    try {
      localStorage.setItem(SPRINT_KEY, String(id));
    } catch {}
    void load("sprint", id);
  };

  const list = mode === "mine" ? issues : (view?.issues ?? null);
  const groups = mode === "mine" ? GROUPS : SPRINT_GROUPS;

  /** A ticket moved (its status menu): the list and its open ticket show the new status. */
  const moved = (key: string, status: string, statusCategory: JiraIssue["statusCategory"]) => {
    const bump = (l: JiraIssue[]) => l.map((i) => (i.key === key ? { ...i, status, statusCategory } : i));
    if (issues) setIssues((cached = bump(issues)));
    if (view) setView((cachedSprint = { ...view, issues: bump(view.issues) }));
    const d = details.get(key);
    if (d) details.set(key, { ...d, status, statusCategory });
  };

  const pick = (key: string | null) => {
    lastSelected = key;
    setSelected(key);
  };
  // The first ticket shows until you pick one.
  useEffect(() => {
    if (list?.length && (!selected || !list.some((i) => i.key === selected))) pick(sortedBy(list, groups)[0]?.key ?? null);
  }, [list, selected, groups]);

  // Open tasks by ticket: "Open task" instead of starting a second one.
  const taskFor = useMemo(() => {
    const m = new Map<string, Task>();
    for (const t of tasks) if (t.ticketKey && !t.completedAt && !m.has(t.ticketKey)) m.set(t.ticketKey, t);
    return m;
  }, [tasks]);

  const picked = statusPick[mode];
  const setPicked = (next: string[]) => {
    const all = { ...statusPick, [mode]: next };
    try {
      localStorage.setItem(STATUS_KEY, JSON.stringify(all));
    } catch {}
    setStatusPick(all);
  };
  // The statuses in this list, in board order (to do, in progress, done), with how many each.
  const statuses = useMemo(() => {
    const m = new Map<string, { n: number; category: JiraIssue["statusCategory"] }>();
    for (const i of list ?? []) m.set(i.status, { n: (m.get(i.status)?.n ?? 0) + 1, category: i.statusCategory });
    const order = { todo: 0, doing: 1, done: 2 };
    return [...m.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => order[a.category] - order[b.category]);
  }, [list]);
  // A status ticked earlier that this list doesn't have is ignored, not "nothing matches".
  const activePick = picked.filter((x) => statuses.some((st) => st.name === x));

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const byStatus = activePick.length ? (list ?? []).filter((i) => activePick.includes(i.status)) : (list ?? []);
    if (!q) return byStatus;
    return byStatus.filter((i) =>
      [i.key, i.summary, i.status, i.project ?? "", i.type ?? "", i.parent?.summary ?? "", i.parent?.key ?? "", i.assignee?.name ?? "", i.assignee?.me ? "me you mine" : ""].some((s) =>
        s.toLowerCase().includes(q),
      ),
    );
  }, [list, query, activePick.join("\u0000")]);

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

  const current = list?.find((i) => i.key === selected) ?? null;
  const empty =
    mode === "mine" ? (
      <p className="py-16 text-center text-sm text-muted-foreground">No open tickets assigned to you.</p>
    ) : (
      <div className="mx-auto max-w-sm py-16 text-center">
        <p className="text-sm font-medium">No active sprint found</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Kuroko finds your team's sprint from the tickets assigned to you. Once one of yours is in an active sprint (or your projects have one), it shows here.
        </p>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center gap-3 border-b px-4">
        <JiraIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="text-sm font-medium">Issues</span>
        <ModeSwitch mode={mode} onChange={setMode} />
        <span className="truncate text-xs text-muted-foreground">
          {mode === "mine" ? `assigned to you${issues ? ` · ${issues.length}` : ""}` : view?.sprint ? `your team's sprint · ${view.issues.length}` : ""}
        </span>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void load(mode, view?.sprint?.id)} disabled={loading} title="Refresh" aria-label="Refresh">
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

      {!list ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {mode === "mine" ? "Reading your tickets…" : "Finding your team's sprint…"}
        </div>
      ) : list.length === 0 ? (
        empty
      ) : (
        <div className="flex min-h-0 flex-1">
          {/* The list: the sprint (Sprint view), the filter, then the tickets by status. */}
          <div
            className={cn("flex w-[42%] max-w-md min-w-72 shrink-0 flex-col border-r transition-opacity duration-200", ticketFocused && "opacity-80")}
            onPointerDown={() => setTicketFocused(false)}
            onFocus={() => setTicketFocused(false)}
          >
            {mode === "sprint" && view?.sprint && <SprintCard view={view} onPick={pickSprint} />}
            <div className="flex shrink-0 gap-1.5 px-3 pt-3 pb-1">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={mode === "mine" ? "Filter tickets" : "Filter by ticket, epic or person"}
                  className="h-7 pl-7 text-xs"
                />
              </div>
              <StatusFilter statuses={statuses} picked={activePick} onChange={setPicked} />
            </div>
            <ScrollArea className="min-h-0 flex-1">
              {shown.length === 0 ? (
                <div className="py-16 text-center text-sm text-muted-foreground">
                  <p>{query.trim() ? `Nothing matches "${query.trim()}"${activePick.length ? " in the statuses picked" : ""}.` : "No tickets in the statuses picked."}</p>
                  {activePick.length > 0 && (
                    <button onClick={() => setPicked([])} className="mt-1 text-xs underline underline-offset-2 hover:text-foreground">
                      Show all statuses
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4 p-3 pt-2">
                  {groups.map((g) => {
                    const inGroup = shown.filter((i) => i.statusCategory === g.id);
                    if (!inGroup.length) return null;
                    return (
                      <section key={g.id}>
                        <h3 className="mb-1 px-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                          {g.label} <span className="font-normal">{inGroup.length}</span>
                        </h3>
                        <ul className={cn("space-y-px", g.id === "done" && "opacity-60")}>
                          {inGroup.map((i) => (
                            <li key={i.key}>
                              <button
                                onClick={() => pick(i.key)}
                                className={cn("w-full rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted/60", i.key === selected && "bg-muted hover:bg-muted")}
                              >
                                <div className="flex items-baseline gap-2">
                                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{i.key}</span>
                                  <span className="min-w-0 flex-1 truncate text-sm">{i.summary}</span>
                                  {taskFor.has(i.key) && <span className="shrink-0 text-[10px] text-emerald-400">has task</span>}
                                  {i.assignee !== undefined && <Assignee who={i.assignee} />}
                                </div>
                                <div className="mt-0.5 flex min-w-0 gap-2 text-[11px] text-muted-foreground">
                                  <span className="shrink-0">{i.status}</span>
                                  {i.priority && <span className={cn("shrink-0", PRIORITY_COLOR[i.priority.toLowerCase()] ?? "")}>{i.priority}</span>}
                                  {i.type && <span className="shrink-0">{i.type}</span>}
                                  {i.parent && (
                                    <span className={cn("flex min-w-0 items-center gap-0.5", i.parent.epic && "text-violet-400/90")} title={`${i.parent.epic ? "Epic" : "Parent"} ${i.parent.key}: ${i.parent.summary}`}>
                                      {i.parent.epic && <Zap className="size-2.5 shrink-0" />}
                                      <span className="truncate">{i.parent.summary}</span>
                                    </span>
                                  )}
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
          </div>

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

/** Status: tick the statuses to show (none ticked: all of them). */
function StatusFilter({
  statuses,
  picked,
  onChange,
}: {
  statuses: { name: string; n: number; category: JiraIssue["statusCategory"] }[];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const label = picked.length === 0 ? "All statuses" : picked.length === 1 ? picked[0] : `${picked.length} statuses`;
  const toggle = (name: string) => onChange(picked.includes(name) ? picked.filter((x) => x !== name) : [...picked, name]);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          title="Show only tickets in some statuses"
          className={cn(
            "flex h-7 max-w-40 shrink-0 items-center gap-1 rounded-md border px-2 text-xs transition-colors hover:bg-muted/60",
            picked.length ? "border-sky-500/50 text-sky-300" : "text-muted-foreground",
          )}
        >
          <ListFilter className="size-3.5 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-3 shrink-0 opacity-70" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 gap-0 p-1 text-xs">
        {statuses.map((st) => (
          <button key={st.name} onClick={() => toggle(st.name)} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted">
            <span className={cn("flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border", picked.includes(st.name) && "border-sky-500 bg-sky-500 text-white")}>
              {picked.includes(st.name) && <Check className="size-2.5" />}
            </span>
            <span className={cn("min-w-0 flex-1 truncate rounded px-1.5 py-0.5", STATUS_COLOR[st.category])}>{st.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{st.n}</span>
          </button>
        ))}
        {picked.length > 0 && (
          <>
            <div className="my-1 h-px bg-border" />
            <button onClick={() => onChange([])} className="w-full rounded-sm px-2 py-1.5 text-left text-muted-foreground hover:bg-muted hover:text-foreground">
              Show all statuses
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Mine | Sprint, in the header. */
function ModeSwitch({ mode, onChange }: { mode: Mode; onChange: (m: Mode) => void }) {
  return (
    <div role="tablist" className="flex shrink-0 items-center rounded-md bg-muted/60 p-0.5 text-xs">
      {(["mine", "sprint"] as const).map((m) => (
        <button
          key={m}
          role="tab"
          aria-selected={mode === m}
          onClick={() => onChange(m)}
          title={m === "mine" ? "Your open tickets" : "Every ticket in your team's active sprint"}
          className={cn("rounded px-2 py-0.5 transition-colors", mode === m ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {m === "mine" ? "Mine" : "Sprint"}
        </button>
      ))}
    </div>
  );
}

/** The sprint at the top of the list: its name (a menu when you're in more than one), days left, goal, and how much is done. */
function SprintCard({ view, onPick }: { view: JiraSprintView; onPick: (id: number) => void }) {
  const s = view.sprint!;
  const total = view.issues.length;
  const done = view.issues.filter((i) => i.statusCategory === "done").length;
  const doing = view.issues.filter((i) => i.statusCategory === "doing").length;
  const days = s.endDate ? Math.ceil((new Date(s.endDate).getTime() - Date.now()) / 86_400_000) : null;
  const left = days === null ? null : days < 0 ? "ended" : days === 0 ? "ends today" : `${days} day${days === 1 ? "" : "s"} left`;
  return (
    <div className="shrink-0 border-b px-3 py-2.5">
      <div className="flex items-center gap-2">
        {view.sprints.length > 1 ? (
          <select
            value={s.id}
            onChange={(e) => onPick(Number(e.target.value))}
            title="You're in more than one active sprint: pick the one to show"
            className="min-w-0 flex-1 truncate rounded bg-transparent text-sm font-medium outline-none hover:bg-muted/60"
          >
            {view.sprints.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{s.name}</span>
        )}
        {left && <span className={cn("shrink-0 text-[11px]", days !== null && days <= 2 ? "text-orange-400" : "text-muted-foreground")}>{left}</span>}
      </div>
      {s.goal && (
        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground" title={s.goal}>
          {s.goal}
        </p>
      )}
      {total > 0 && (
        <div className="mt-2 flex items-center gap-2" title={`${done} done, ${doing} in progress, ${total - done - doing} to do`}>
          <div className="flex h-1.5 min-w-0 flex-1 gap-px overflow-hidden rounded-full bg-muted">
            <div className="bg-emerald-500" style={{ width: `${(done / total) * 100}%` }} />
            <div className="bg-sky-500" style={{ width: `${(doing / total) * 100}%` }} />
          </div>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
            {done}/{total} done
          </span>
        </div>
      )}
    </div>
  );
}

/** Who a ticket is assigned to: their initials (you: highlighted). */
function Assignee({ who }: { who: JiraAssignee | null }) {
  if (!who)
    return (
      <span title="Unassigned" className="flex size-5 shrink-0 items-center justify-center self-center rounded-full border border-dashed text-[9px] text-muted-foreground">
        ?
      </span>
    );
  return (
    <span
      title={who.me ? `${who.name} (you)` : who.name}
      className={cn(
        "flex size-5 shrink-0 items-center justify-center self-center rounded-full text-[9px] font-medium",
        who.me ? "bg-sky-500/25 text-sky-300 ring-1 ring-sky-500/60" : "bg-muted text-muted-foreground",
      )}
    >
      {initials(who.name)}
    </span>
  );
}

/** By group (in progress first), each as Jira sent them (most recently changed, or sprint rank). */
function sortedBy(list: JiraIssue[], groups: typeof GROUPS): JiraIssue[] {
  return groups.flatMap((g) => list.filter((i) => i.statusCategory === g.id));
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
          {issue.assignee !== undefined && (
            <span className="text-muted-foreground">· {issue.assignee ? (issue.assignee.me ? "assigned to you" : `assigned to ${issue.assignee.name}`) : "unassigned"}</span>
          )}
        </div>
        {issue.parent && <ParentLink parent={issue.parent} className="mt-2" />}
        <h2 className={cn("text-lg leading-snug font-semibold", issue.parent ? "mt-1" : "mt-2")}>{issue.summary}</h2>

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
        {detail?.parent && <ParentLink parent={detail.parent} className="mt-2" />}
        {detail && <h2 className={cn("text-base leading-snug font-semibold", detail.parent ? "mt-1" : "mt-2")}>{detail.summary}</h2>}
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

/** A ticket's epic (or parent ticket) above its title, as Jira shows it; opens it in Jira. */
function ParentLink({ parent, className }: { parent: JiraParent; className?: string }) {
  return (
    <button
      onClick={() => openExternally(parent.url)}
      title={`${parent.epic ? "Epic" : "Parent"} ${parent.key}: open in Jira`}
      className={cn("flex max-w-full min-w-0 items-center gap-1 text-xs hover:underline", parent.epic ? "text-violet-400" : "text-muted-foreground", className)}
    >
      {parent.epic && <Zap className="size-3 shrink-0" />}
      <span className="truncate">{parent.summary}</span>
      <span className="shrink-0 font-mono text-[10px] opacity-70">{parent.key}</span>
    </button>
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
