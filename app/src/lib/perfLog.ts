// Timings for finding what's slow on someone's Mac: written to ~/.agent-orchestrator/daemon.log
// (through the daemon), numbers and counts only, never what a chat says.

import { daemon } from "@/lib/daemon";

export function perfLog(line: string) {
  void daemon.appLog(line).catch(() => {});
}

/** Milliseconds since `t`, rounded. */
export const since = (t: number) => Math.round(performance.now() - t);

let watching = false;
/** Longer than this without a frame or a timer: the Mac was asleep, not the window stuck. */
const ASLEEP_MS = 120_000;
/**
 * Logs each time the window stops drawing for over 2 seconds (the app busy: nothing responds),
 * with how late a timer ran meanwhile (the longest and in all): late timers mean the
 * page's own code was busy; on time means it was free, and the window itself didn't draw.
 * Asks for one frame a second and times it. (Asking for every frame kept the window
 * drawing non-stop, a few percent of a processor core for as long as it was open.)
 */
export function watchStalls() {
  if (watching || typeof requestAnimationFrame === "undefined") return;
  watching = true;
  const EVERY = 250;
  let longest = 0;
  let late = 0;
  let lastTimer = performance.now();
  let asked = 0;
  let answered = 0;
  setInterval(() => {
    const now = performance.now();
    const over = Math.max(0, now - lastTimer - EVERY);
    longest = Math.max(longest, over);
    late += over;
    lastTimer = now;
    if (asked || now - answered < 1000) return;
    asked = now;
    longest = 0;
    late = 0;
    requestAnimationFrame(() => {
      const took = performance.now() - asked;
      asked = 0;
      answered = performance.now();
      // Hidden windows don't draw: only count it while the app is in front.
      if (took > 2000 && took < ASLEEP_MS && document.visibilityState === "visible" && document.hasFocus()) {
        perfLog(`window stalled ${Math.round(took)} ms (scripts late: longest ${Math.round(longest)} ms, in all ${Math.round(late)} ms)`);
      }
    });
  }, EVERY);
}
