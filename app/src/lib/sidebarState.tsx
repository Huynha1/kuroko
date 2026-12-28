// Whether the sidebar is hidden to its slim rail, remembered across restarts. Kept outside App:
// in its state, each hide or show drew the whole app again (the open task, its chat, the side
// panel), which took far longer than the slide itself. Only what depends on it reads it.

import { useSyncExternalStore, type ReactNode } from "react";
import { windowTask } from "@/lib/windowKind";

const KEY = "sidebar:collapsed";
// A task's own window has no sidebar at all.
let collapsed = !!windowTask || (() => {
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

/** The sidebar, with its rail over it while hidden. The sidebar stays loaded and drawn underneath
 *  (`inert`: no clicks, keys or screen reader): made or hidden anew, its titles appeared one by one. */
export function SidebarOr({ rail, children }: { rail: ReactNode; children: ReactNode }) {
  const hidden = useSidebarCollapsed();
  return (
    <div className="relative isolate h-full">
      <div className="h-full" inert={hidden} aria-hidden={hidden || undefined}>
        {children}
      </div>
      {hidden && <div className="absolute inset-0 z-50 bg-sidebar">{rail}</div>}
    </div>
  );
}
