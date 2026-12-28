// Tasks open in their own windows, as the main window keeps track of them. A task is in one
// place at a time: while it's here, the main window doesn't show it (a terminal can only be one
// size, and there'd be two message boxes for one chat). Remembered, so they come back after a
// restart where they were.

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { windowTask } from "@/lib/windowKind";

const KEY = "kuroko.windows";
const BOUNDS_KEY = (taskId: string) => `kuroko.window:${taskId}`;

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function load(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

let tasks: ReadonlySet<string> = windowTask ? new Set() : load();
const listeners = new Set<() => void>();

function save(next: ReadonlySet<string>) {
  tasks = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // they won't come back after a restart
  }
  listeners.forEach((l) => l());
}

export const inOwnWindow = (taskId: string) => tasks.has(taskId);

export function useChatWindows(): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => tasks,
  );
}

export function noteWindow(taskId: string, open: boolean) {
  if (tasks.has(taskId) === open) return;
  const next = new Set(tasks);
  if (open) next.add(taskId);
  else next.delete(taskId);
  save(next);
}

const isPreview = () => !!(window as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__;

/** Opens the task's window, or brings it to the front. `focus: false`: opened again at start-up, behind this one. */
export async function openWindow(taskId: string, title: string, focus = true): Promise<void> {
  if (isPreview()) {
    // One that's open already is only brought forward, as in the app.
    const w = window.open("", `chat-${taskId}`, "width=1100,height=800");
    if (w?.location.href === "about:blank") w.location.href = `/?window=${encodeURIComponent(taskId)}`;
    else if (focus) w?.focus();
    return;
  }
  await invoke("chat_window_open", { task: taskId, title, bounds: savedBounds(taskId), focus });
}

/** Asks the task's window to close ("chat-window-closed" follows). False: it had none. */
export async function closeWindow(taskId: string): Promise<boolean> {
  if (isPreview()) {
    window.open("", `chat-${taskId}`)?.close();
    return true;
  }
  return invoke<boolean>("chat_window_close", { task: taskId });
}

export function savedBounds(taskId: string): Bounds | null {
  try {
    const b = JSON.parse(localStorage.getItem(BOUNDS_KEY(taskId)) ?? "null") as Bounds | null;
    return b && [b.x, b.y, b.width, b.height].every((n) => Number.isFinite(n)) ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
  } catch {
    return null;
  }
}

/** `null`: forgotten (the task was deleted). */
export function saveBounds(taskId: string, b: Bounds | null) {
  try {
    if (b) localStorage.setItem(BOUNDS_KEY(taskId), JSON.stringify(b));
    else localStorage.removeItem(BOUNDS_KEY(taskId));
  } catch {
    // it opens at the usual place
  }
}
