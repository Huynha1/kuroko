// Which projects the sidebar shows. null = everything (no filter); otherwise the
// list of ticked project ids, plus NO_PROJECT for tasks outside any project.
import type { ProjectFilter } from "@/types";

export const NO_PROJECT = "none";

/** Whether tasks of this project (null = no project) are shown. */
export function isShown(filter: ProjectFilter, projectId: string | null): boolean {
  return filter === null || filter.includes(projectId ?? NO_PROJECT);
}

/** The one project shown, if the filter is exactly one project. */
export function singleProject(filter: ProjectFilter): string | null {
  return filter?.length === 1 && filter[0] !== NO_PROJECT ? filter[0] : null;
}

const KEY = "sidebar:projectFilter";

export function loadFilter(): ProjectFilter {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : null;
  } catch {
    return null;
  }
}

export function saveFilter(filter: ProjectFilter) {
  try {
    localStorage.setItem(KEY, JSON.stringify(filter));
  } catch {
    // storage unavailable: the filter just isn't remembered
  }
}
