// Spotify in Kuroko: one Spotify page for the whole app (a side panel tab, the same page in every
// task that has one open, playing on while hidden), and the sidebar's player for it. What's
// playing comes from the page's standard media info (browser.rs, SPOTIFY_SCRIPT); the buttons use
// the page's own play / pause / next / previous. Settings → Spotify turns it all off, or hides the
// cover art. Nothing is sent anywhere but Spotify's own page.

import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { onSavedElsewhere } from "@/lib/savedElsewhere";
import { windowTask } from "@/lib/windowKind";

/** The page's key: the same in every task, so each task's Spotify tab shows the one page. */
export const SPOTIFY_PAGE = "spotify";
export const SPOTIFY_HOME = "https://open.spotify.com/";

// ── Settings (this Mac) ─────────────────────────────────────────────────────

/** The player's colour: its bar, "Up next", and the queue button while open. */
export const SPOTIFY_COLOURS = {
  green: { name: "Spotify green", css: "#1DB954" },
  blue: { name: "Kuroko blue", css: "var(--color-sky-500)" },
  white: { name: "White", css: "#ffffff" },
} as const;
export type SpotifyColour = keyof typeof SPOTIFY_COLOURS;

export interface SpotifySettings {
  /** The Spotify button, tab and player are offered. */
  enabled: boolean;
  /** The player shows no cover art. */
  hideArt: boolean;
  /** The next song shows as this one ends. */
  upNext: boolean;
  colour: SpotifyColour;
}
const SETTINGS_KEY = "kuroko.spotify";
const loadSettings = (): SpotifySettings => {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<SpotifySettings>;
    return { enabled: v.enabled !== false, hideArt: v.hideArt === true, upNext: v.upNext !== false, colour: v.colour === "blue" || v.colour === "white" ? v.colour : "green" };
  } catch {
    return { enabled: true, hideArt: false, upNext: true, colour: "green" };
  }
};
let settings = loadSettings();
const settingsListeners = new Set<() => void>();
onSavedElsewhere([SETTINGS_KEY], () => {
  settings = loadSettings();
  settingsListeners.forEach((l) => l());
});

export function useSpotifySettings(): SpotifySettings {
  return useSyncExternalStore(
    (l) => {
      settingsListeners.add(l);
      return () => settingsListeners.delete(l);
    },
    () => settings,
  );
}

/** Not in a task's own window: Spotify is one page, in the main one. */
export function spotifyEnabled(): boolean {
  return settings.enabled && !windowTask;
}

export function setSpotifySettings(change: Partial<SpotifySettings>) {
  settings = { ...settings, ...change };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // not remembered
  }
  settingsListeners.forEach((l) => l());
}

// ── What's playing ──────────────────────────────────────────────────────────

export interface NowPlaying {
  title: string;
  artist: string;
  album: string;
  /** The cover's address (Spotify's image server). */
  art: string;
  playing: boolean;
  /** Seconds, as of `at` (moved on while playing). */
  position: number;
  duration: number;
  at: number;
  /** The song after this one, when Spotify's page says. */
  next: { title: string; artist: string } | null;
  /** Its bar can be dragged (not during an ad, say). */
  canSeek: boolean;
}

export interface QueueSong {
  title: string;
  artist: string;
  art: string;
}
/** What's coming up: songs you queued, then the rest of what's playing (`from`: its name, when known). */
export interface SpotifyQueue {
  queued: QueueSong[];
  next: QueueSong[];
  from: string;
}
/** undefined: not read yet; null: Spotify's page can't say. */
let queue: SpotifyQueue | null | undefined;

function readQueue(v: unknown): SpotifyQueue | null {
  if (!v || typeof v !== "object") return null;
  const q = v as Record<string, unknown>;
  const songs = (list: unknown): QueueSong[] =>
    (Array.isArray(list) ? (list as Partial<QueueSong>[]) : [])
      .filter((s) => s?.title)
      .map((s) => ({ title: String(s.title), artist: String(s.artist ?? ""), art: typeof s.art === "string" && s.art.startsWith("https://") ? s.art : "" }));
  return { queued: songs(q.queued), next: songs(q.next), from: String(q.from ?? "") };
}

/** The queue, read from Spotify's page while this is on screen (again every few seconds, and as the song changes). */
export function useSpotifyQueue(): SpotifyQueue | null | undefined {
  const song = now ? `${now.title}:${now.artist}:${now.next?.title ?? ""}` : "";
  useEffect(() => {
    const ask = () => {
      if (pageId) void invoke("browser_media", { id: pageId, action: "queue" }).catch(() => {});
    };
    ask();
    const t = setInterval(ask, 4000);
    return () => clearInterval(t);
  }, [song]);
  return useSyncExternalStore(
    (l) => {
      nowListeners.add(l);
      return () => nowListeners.delete(l);
    },
    () => queue,
  );
}

/** "Up next" shows for a song's last this many seconds. */
export const UP_NEXT_SECONDS = 15;

let now: NowPlaying | null = null;
/** The Spotify page's native view (for the buttons). */
let pageId: string | null = null;
const nowListeners = new Set<() => void>();
const notify = () => nowListeners.forEach((l) => l());

export function useNowPlaying(): NowPlaying | null {
  startListening();
  return useSyncExternalStore(
    (l) => {
      nowListeners.add(l);
      return () => nowListeners.delete(l);
    },
    () => now,
  );
}

let listening = false;
function startListening() {
  if (listening || !(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) return;
  listening = true;
  void listen<{ kind: string; id: string; data?: string }>("browser-event", ({ payload: e }) => {
    if (e.kind !== "media" || !e.id.startsWith(`${SPOTIFY_PAGE}-`) || !e.data) return;
    try {
      const d = JSON.parse(e.data) as Partial<NowPlaying> & { queue?: unknown };
      pageId = e.id;
      // The answer to useSpotifyQueue.
      if ("queue" in d) {
        queue = readQueue(d.queue);
        notify();
        return;
      }
      // Nothing playing yet (the home page): no player until a track is known.
      if (!d.title) return;
      now = {
        title: String(d.title),
        artist: String(d.artist ?? ""),
        album: String(d.album ?? ""),
        art: typeof d.art === "string" && /^https:\/\//.test(d.art) ? d.art : "",
        playing: !!d.playing,
        position: Number(d.position) || 0,
        duration: Number(d.duration) || 0,
        at: Date.now(),
        next: d.next?.title ? { title: String(d.next.title), artist: String(d.next.artist ?? "") } : null,
        canSeek: d.canSeek === true,
      };
      notify();
    } catch {
      // not ours to read
    }
  });
}

export type MediaAction = "toggle" | "play" | "pause" | "nexttrack" | "previoustrack";

/** Play / pause / next / previous, on the Spotify page. Shown at once, confirmed by the page. */
export function spotifyControl(action: MediaAction) {
  if (!pageId) return;
  if (now && (action === "toggle" || action === "play" || action === "pause")) {
    const playing = action === "toggle" ? !now.playing : action === "play";
    now = { ...now, playing, position: positionOf(now), at: Date.now() };
    notify();
  }
  void invoke("browser_media", { id: pageId, action }).catch(() => {});
}

/** Jumps to this many seconds into the track. Shown at once, confirmed by the page. */
export function spotifySeek(seconds: number) {
  if (!pageId || !now?.canSeek || !(now.duration > 0)) return;
  // Not the very end: that's the next song.
  const at = Math.max(0, Math.min(now.duration - 1, seconds));
  now = { ...now, position: at, at: Date.now() };
  notify();
  void invoke("browser_media", { id: pageId, action: "seekto", at }).catch(() => {});
}

/** Where a track is now, in seconds (moved on from its last report while playing). */
export function positionOf(n: NowPlaying, at = Date.now()): number {
  const p = n.position + (n.playing ? (at - n.at) / 1000 : 0);
  return n.duration > 0 ? Math.min(n.duration, Math.max(0, p)) : Math.max(0, p);
}

/** The browser preview (?spotify): a made-up track, so the player can be seen without Spotify. */
export function previewNowPlaying(n: Omit<NowPlaying, "at">, coming: SpotifyQueue) {
  queue = coming;
  now = { ...n, at: Date.now() };
  pageId = "spotify-preview";
  notify();
}

/** The player's ✕: forget the track (the page itself is closed by the caller). */
export function clearNowPlaying() {
  now = null;
  pageId = null;
  queue = undefined;
  notify();
}

/** "3:07". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
