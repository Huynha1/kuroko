// Unread chats: a chat that finished a reply (or stopped to ask for approval)
// while you weren't looking at it. "Looking" = its tab is showing in the open
// task and the window has focus. Unread chats (and their tasks) are marked in the
// sidebar and on their tabs, and a soft chime plays (Settings → Appearance).

import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Chat } from "@/types";

const KEY = "kuroko.unread";
const SOUND_KEY = "kuroko.sound";

let unread = new Set<string>(load());
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function load(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify([...unread]));
  } catch {
    // not remembered across restarts
  }
  notify();
  updateBadge();
}

/** The dock icon shows how many chats have unread replies (like Mail's). */
function updateBadge() {
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => getCurrentWindow().setBadgeCount(unread.size || undefined))
    .catch(() => {});
}
updateBadge();

export function useUnread(): Set<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => unread,
  );
}

// ── What's on screen ──────────────────────────────────────────────────────────

/** The chats whose tab is showing in the open task (reported by the workspace). */
let viewing = new Set<string>();

const looking = (id: string) => viewing.has(id) && document.hasFocus() && document.visibilityState === "visible";

/** Called by the workspace whenever what's showing changes: those chats are read. */
export function setViewing(ids: Set<string>) {
  viewing = ids;
  clearSeen();
}

function clearSeen() {
  if (!document.hasFocus()) return;
  const seen = [...unread].filter((id) => viewing.has(id));
  if (!seen.length) return;
  unread = new Set([...unread].filter((id) => !viewing.has(id)));
  save();
}

window.addEventListener("focus", clearSeen);
document.addEventListener("visibilitychange", clearSeen);

// ── Noticing replies ─────────────────────────────────────────────────────────

/**
 * Watches every chat's status: one that stops working (a reply finished, an
 * error, or it needs approval) while you're not looking becomes unread, with a
 * chime. Chats removed from the snapshot drop out.
 */
export function useUnreadWatcher(chats: Chat[]) {
  const last = useRef<Map<string, Chat["status"]> | null>(null);
  useEffect(() => {
    const before = last.current;
    const now = new Map(chats.map((c) => [c.id, c.status]));
    last.current = now;
    if (!before) return; // first snapshot: nothing has changed yet
    let fresh = false;
    for (const c of chats) {
      const was = before.get(c.id);
      const working = was === "running" || was === "queued";
      const stopped = c.status === "idle" || c.status === "error" || c.status === "needs_approval";
      if (working && stopped && !c.terminal && !looking(c.id) && !unread.has(c.id)) {
        unread = new Set(unread).add(c.id);
        fresh = true;
      }
    }
    const gone = [...unread].filter((id) => !now.has(id));
    if (gone.length) unread = new Set([...unread].filter((id) => now.has(id)));
    if (fresh || gone.length) save();
    if (fresh) chime();
  }, [chats]);
}

// ── The chime ───────────────────────────────────────────────────────────────

export function soundOn(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean) {
  try {
    localStorage.setItem(SOUND_KEY, on ? "1" : "0");
  } catch {
    // not remembered
  }
  notify();
}

export function useSoundOn(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    soundOn,
  );
}

let audio: AudioContext | null = null;
let lastChime = 0;

// WebKit only lets sound play once the page has had a click or key press: the
// audio is set up on the first one, so a chime later (with no click) can play.
const unlock = () => {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    // no audio
  }
};
window.addEventListener("pointerdown", unlock, { capture: true });
window.addEventListener("keydown", unlock, { capture: true });

/** Two soft notes, rising (made here, no sound file). At most one every 1.5 s. */
export function chime(force = false) {
  if (!force && (!soundOn() || Date.now() - lastChime < 1500)) return;
  lastChime = Date.now();
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const t = audio.currentTime;
    for (const [i, freq] of [880, 1318.5].entries()) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = t + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.08, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.45);
      osc.connect(gain).connect(audio.destination);
      osc.start(start);
      osc.stop(start + 0.5);
    }
  } catch {
    // no audio: the marks still show
  }
}
