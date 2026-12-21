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
 * with how late a 100 ms timer ran meanwhile (the longest and in all): late timers mean the
 * page's own code was busy; on time means it was free, and the window itself didn't draw.
 */
export function watchStalls() {
  if (watching || typeof requestAnimationFrame === "undefined") return;
  watching = true;
  let longest = 0;
  let late = 0;
  let lastTimer = performance.now();
  setInterval(() => {
    const now = performance.now();
    const over = Math.max(0, now - lastTimer - 100);
    longest = Math.max(longest, over);
    late += over;
    lastTimer = now;
  }, 100);
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    // Hidden windows don't draw: only count it while the app is in front.
    if (now - last > 2000 && document.visibilityState === "visible" && document.hasFocus()) {
      perfLog(
        `window stalled ${Math.round(now - last)} ms (scripts late: longest ${Math.round(longest)} ms, in all ${Math.round(late)} ms)`,
      );
    }
    longest = 0;
    late = 0;
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
