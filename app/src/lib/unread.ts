// Unread chats: a chat that finished a reply (or stopped to ask for approval)
// while you weren't looking at it. "Looking" = its tab is showing in the open
// task and the window has focus. Unread chats (and their tasks) are marked in the
// sidebar and on their tabs, and a soft chime plays (Settings → Appearance).

import { useEffect, useRef, useSyncExternalStore } from "react";
import { tellWindows } from "@/lib/windowBus";
import { windowTask } from "@/lib/windowKind";
import type { Chat } from "@/types";

const KEY = "kuroko.unread";
const SOUND_KEY = "kuroko.sound";
const VOLUME_KEY = "kuroko.soundVolume";
const CHIME_KEY = "kuroko.chime";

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
  void tellWindows({ kind: "unread", ids: [...unread] });
}

/** The dock icon shows how many chats have unread replies (like Mail's). */
function updateBadge() {
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => getCurrentWindow().setBadgeCount(unread.size || undefined))
    .catch(() => {});
}
if (!windowTask) updateBadge();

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

/** The chats whose tab is showing, as each open workspace reports them (two in a split view). */
const reported = new Map<string, Set<string>>();
let viewing = new Set<string>();

const inFront = () => document.hasFocus() && document.visibilityState === "visible";

/**
 * What tasks in their own windows are showing, by task. The main window decides what's unread
 * (and chimes, and counts on the dock icon) for every window; the others tell it what you can
 * see there, and mark what it says.
 */
const elsewhere = new Map<string, { ids: Set<string>; focused: boolean }>();
const seenElsewhere = (id: string) => [...elsewhere.values()].some((w) => w.focused && w.ids.has(id));

const looking = (id: string) => (viewing.has(id) && inFront()) || seenElsewhere(id);

/** The main window: what a task's window shows now, and whether you're in it (null: it closed). */
export function setViewingElsewhere(taskId: string, w: { ids: string[]; focused: boolean } | null) {
  if (!w) return void elsewhere.delete(taskId);
  elsewhere.set(taskId, { ids: new Set(w.ids), focused: w.focused });
  if (w.focused) markRead(w.ids);
}

/** A task's window: what the main one says is unread. */
export function adoptUnread(ids: string[]) {
  unread = new Set(ids);
  notify();
}

export const unreadNow = () => [...unread];

/** A task's window: tells the main one what's showing here. */
export function reportViewing() {
  if (windowTask) void tellWindows({ kind: "viewing", task: windowTask, ids: [...viewing], focused: inFront() });
}

/**
 * Chats marked unread by hand while showing: they stay unread until you look away and
 * back, rather than being read again at once.
 */
let held = new Set<string>();

/** Called by the workspace whenever what's showing changes: those chats are read. */
export function setViewing(from: string, ids: Set<string>) {
  if (ids.size) reported.set(from, ids);
  else reported.delete(from);
  viewing = new Set([...reported.values()].flatMap((s) => [...s]));
  held = new Set([...held].filter((id) => viewing.has(id)));
  clearSeen();
}

function clearSeen() {
  if (windowTask) return reportViewing();
  if (!document.hasFocus()) return;
  const seen = [...unread].filter((id) => viewing.has(id) && !held.has(id));
  if (!seen.length) return;
  unread = new Set([...unread].filter((id) => !seen.includes(id)));
  save();
}

/** Right-click → Mark as unread: marks the chat as if it had replied while you were away (no chime). */
export function markUnread(chatId: string) {
  if (unread.has(chatId)) return;
  if (viewing.has(chatId)) held = new Set(held).add(chatId);
  unread = new Set(unread).add(chatId);
  save();
}

/** Right-click → Mark as read: clears these chats' marks. */
export function markRead(chatIds: string[]) {
  if (!chatIds.some((id) => unread.has(id))) return;
  unread = new Set([...unread].filter((id) => !chatIds.includes(id)));
  save();
}

window.addEventListener("focus", clearSeen);
if (windowTask) window.addEventListener("blur", reportViewing);
document.addEventListener("visibilitychange", clearSeen);

// ── Noticing replies ─────────────────────────────────────────────────────────

/** Told each time chats reply while you aren't looking (a reply, an error, a question), with those chats. */
const freshListeners = new Set<(chats: Chat[]) => void>();
export function onNewUnread(listener: (chats: Chat[]) => void): () => void {
  freshListeners.add(listener);
  return () => freshListeners.delete(listener);
}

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
    const freshChats: Chat[] = [];
    for (const c of chats) {
      const was = before.get(c.id);
      const working = was === "running" || was === "queued";
      const stopped = c.status === "idle" || c.status === "error" || c.status === "needs_approval";
      if (working && stopped && !c.terminal && !looking(c.id)) {
        // Every new reply is told about (a card with the sidebar hidden), even one already unread.
        freshChats.push(c);
        if (!unread.has(c.id)) {
          unread = new Set(unread).add(c.id);
          fresh = true;
        }
      }
    }
    const gone = [...unread].filter((id) => !now.has(id));
    if (gone.length) unread = new Set([...unread].filter((id) => now.has(id)));
    if (fresh || gone.length) save();
    if (fresh) chime();
    if (freshChats.length) for (const l of freshListeners) l(freshChats);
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

/** How loud the chime is, 0–100 (default 75). */
export function soundVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return localStorage.getItem(VOLUME_KEY) !== null && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 75;
  } catch {
    return 75;
  }
}

export function setSoundVolume(v: number) {
  try {
    localStorage.setItem(VOLUME_KEY, String(Math.round(Math.min(100, Math.max(0, v)))));
  } catch {
    // not remembered
  }
  notify();
}

/** One note of a chime: when it starts (s), its pitch (Hz), how long it rings (s), and its share of the volume. */
type Note = { at: number; freq: number; ring: number; level: number; wave?: OscillatorType };

/** The chimes to pick from (Settings → Notifications). All made here, no sound files. */
export const CHIMES: { id: string; label: string; notes: Note[] }[] = [
  {
    id: "rise",
    label: "Rise",
    notes: [
      { at: 0, freq: 880, ring: 0.45, level: 1 },
      { at: 0.12, freq: 1318.5, ring: 0.45, level: 1 },
    ],
  },
  {
    // A struck bell: the note, plus a quieter, higher overtone that fades first.
    id: "bell",
    label: "Bell",
    notes: [
      { at: 0, freq: 1046.5, ring: 1.4, level: 1 },
      { at: 0, freq: 2889, ring: 0.5, level: 0.25 },
    ],
  },
  {
    // Two falling wooden-sounding notes.
    id: "drop",
    label: "Drop",
    notes: [
      { at: 0, freq: 1318.5, ring: 0.25, level: 1, wave: "triangle" },
      { at: 0.1, freq: 987.8, ring: 0.35, level: 1, wave: "triangle" },
    ],
  },
  {
    // Three quick notes going up (C, E, G).
    id: "sparkle",
    label: "Sparkle",
    notes: [
      { at: 0, freq: 1046.5, ring: 0.3, level: 0.8 },
      { at: 0.08, freq: 1318.5, ring: 0.3, level: 0.8 },
      { at: 0.16, freq: 1568, ring: 0.5, level: 0.8 },
    ],
  },
];

export function chimeId(): string {
  try {
    const id = localStorage.getItem(CHIME_KEY);
    return CHIMES.some((c) => c.id === id) ? id! : "rise";
  } catch {
    return "rise";
  }
}

export function setChimeId(id: string) {
  try {
    localStorage.setItem(CHIME_KEY, id);
  } catch {
    // not remembered
  }
  notify();
}

/** The sound settings, kept current (for Settings → Notifications). */
export function useSoundSettings(): { on: boolean; volume: number; chime: string } {
  const key = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => `${soundOn() ? 1 : 0}|${soundVolume()}|${chimeId()}`,
  );
  const [on, volume, chime] = key.split("|");
  return { on: on === "1", volume: Number(volume), chime };
}

let audio: AudioContext | null = null;
let lastChime = 0;

// WebKit only lets sound play once the page has had a click or key press: the
// audio is set up on the first one, so a chime later (with no click) can play.
// It also stops a context after the Mac sleeps or the output changes (AirPods,
// a display's speakers): it's then "interrupted" or "suspended", so every chime
// and click resumes it, and one that won't resume is replaced.
const unlock = () => {
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") void audio.resume().catch(() => {});
  } catch {
    // no audio
  }
};
window.addEventListener("pointerdown", unlock, { capture: true });
window.addEventListener("keydown", unlock, { capture: true });

// A function, so TypeScript doesn't assume the state can't change across an await.
const isRunning = (c: AudioContext) => c.state === "running";

/** A running audio context, or null if WebKit won't start one (no click yet). */
async function runningAudio(): Promise<AudioContext | null> {
  if (!audio || audio.state === "closed") audio = new AudioContext();
  if (isRunning(audio)) return audio;
  // resume() can hang on a context WebKit stopped: give it a moment, then start afresh.
  await Promise.race([audio.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
  if (isRunning(audio)) return audio;
  void audio.close().catch(() => {});
  audio = new AudioContext();
  await Promise.race([audio.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
  return isRunning(audio) ? audio : null;
}

/**
 * The chosen chime at the chosen volume. At most one every 1.5 s, except
 * `force` (Settings' preview), which can also name a chime or volume to try.
 */
export function chime(force = false, which?: { id?: string; volume?: number }) {
  if (!force && (!soundOn() || Date.now() - lastChime < 1500)) return;
  lastChime = Date.now();
  const sound = CHIMES.find((c) => c.id === (which?.id ?? chimeId())) ?? CHIMES[0];
  // Loudness is heard roughly as the square: 75 → 0.31 at the peak, 100 → 0.55.
  const peak = 0.55 * ((which?.volume ?? soundVolume()) / 100) ** 2;
  if (peak <= 0) return;
  void runningAudio()
    .then((ctx) => {
      if (!ctx) return;
      // Scheduled once it's running: notes set for a stopped context's time never play.
      const t = ctx.currentTime + 0.02;
      for (const n of sound.notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.wave ?? "sine";
        osc.frequency.value = n.freq;
        const start = t + n.at;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(peak * n.level, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + n.ring);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + n.ring + 0.05);
      }
    })
    .catch(() => {
      // no audio: the marks still show
    });
}
