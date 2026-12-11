// Opening a task's dev server (shown in the sidebar and the status line) in its side panel.

import type { DevServer } from "@/types";
import { openSideTab, panelOf, selectSideTab, setPanelOpen } from "@/lib/sidePanel";
import { sameUrl } from "@/lib/links";

export const devUrl = (port: number) => `http://localhost:${port}`;

/** The page in the task's side panel: the tab already showing it, else a new one. */
export function openDevServer(taskId: string, port: number) {
  const url = devUrl(port);
  const open = panelOf(taskId).tabs.find((t) => t.kind === "browser" && t.url && sameUrl(t.url, url));
  if (open) {
    selectSideTab(taskId, open.id);
    setPanelOpen(taskId, true);
  } else openSideTab(taskId, "browser", { url, fresh: true });
}

/** "12 min", "3 h": how long it's been up. */
export function upFor(server: DevServer, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - Date.parse(server.since)) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return h < 24 ? `${h} h ${mins % 60} min` : `${Math.floor(h / 24)} d`;
}

/** Where it runs, for its tooltip. */
export const whereRuns = (s: DevServer) => (s.terminal ? `in ${s.terminal.name}` : "in the background (started by Claude, or a program outside the terminals)");
