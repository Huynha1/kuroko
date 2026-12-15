// Timings for finding what's slow on someone's Mac: written to ~/.agent-orchestrator/daemon.log
// (through the daemon), numbers and counts only, never what a chat says.

import { daemon } from "@/lib/daemon";

export function perfLog(line: string) {
  void daemon.appLog(line).catch(() => {});
}

/** Milliseconds since `t`, rounded. */
export const since = (t: number) => Math.round(performance.now() - t);

let watching = false;
/** Logs each time the window stops drawing for over 2 seconds (the app busy: nothing responds). */
export function watchStalls() {
  if (watching || typeof requestAnimationFrame === "undefined") return;
  watching = true;
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    // Hidden windows don't draw: only count it while the app is in front.
    if (now - last > 2000 && document.visibilityState === "visible" && document.hasFocus()) perfLog(`window stalled ${Math.round(now - last)} ms`);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
