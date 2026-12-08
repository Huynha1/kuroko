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
  /** `rechecking`: looking for a newer one than this (it stays ready meanwhile); `note`: how that went. */
  | { status: "ready"; version: string; notes: string | null; rechecking?: boolean; note?: string }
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

export let updatesEnabled = !!import.meta.env?.PROD && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Where updates come from: GitHub through Tauri's updater; tests put their own in. */
let findUpdate: () => Promise<Update | null> = () => check();

/** For tests: a stand-in for Tauri's updater, and (unless `keepState`) a fresh state. */
export function useUpdaterForTests(find: () => Promise<Update | null>, keepState = false) {
  findUpdate = find;
  updatesEnabled = true;
  if (keepState) return;
  pending = null;
  dismissed = null;
  set({ status: "idle" });
}

/** The current state (tests; the app uses useUpdate). */
export const updateState = (): UpdateState => state;

/** Looks for a newer release and downloads it. `quiet`: a failed check isn't shown (offline, say). */
export async function checkForUpdate(quiet = false): Promise<void> {
  if (!updatesEnabled || state.status === "checking" || state.status === "downloading" || state.status === "installing") return;
  if (state.status === "ready") return;
  set({ status: "checking" });
  try {
    const update = await findUpdate();
    if (!update) return set({ status: "current" });
    await download(update);
  } catch (err) {
    set(quiet ? { status: "idle" } : { status: "error", message: err instanceof Error ? err.message : String(err) });
  }
}

async function download(update: Update) {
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
  // A newer one replaces the one downloaded before.
  if (pending && pending !== update) void pending.close().catch(() => {});
  pending = update;
  set({ status: "ready", version: update.version, notes: update.body ?? null });
}

/**
 * With a version already downloaded and waiting for a restart: looks again, in case an even
 * newer one came out since. The waiting one stays ready meanwhile, and if the check fails.
 */
export async function recheckUpdate(): Promise<void> {
  if (!updatesEnabled || state.status !== "ready" || state.rechecking) return;
  const ready = { ...state, note: undefined };
  set({ ...ready, rechecking: true });
  try {
    const update = await findUpdate();
    if (!update || update.version === ready.version) {
      if (update) void update.close().catch(() => {});
      return set({ ...ready, rechecking: false, note: `${ready.version} is the newest.` });
    }
    await download(update);
  } catch (err) {
    // The one already downloaded still installs.
    if (pending) set({ ...ready, rechecking: false, note: `Couldn't check: ${err instanceof Error ? err.message : String(err)}` });
    else set({ status: "error", message: err instanceof Error ? err.message : String(err) });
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
