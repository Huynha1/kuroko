// A chat's background work still running (Claude Code's own live list): subagents, and the
// shell commands and Monitors that aren't subagents but keep going after the turn too.

import type { BackgroundTask } from "@/types";

export type BackgroundKind = "subagent" | "monitor" | "command";

export function kindOf(t: BackgroundTask): BackgroundKind {
  if (t.type === "local_agent" || t.type === "local_workflow" || t.type === "remote_agent") return "subagent";
  if (/monitor/i.test(t.type)) return "monitor";
  return "command";
}

const NAMES: Record<BackgroundKind, [string, string]> = {
  subagent: ["subagent", "subagents"],
  command: ["background command", "background commands"],
  monitor: ["monitor", "monitors"],
};

/**
 * "2 subagents and 3 monitors still running: …", for the chat's waiting line. `count` is
 * the total, for a daemon that doesn't list them (they're then all called subagents).
 */
export function backgroundLabel(tasks: BackgroundTask[] | undefined, count: number): string {
  const counts: Record<BackgroundKind, number> = { subagent: 0, command: 0, monitor: 0 };
  if (tasks?.length) for (const t of tasks) counts[kindOf(t)]++;
  else counts.subagent = count;
  const parts = (["subagent", "command", "monitor"] as BackgroundKind[])
    .filter((k) => counts[k] > 0)
    .map((k) => `${counts[k]} ${NAMES[k][counts[k] === 1 ? 0 : 1]}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0];
  const total = counts.subagent + counts.command + counts.monitor;
  const verb = total === 1 ? "is" : "are";
  return counts.subagent
    ? `${list} still working: Claude picks up their reports when they finish`
    : `${list} still running: Claude ${verb === "is" ? "is told when it finishes" : "is told as each finishes"}`;
}

/**
 * The one background task, named, for the chat's waiting line: what kind it is, and its
 * description (a command's own text). Null when there are several (they're counted instead).
 */
export function singleBackground(tasks: BackgroundTask[] | undefined): { lead: string; what: string; mono: boolean } | null {
  if (tasks?.length !== 1) return null;
  const t = tasks[0];
  const kind = kindOf(t);
  return {
    lead: kind === "subagent" ? "Subagent still working:" : kind === "monitor" ? "Monitor still watching:" : "Running in the background:",
    what: t.description,
    mono: kind !== "subagent",
  };
}
