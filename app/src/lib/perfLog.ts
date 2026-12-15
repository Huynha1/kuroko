// Timings for finding what's slow on someone's Mac: written to ~/.agent-orchestrator/daemon.log
// (through the daemon), numbers and counts only, never what a chat says.

import { daemon } from "@/lib/daemon";

export function perfLog(line: string) {
  void daemon.appLog(line).catch(() => {});
}

/** Milliseconds since `t`, rounded. */
export const since = (t: number) => Math.round(performance.now() - t);

let watching = false;
/**
 * Logs each time the window stops drawing for over 2 seconds (the app busy: nothing responds),
 * with what went on meanwhile, to tell which part is busy:
 * - scripts: how late a 100 ms timer ran (the longest and in all). Late timers mean the page's
 *   own code was busy; on time means it was free, and the window itself didn't draw.
 * - events: how many the daemon pushed, and the biggest (its size and kind, not what it says).
 */
export function watchStalls() {
  if (watching || typeof requestAnimationFrame === "undefined") return;
  watching = true;
  let longest = 0;
  let late = 0;
  let events = 0;
  let biggest = { bytes: 0, kind: "" };
  let lastTimer = performance.now();
  setInterval(() => {
    const now = performance.now();
    const over = Math.max(0, now - lastTimer - 100);
    longest = Math.max(longest, over);
    late += over;
    lastTimer = now;
  }, 100);
  if ("__TAURI_INTERNALS__" in window) {
    void import("@tauri-apps/api/event").then(({ listen }) =>
      listen<{ event?: string }>("daemon-event", ({ payload }) => {
        events++;
        const bytes = JSON.stringify(payload).length;
        if (bytes > biggest.bytes) biggest = { bytes, kind: String(payload?.event ?? "?") };
      }),
    );
  }
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    // Hidden windows don't draw: only count it while the app is in front.
    if (now - last > 2000 && document.visibilityState === "visible" && document.hasFocus()) {
      perfLog(
        `window stalled ${Math.round(now - last)} ms (scripts late: longest ${Math.round(longest)} ms, in all ${Math.round(late)} ms; ` +
          `daemon events ${events}, biggest ${biggest.bytes} bytes ${biggest.kind})`,
      );
    }
    longest = 0;
    late = 0;
    events = 0;
    biggest = { bytes: 0, kind: "" };
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
