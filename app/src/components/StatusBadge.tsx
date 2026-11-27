import { cn } from "@/lib/utils";
import type { TaskStatus } from "@/types";

const styles: Record<TaskStatus, { label: string; dot: string }> = {
  needs_approval: { label: "Needs you", dot: "bg-amber-500" },
  running: { label: "Running", dot: "bg-blue-500 animate-pulse" },
  queued: { label: "Waiting for a free slot", dot: "bg-sky-500/60" },
  error: { label: "Error", dot: "bg-red-500" },
  idle: { label: "Idle", dot: "bg-muted-foreground/50" },
  done: { label: "Done", dot: "bg-emerald-500" },
};

/** Sidebar group order: what needs you first. */
export const STATUS_ORDER: TaskStatus[] = ["needs_approval", "running", "queued", "error", "idle", "done"];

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
