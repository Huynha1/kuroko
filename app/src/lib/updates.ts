import { useSyncExternalStore } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

/**
 * Updates from GitHub releases. The app checks quietly on launch and every few
 * hours; a newer published release downloads in the background, then the app
 * offers to restart into it. Drafts and pre-releases never reach it (the updater
 * reads the latest release only). Dev builds and the browser preview skip it.
 */
export type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "current" }
  | { status: "downloading"; version: string; progress: number | null }
  | { status: "ready"; version: string; notes: string | null }
  | { status: "installing"; version: string }
  | { status: "error"; message: string };

let state: UpdateState = { status: "idle" };
let pending: Update | null = null;
let dismissed: string | null = null;
const listeners = new Set<() => void>();
const set = (s: UpdateState) => {
  state = s;
  for (const l of listeners) l();
};

export const updatesEnabled = import.meta.env.PROD && "__TAURI_INTERNALS__" in window;

/** Looks for a newer release and downloads it. `quiet`: a failed check isn't shown (offline, say). */
export async function checkForUpdate(quiet = false): Promise<void> {
  if (!updatesEnabled || state.status === "checking" || state.status === "downloading" || state.status === "installing") return;
  if (state.status === "ready") return;
  set({ status: "checking" });
  try {
    const update = await check();
    if (!update) return set({ status: "current" });
    let total: number | null = null;
    let got = 0;
    set({ status: "downloading", version: update.version, progress: null });
    await update.download((e) => {
      if (e.event === "Started") total = e.data.contentLength ?? null;
      if (e.event === "Progress") {
        got += e.data.chunkLength;
        set({ status: "downloading", version: update.version, progress: total ? got / total : null });
      }
    });
    pending = update;
    set({ status: "ready", version: update.version, notes: update.body ?? null });
  } catch (err) {
    set(quiet ? { status: "idle" } : { status: "error", message: err instanceof Error ? err.message : String(err) });
  }
}

/** Puts the downloaded version in place and restarts into it. */
export async function restartToUpdate(): Promise<void> {
  if (!pending || state.status !== "ready") return;
  const version = state.version;
  set({ status: "installing", version });
  try {
    await pending.install();
    await relaunch();
  } catch (err) {
    set({ status: "error", message: err instanceof Error ? err.message : String(err) });
  }
}

/** Hides the notice for this version until the next launch (Settings → About still offers it). */
export function dismissUpdate() {
  if (state.status !== "ready") return;
  dismissed = state.version;
  // A new object: useUpdate's snapshot is `state`, so without a change React saw nothing to
  // redraw and the notice stayed up (✕ and Later did nothing).
  set({ ...state });
}

export function useUpdate(): { state: UpdateState; dismissed: boolean } {
  const s = useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
  return { state: s, dismissed: s.status === "ready" && dismissed === s.version };
}

/** Starts the background checks: shortly after launch, then every 6 hours. */
export function startUpdateChecks() {
  if (!updatesEnabled) return;
  setTimeout(() => void checkForUpdate(true), 15_000);
  setInterval(() => void checkForUpdate(true), 6 * 60 * 60_000);
}
