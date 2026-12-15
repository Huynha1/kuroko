// Workflow labels for tasks (In progress, In review, Blocked, Done). The daemon
// stores the key; the colours live here, written out in full for Tailwind.
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TaskLabel } from "@/types";

export const LABELS: Record<TaskLabel, { text: string; className: string; dot: string }> = {
  "in-progress": { text: "In progress", className: "bg-sky-500/15 text-sky-300 ring-sky-500/30", dot: "bg-sky-400" },
  "in-review": { text: "In review", className: "bg-violet-500/15 text-violet-300 ring-violet-500/30", dot: "bg-violet-400" },
  blocked: { text: "Blocked", className: "bg-red-500/15 text-red-300 ring-red-500/30", dot: "bg-red-400" },
  done: { text: "Done", className: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30", dot: "bg-emerald-400" },
};

export const LABEL_ORDER: TaskLabel[] = ["in-progress", "in-review", "blocked", "done"];

/** A small coloured pill, e.g. under a task's name in the sidebar. */
export function LabelPill({ label, className, children }: { label: TaskLabel; className?: string; children?: React.ReactNode }) {
  const l = LABELS[label];
  return (
    <span
      className={cn(
        "inline-flex items-center rounded px-1 text-[10px] font-semibold tracking-wide uppercase ring-1 ring-inset",
        l.className,
        className,
      )}
    >
      {l.text}
      {children}
    </span>
  );
}

/** Red "!" shown before an urgent task's name. */
export function UrgentMark({ className }: { className?: string }) {
  return (
    <span title="Urgent" className="flex shrink-0">
      <CircleAlert className={cn("size-3.5 text-red-500", className)} />
    </span>
  );
}
