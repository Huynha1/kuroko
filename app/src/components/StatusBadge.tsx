import { cn } from "@/lib/utils";
import type { TaskStatus } from "@/types";

const styles: Record<TaskStatus, { label: string; dot: string }> = {
  running: { label: "Running", dot: "bg-blue-500 animate-pulse" },
  needs_approval: { label: "Needs approval", dot: "bg-amber-500" },
  idle: { label: "Idle", dot: "bg-muted-foreground/50" },
  done: { label: "Done", dot: "bg-emerald-500" },
  error: { label: "Error", dot: "bg-red-500" },
};

export function StatusDot({ status, className }: { status: TaskStatus; className?: string }) {
  return (
    <span
      title={styles[status].label}
      className={cn("inline-block size-2 shrink-0 rounded-full", styles[status].dot, className)}
    />
  );
}

export function statusLabel(status: TaskStatus) {
  return styles[status].label;
}
