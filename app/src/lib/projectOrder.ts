// The order projects show in: the user's own (dragged in the sidebar), or A to Z.
// Kept on this Mac (it's how the sidebar looks, not part of the projects), and used
// everywhere projects are listed, so the filter and pickers match the sidebar.

import { useMemo, useSyncExternalStore } from "react";
import type { Project } from "@/types";

const ORDER_KEY = "kuroko.projectOrder";
const SORT_KEY = "kuroko.projectSort";

export type ProjectSort = "manual" | "alphabetical";

const read = <T,>(key: string, fallback: T): T => {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // kept for this session only
  }
};

let order: string[] = read<string[]>(ORDER_KEY, []);
let sort: ProjectSort = read<ProjectSort>(SORT_KEY, "manual") === "alphabetical" ? "alphabetical" : "manual";
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

const byTitle = (a: Project, b: Project) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });

/**
 * Projects in display order. Manual: the dragged order, with projects it doesn't
 * know yet (new ones) after them, A to Z. Until anything is dragged that's simply A to Z.
 */
export function orderProjects(projects: Project[], ids: string[] = order, how: ProjectSort = sort): Project[] {
  const az = [...projects].sort(byTitle);
  if (how === "alphabetical") return az;
  const at = new Map(ids.map((id, i) => [id, i]));
  const known = az.filter((p) => at.has(p.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...known, ...az.filter((p) => !at.has(p.id))];
}

export function useOrderedProjects(projects: Project[]): Project[] {
  const ids = useSyncExternalStore(subscribe, () => order);
  const how = useSyncExternalStore(subscribe, () => sort);
  return useMemo(() => orderProjects(projects, ids, how), [projects, ids, how]);
}

/** Moves a project to `index` in the given (displayed) list, and remembers the whole order. */
export function moveProject(shown: Project[], id: string, index: number) {
  const ids = shown.map((p) => p.id).filter((x) => x !== id);
  ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id);
  order = ids;
  write(ORDER_KEY, ids);
  notify();
}

export function useProjectSort(): ProjectSort {
  return useSyncExternalStore(subscribe, () => sort);
}

export function setProjectSort(next: ProjectSort) {
  sort = next;
  write(SORT_KEY, next);
  notify();
}
