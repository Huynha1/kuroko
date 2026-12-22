// Spotify in Kuroko: one Spotify page for the whole app (a side panel tab, the same page in every
// task that has one open, playing on while hidden), and the sidebar's player for it. What's
// playing comes from the page's standard media info (browser.rs, SPOTIFY_SCRIPT); the buttons use
// the page's own play / pause / next / previous. Settings → Spotify turns it all off, or hides the
// cover art. Nothing is sent anywhere but Spotify's own page.

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** The page's key: the same in every task, so each task's Spotify tab shows the one page. */
export const SPOTIFY_PAGE = "spotify";
export const SPOTIFY_HOME = "https://open.spotify.com/";

// ── Settings (this Mac) ─────────────────────────────────────────────────────

export interface SpotifySettings {
  /** The Spotify button, tab and player are offered. */
  enabled: boolean;
  /** The player shows no cover art. */
  hideArt: boolean;
  /** The next song shows as this one ends. */
  upNext: boolean;
}
const SETTINGS_KEY = "kuroko.spotify";
let settings: SpotifySettings = (() => {
  try {
    const v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}") as Partial<SpotifySettings>;
    return { enabled: v.enabled !== false, hideArt: v.hideArt === true, upNext: v.upNext !== false };
  } catch {
    return { enabled: true, hideArt: false, upNext: true };
  }
})();
const settingsListeners = new Set<() => void>();

export function useSpotifySettings(): SpotifySettings {
  return useSyncExternalStore(
    (l) => {
      settingsListeners.add(l);
      return () => settingsListeners.delete(l);
    },
    () => settings,
  );
}

export function spotifyEnabled(): boolean {
  return settings.enabled;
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
      const d = JSON.parse(e.data) as Partial<NowPlaying>;
      pageId = e.id;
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

/** Where a track is now, in seconds (moved on from its last report while playing). */
export function positionOf(n: NowPlaying, at = Date.now()): number {
  const p = n.position + (n.playing ? (at - n.at) / 1000 : 0);
  return n.duration > 0 ? Math.min(n.duration, Math.max(0, p)) : Math.max(0, p);
}

/** The browser preview (?spotify): a made-up track, so the player can be seen without Spotify. */
export function previewNowPlaying(n: Omit<NowPlaying, "at">) {
  now = { ...n, at: Date.now() };
  pageId = "spotify-preview";
  notify();
}

/** The player's ✕: forget the track (the page itself is closed by the caller). */
export function clearNowPlaying() {
  now = null;
  pageId = null;
  notify();
}

/** "3:07". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
