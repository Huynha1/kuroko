// Jira, on the app's side: whether it's connected (Settings → Jira), and the text "Start task"
// puts in a new task's message box. The tickets themselves are read by the daemon (jira.ts).

import { useEffect, useSyncExternalStore } from "react";
import { daemon } from "@/lib/daemon";
import type { JiraIssueDetail, JiraStatus } from "@/types";

let status: JiraStatus | null = null;
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

function set(next: JiraStatus | null) {
  status = next;
  listeners.forEach((l) => l());
}

/** Asks the daemon again (after connecting or disconnecting). */
export function refreshJira(): Promise<void> {
  loading ??= daemon
    .jiraStatus()
    .then(set)
    .catch(() => {})
    .finally(() => (loading = null));
  return loading;
}

export function setJiraStatus(next: JiraStatus) {
  set(next);
}

/** Jira's status; null until first read. */
export function useJiraStatus(): JiraStatus | null {
  useEffect(() => {
    if (!status) void refreshJira();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => status,
  );
}

/** The first message for a task started from a ticket: ready to edit, then send. */
export function ticketPrompt(t: JiraIssueDetail): string {
  return [
    `Work on Jira ticket ${t.key}: ${t.summary}`,
    t.url,
    t.description ? `Description:\n\n${t.description}` : null,
    t.acceptanceCriteria ? `Acceptance criteria:\n\n${t.acceptanceCriteria}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}
