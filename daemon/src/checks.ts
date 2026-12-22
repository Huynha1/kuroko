// A pull request's checks, sorted into what you can do about each: a real failure (a GitHub
// Actions job with a log Claude can read and fix), one that needs a person (a run or deployment
// waiting for approval), one cancelled or timed out (usually flaky or replaced: re-run it), still
// running, passed or skipped. Used by the git bar (ship.ts) and the Pull request tab (taskPr.ts).

import type { MergeState, TaskPrCheck } from "./protocol.ts";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** One entry of `gh pr view --json statusCheckRollup`: a check run (Actions, apps) or a commit status. */
export function checkOf(c: Record<string, unknown>): TaskPrCheck {
  const status = str(c.status).toUpperCase();
  // A commit status has `state`; a check run has `status`, and `conclusion` once completed.
  const raw = (str(c.state) || (status === "COMPLETED" ? str(c.conclusion) : status) || "PENDING").toUpperCase();
  const state: TaskPrCheck["state"] = ["SUCCESS", "NEUTRAL"].includes(raw)
    ? "pass"
    : raw === "SKIPPED"
      ? "skipped"
      : // Held for a person: a workflow run waiting for approval, a deployment waiting for a reviewer.
        raw === "ACTION_REQUIRED" || raw === "WAITING"
        ? "blocked"
        : ["CANCELLED", "TIMED_OUT", "STALE"].includes(raw)
          ? "cancelled"
          : ["FAILURE", "ERROR", "STARTUP_FAILURE"].includes(raw)
            ? "fail"
            : "pending";
  const url = str(c.detailsUrl) || str(c.targetUrl) || null;
  return { name: str(c.name) || str(c.context) || "Check", workflow: str(c.workflowName) || null, state, url, actions: !!url && /\/actions\/runs\/\d+/.test(url) };
}

/** `mergeStateStatus` as Kuroko says it. */
export function mergeStateOf(raw: unknown): MergeState {
  const v = typeof raw === "string" ? raw.toUpperCase() : "";
  return v === "CLEAN" ? "clean" : v === "UNSTABLE" ? "unstable" : v === "BLOCKED" ? "blocked" : v === "BEHIND" ? "behind" : v === "DIRTY" ? "dirty" : v === "DRAFT" ? "draft" : v === "HAS_HOOKS" ? "hooks" : "unknown";
}

/**
 * Marks the checks the repo requires before merging, from `gh pr checks --required --json
 * name,workflow` (matched by name, and by workflow when both have one). `required`: null when gh
 * couldn't say (then nothing is marked, and `requiredKnown` is false).
 */
export function markRequired(checks: TaskPrCheck[], required: { name: string; workflow: string }[] | null): { checks: TaskPrCheck[]; requiredKnown: boolean } {
  if (!required) return { checks, requiredKnown: false };
  const is = (c: TaskPrCheck) => required.some((r) => r.name === c.name && (!r.workflow || !c.workflow || r.workflow === c.workflow));
  return { checks: checks.map((c) => ({ ...c, required: is(c) })), requiredKnown: true };
}

/** GitHub Actions run ids worth re-running: failed or cancelled (from their links). */
export function failedRunIds(checks: TaskPrCheck[]): string[] {
  return [...new Set(checks.flatMap((c) => ((c.state === "fail" || c.state === "cancelled") && c.url ? [c.url.match(/\/actions\/runs\/(\d+)/)?.[1] ?? ""] : [])).filter(Boolean))];
}
