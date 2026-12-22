import { useState, type ReactNode } from "react";
import { Check, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { refreshJira } from "@/lib/jira";
import { cn } from "@/lib/utils";
import type { JiraIssue, JiraTransition, JiraTransitions } from "@/types";

export const STATUS_COLOR: Record<JiraIssue["statusCategory"], string> = {
  todo: "bg-muted text-muted-foreground",
  doing: "bg-sky-500/15 text-sky-300",
  done: "bg-emerald-500/15 text-emerald-300",
};

const DOT: Record<JiraIssue["statusCategory"], string> = {
  todo: "bg-muted-foreground/60",
  doing: "bg-sky-400",
  done: "bg-emerald-400",
};

/**
 * The moves in groups, as a board's columns usually are: to do, in progress, in review, testing,
 * done. Jira's category (to do / in progress / done) decides most of it; in-progress statuses are
 * split further by name ("…Review…" → In review; "…Test…" or QA → Testing). Jira's order is kept
 * inside each group. Exported for the tests.
 */
export function groupMoves(moves: JiraTransition[]): { label: string; moves: JiraTransition[] }[] {
  const groupOf = (t: JiraTransition) =>
    t.toCategory === "todo" ? "To do" : t.toCategory === "done" ? "Done" : /review/i.test(t.to) ? "In review" : /\btest|\bqa\b|testing/i.test(t.to) ? "Testing" : "In progress";
  const order = ["To do", "In progress", "In review", "Testing", "Done"];
  return order.map((label) => ({ label, moves: moves.filter((t) => groupOf(t) === label) })).filter((g) => g.moves.length);
}

/**
 * A ticket's status menu: the moves its Jira workflow allows from where it is (read when opened),
 * one click to move it. `children` is the button that opens it; `footer` goes under the moves.
 */
export function JiraStatusMenu({
  ticketKey,
  children,
  footer,
  onMoved,
  align = "start",
}: {
  ticketKey: string;
  children: ReactNode;
  footer?: ReactNode;
  onMoved?: (now: JiraTransitions) => void;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<JiraTransitions | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setNow(null);
    setError(null);
    daemon
      .jiraTransitions(ticketKey)
      .then(setNow)
      .catch((err) => {
        setError(errorText(err));
        void refreshJira();
      });
  };

  const move = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const after = await daemon.jiraTransition(ticketKey, id);
      setNow(after);
      onMoved?.(after);
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
      void refreshJira();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) load();
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="max-h-[min(70vh,32rem)] w-52 gap-0 overflow-y-auto p-1 text-xs">
        <div className="flex items-center gap-1.5 px-2 pt-1 pb-1.5 text-muted-foreground">
          <span className="font-mono">{ticketKey}</span>
          {now && (
            <>
              <span>·</span>
              <span className={cn("rounded px-1.5 py-0.5 font-medium", STATUS_COLOR[now.statusCategory])}>{now.status}</span>
            </>
          )}
        </div>
        {!now && !error && (
          <div className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Reading the ticket…
          </div>
        )}
        {error && <p className="mx-1 mb-1 rounded-sm bg-destructive/10 px-2 py-1.5 text-destructive">{error}</p>}
        {now && (
          <>
            {now.transitions.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">Jira allows no moves from here.</p>}
            {groupMoves(now.transitions).map((g, i) => (
              <div key={g.label} className={cn(i > 0 && "mt-1 border-t pt-1")}>
                <p className="px-2 pt-1 pb-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">{g.label}</p>
                {g.moves.map((t) => {
                  // Some workflows offer the status it's already in: shown ticked, nothing to do.
                  const here = t.to === now.status;
                  return (
                    <button
                      key={t.id}
                      onClick={() => !here && void move(t.id)}
                      disabled={busy !== null || here}
                      title={t.name !== t.to ? t.name : undefined}
                      className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left disabled:opacity-60", here ? "cursor-default" : "hover:bg-muted")}
                    >
                      <span className={cn("size-1.5 shrink-0 rounded-full", DOT[t.toCategory])} />
                      <span className="min-w-0 flex-1 truncate">{t.to}</span>
                      {busy === t.id ? <Loader2 className="size-3 animate-spin" /> : here ? <Check className="size-3 text-muted-foreground" /> : null}
                    </button>
                  );
                })}
              </div>
            ))}
          </>
        )}
        {footer && <div className="-mx-1 mt-1 border-t px-1 pt-1" onClick={() => setOpen(false)}>{footer}</div>}
      </PopoverContent>
    </Popover>
  );
}
