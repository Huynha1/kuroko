// Whether the sidebar is hidden to its slim rail, remembered across restarts. Kept outside App:
// in its state, each hide or show drew the whole app again (the open task, its chat, the side
// panel), which took far longer than the slide itself. Only what depends on it reads it.

import { useSyncExternalStore, type ReactNode } from "react";

const KEY = "sidebar:collapsed";
let collapsed = (() => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();

export const sidebarCollapsed = () => collapsed;

export function setSidebarCollapsed(v: boolean) {
  if (v === collapsed) return;
  collapsed = v;
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    // storage unavailable: just not remembered
  }
  listeners.forEach((l) => l());
}

export function useSidebarCollapsed(): boolean {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, sidebarCollapsed);
}

/** The sidebar, or its rail while hidden. */
export function SidebarOr({ rail, children }: { rail: ReactNode; children: ReactNode }) {
  return useSidebarCollapsed() ? rail : children;
}
