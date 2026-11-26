import { CircleHelp, ListChecks, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ApprovalRequest } from "@/types";

/** What Claude is waiting on you for: a question, a plan to review, or permission for an action. */
export type WaitKind = "question" | "plan" | "approval";

export const WAIT: Record<WaitKind, { label: string; text: string; ring: string; icon: typeof ShieldAlert }> = {
  question: { label: "Claude has a question", text: "text-sky-400", ring: "bg-sky-500/10 ring-sky-500/50 hover:bg-sky-500/15", icon: CircleHelp },
  plan: { label: "Plan ready for review", text: "text-violet-400", ring: "bg-violet-500/10 ring-violet-500/50 hover:bg-violet-500/15", icon: ListChecks },
  approval: { label: "Needs your approval", text: "text-amber-400", ring: "bg-amber-500/10 ring-amber-500/50 hover:bg-amber-500/15", icon: ShieldAlert },
};

/** The most pressing kind among these requests: an action to approve, then a plan, then a question. */
export function waitKind(requests: ApprovalRequest[]): WaitKind | null {
  if (!requests.length) return null;
  if (requests.some((r) => r.toolName !== "AskUserQuestion" && r.toolName !== "ExitPlanMode")) return "approval";
  if (requests.some((r) => r.toolName === "ExitPlanMode")) return "plan";
  return "question";
}

export function WaitIcon({ kind, className }: { kind: WaitKind; className?: string }) {
  const { icon: Icon, text } = WAIT[kind];
  return <Icon className={cn("size-3.5 shrink-0 animate-pulse", text, className)} />;
}
