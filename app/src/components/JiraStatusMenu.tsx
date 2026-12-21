import { useState, type ReactNode } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { daemon, errorText } from "@/lib/daemon";
import { refreshJira } from "@/lib/jira";
import { cn } from "@/lib/utils";
import type { JiraIssue, JiraTransitions } from "@/types";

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
      <PopoverContent align={align} className="w-60 gap-0 p-1 text-xs">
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
            <p className="px-2 pt-1 pb-0.5 text-[10px] font-medium tracking-wide text-muted-foreground uppercase">Move to</p>
            {now.transitions.length === 0 && <p className="px-2 py-1.5 text-muted-foreground">Jira allows no moves from here.</p>}
            {now.transitions.map((t) => (
              <button
                key={t.id}
                onClick={() => void move(t.id)}
                disabled={busy !== null}
                title={t.name !== t.to ? t.name : undefined}
                className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left hover:bg-muted disabled:opacity-60"
              >
                <span className={cn("size-1.5 shrink-0 rounded-full", DOT[t.toCategory])} />
                <span className="min-w-0 flex-1 truncate">{t.to}</span>
                {busy === t.id ? <Loader2 className="size-3 animate-spin" /> : <ArrowRight className="size-3 text-muted-foreground/50" />}
              </button>
            ))}
          </>
        )}
        {footer && <div className="-mx-1 mt-1 border-t px-1 pt-1" onClick={() => setOpen(false)}>{footer}</div>}
      </PopoverContent>
    </Popover>
  );
}
