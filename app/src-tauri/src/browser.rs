//! Browser tabs: native WebKit views (child webviews) laid over the app.
//!
//! Like cmux's "portal" pattern: the React tab renders an empty placeholder and
//! keeps telling us where it is; each browser tab gets a real webview here,
//! positioned over that placeholder. Real webviews (not iframes) can show any
//! site, including ones that refuse to be embedded, with real history.
//!
//! Logins and cookies are shared across all tasks: every browser uses WebKit's
//! default, persistent data store, like one normal browser.
//!
//! The page talks back through navigations to `aobrowser://…`, which we cancel
//! in `on_navigation`: app shortcuts pressed inside the page (`key/…`) and the
//! page gaining focus (`focus`), and links to open in a new tab (`open/…`). This
//! avoids opening Tauri's IPC to websites.

use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Url, Webview, WebviewBuilder, WebviewUrl, Window};

#[derive(Default)]
pub struct Browsers {
    pages: Mutex<HashMap<String, Webview>>,
    /// Each window's own page view (its WKWebView), found once: what its tabs are placed by.
    #[cfg(target_os = "macos")]
    views: Mutex<HashMap<String, usize>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum BrowserEvent {
    Loading { id: String, url: String },
    Loaded { id: String, url: String },
    UrlChanged { id: String, url: String },
    Title { id: String, title: String },
    Key { id: String, code: String, shift: bool, alt: bool },
    Focus { id: String },
    /** A link to open in a new tab (⌘-click, middle-click, target="_blank"). */
    Open { id: String, url: String, background: bool },
    /** A link right-clicked: the app shows its menu (default browser, new tab, copy) at x, y (page px). */
    LinkMenu { id: String, url: String, x: f64, y: f64 },
    /** The Spotify page's playback (JSON: track, artist, cover, playing, position…), as it changes. */
    Media { id: String, data: String },
    /** ⌘F's result: matches on the page, and which one is selected (-1: none). */
    Find { id: String, count: i64, index: i64 },
}

const EVENT: &str = "browser-event";

/// A bare WKWebView's user agent has no "Version/… Safari/…" part, so sites like
/// Google take it for an old or unknown browser and serve their basic pages.
/// Identify as Safari, which is what the engine is.
const USER_AGENT: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

/// Phone view (a tab's 📱 toggle): an iPhone's Safari, so sites serve their mobile pages.
const MOBILE_USER_AGENT: &str =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

/// Phone view's touch simulation (top frame only): the mouse acts as one finger.
/// A press, drag and release also send touchstart / touchmove / touchend (with the
/// finger's position), the page is told it's on a touch screen (maxTouchPoints,
/// ontouchstart, and matchMedia's pointer: coarse / hover: none), and the cursor is
/// a fingertip. Pinches (two fingers) can't be simulated, and a drag doesn't scroll
/// natively: the trackpad still scrolls. Idle unless the mouse is pressed.
const TOUCH_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || window.__aoTouch) return;
  window.__aoTouch = true;
  try { Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5, configurable: true }); } catch {}
  if (!("ontouchstart" in window)) window.ontouchstart = null;
  const realMatch = window.matchMedia.bind(window);
  window.matchMedia = (q) => {
    const r = realMatch(q);
    const touch = /\(\s*(any-)?pointer\s*:\s*coarse\s*\)|\(\s*(any-)?hover\s*:\s*none\s*\)/i.test(q);
    const mouse = /\(\s*(any-)?pointer\s*:\s*fine\s*\)|\(\s*(any-)?hover\s*:\s*hover\s*\)/i.test(q);
    if (!touch && !mouse) return r;
    return new Proxy(r, { get: (t, k) => (k === "matches" ? touch : typeof t[k] === "function" ? t[k].bind(t) : t[k]) });
  };
  const style = () => {
    const s = document.createElement("style");
    const svg = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="9" fill="rgba(120,120,120,.35)" stroke="rgba(255,255,255,.8)" stroke-width="1.5"/></svg>');
    s.textContent = `html, html * { cursor: url("data:image/svg+xml,${svg}") 12 12, pointer !important; }`;
    (document.head || document.documentElement).appendChild(s);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", style); else style();
  let target = null;
  const send = (type, e) => {
    const t = { identifier: 1, target, clientX: e.clientX, clientY: e.clientY, pageX: e.pageX, pageY: e.pageY, screenX: e.screenX, screenY: e.screenY, radiusX: 11, radiusY: 11, rotationAngle: 0, force: 1 };
    const list = (items) => Object.assign([...items], { item: (i) => items[i] ?? null });
    const now = type === "touchend" ? list([]) : list([t]);
    const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperties(ev, { touches: { value: now }, targetTouches: { value: now }, changedTouches: { value: list([t]) } });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  addEventListener("mousedown", (e) => { if (e.button !== 0) return; target = e.target; send("touchstart", e); }, true);
  addEventListener("mousemove", (e) => { if (target && send("touchmove", e)) e.preventDefault(); }, true);
  addEventListener("mouseup", (e) => { if (!target) return; send("touchend", e); target = null; }, true);
})();
"#;

/// Injected into every page (top frame only). Forwards the app's own ⌘
/// shortcuts, and focus, to the app; everything else stays with the page.
const PAGE_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || window.__aoBrowser) return;
  window.__aoBrowser = true;
  const send = (path) => { try { window.location.href = "aobrowser://" + path; } catch (_) {} };
  const appKey = (e) => {
    const c = e.code, s = e.shiftKey, a = e.altKey;
    if (/^Digit[0-9]$/.test(c)) return !s && !a; // ⌘1…⌘9 tabs, ⌘0 reset zoom
    if (c === "Equal" || c === "Minus") return !a; // ⌘+ / ⌘− zoom (⌘+ is ⌘⇧=)
    if (c === "KeyT") return !a; // ⌘T new tab, ⌘⇧T reopen closed chat
    if (["KeyW", "KeyJ", "KeyL", "KeyR"].includes(c)) return !s && !a;
    if (c === "KeyN") return !a; // ⌘N new task, ⌘⇧N notes
    if (c === "Semicolon") return !a; // ⌘; side panel, ⌘⇧; side chat
    if (c === "KeyF") return !a; // ⌘F find (the app's find bar, searching this page), ⌘⇧F files
    if (c === "KeyG" || c === "KeyA") return s && !a; // ⌘⇧G changes, ⌘⇧A agents
    if (c === "KeyD") return !a;
    if (c === "KeyB") return !a; // ⌘B sidebar, ⌘⇧B new browser tab
    if (c === "Enter") return s && !a;
    if (c === "BracketLeft" || c === "BracketRight") return !a; // ⌘[ ⌘] back / forward, ⌘⇧[ ⌘⇧] tabs
    if (c.startsWith("Arrow")) return a && !s;
    return false;
  };
  window.addEventListener("keydown", (e) => {
    if (!e.metaKey || e.ctrlKey || !appKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    send("key/" + e.code + "/" + (e.shiftKey ? 1 : 0) + (e.altKey ? 1 : 0));
  }, true);
  window.addEventListener("focus", () => send("focus"));
  // Links as a browser opens them: ⌘-click or middle-click opens a new tab in the
  // background, ⌘⇧-click opens it and switches to it, and a plain click on a link
  // meant for a new window (target="_blank") opens a tab too (WebKit alone does nothing).
  const linkOf = (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    return a && /^https?:/i.test(a.href) && !a.hasAttribute("download") ? a : null;
  };
  const open = (e, url, background) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    send("open/" + (background ? 1 : 0) + "?u=" + encodeURIComponent(url));
  };
  window.addEventListener("click", (e) => {
    if (e.button !== 0 || e.ctrlKey || e.altKey) return;
    const a = linkOf(e);
    if (!a) return;
    if (e.metaKey) open(e, a.href, !e.shiftKey);
    else if (!e.shiftKey && (a.target === "_blank" || a.target === "_new")) open(e, a.href, false);
  }, true);
  // Right-click on a link: the app's menu (open in your default browser, in a new tab, copy the
  // link) instead of WebKit's. ⇧ right-click still gives WebKit's own.
  window.addEventListener("contextmenu", (e) => {
    if (e.shiftKey) return;
    const a = linkOf(e);
    if (!a) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    send("menu/" + Math.round(e.clientX) + "/" + Math.round(e.clientY) + "?u=" + encodeURIComponent(a.href));
  }, true);
  window.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    const a = linkOf(e);
    if (a) open(e, a.href, !e.shiftKey);
  }, true);
  // Sites that change page without loading one (YouTube, GitHub, most apps) use
  // history.pushState; WebKit reports no load for that, so tell the app the new address.
  let shown = location.href, queued = false;
  const urlChanged = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      if (location.href === shown) return;
      shown = location.href;
      if (document.readyState === "complete") send("url?u=" + encodeURIComponent(shown));
    }, 50);
  };
  for (const name of ["pushState", "replaceState"]) {
    const real = history[name];
    history[name] = function (...args) { const r = real.apply(this, args); urlChanged(); return r; };
  }
  window.addEventListener("popstate", urlChanged);
  window.addEventListener("hashchange", urlChanged);
})();
"#;

/// The Spotify page only: what's playing, read from the page's standard media info (what media
/// keys use: navigator.mediaSession), and its play / pause / next / previous, for the sidebar's
/// player. The page's own handlers are kept as it sets them (this runs first), so the app can
/// call them; Spotify's buttons are the fallback. Reports when something changes, and the
/// position every few seconds while playing. Links to other sites open in a normal tab instead
/// of taking the Spotify page away.
const SPOTIFY_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || window.__aoMedia) return;
  const send = (path) => { try { window.location.href = "aobrowser://" + path; } catch (_) {} };
  const ms = navigator.mediaSession;
  const handlers = {};
  let pos = null;
  /** What a media key just asked for, believed until Spotify has had time to do it. */
  let meant = { playing: false, until: 0 };
  // Something changed: report now, not at the next look (once a second, and a hidden page's
  // timers are slowed). After whatever's running, so the page has taken the change in.
  let due = false;
  const soon = () => { if (due) return; due = true; Promise.resolve().then(() => { due = false; report(); }); };
  if (ms) {
    const realSet = ms.setActionHandler.bind(ms);
    ms.setActionHandler = (action, h) => {
      handlers[action] = h;
      // A media key (or Control Centre): the app is told at once, before Spotify has acted on it.
      const told = h && (action === "play" || action === "pause") ? (d) => { meant = { playing: action === "play", until: Date.now() + 900 }; soon(); return h(d); } : h;
      return realSet(action, told);
    };
    if (ms.setPositionState) {
      const realPos = ms.setPositionState.bind(ms);
      ms.setPositionState = (s) => { pos = s ? { duration: s.duration, position: s.position, rate: s.playbackRate || 1, at: Date.now() } : null; return realPos(s); };
    }
  }
  // The song's own player: often not attached to the page, so noted as it starts. Never a looping
  // or muted clip (Canvas, the few-second video behind some tracks).
  const started = new Set();
  const realPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    if (!started.has(this)) {
      started.add(this);
      for (const e of ["playing", "pause", "seeked"]) this.addEventListener(e, soon);
    }
    return realPlay.apply(this, args);
  };
  const media = () => [...new Set([...started, ...document.querySelectorAll("audio, video")])].filter((m) => !m.loop && !m.muted);
  // The times in Spotify's player bar ("1:07", "1:02:03"; "-2:34" is time left), in seconds.
  const clockOf = (id) => {
    const el = document.querySelector('[data-testid="' + id + '"]');
    const m = /^([-\u2212])?((?:\d+:)?\d{1,2}:\d{2})$/.exec(el ? el.textContent.trim() : "");
    return m ? { left: !!m[1], s: m[2].split(":").reduce((t, x) => t * 60 + Number(x), 0) } : null;
  };
  // Spotify's own player, as its buttons get it (from the page's registry, up the React tree from
  // the play button): read for what's paused and what's queued, nothing else. Null when it isn't
  // where it was (Spotify changed its page): the rest here does without.
  let player = null, looked = 0;
  const spotify = () => {
    if (player || Date.now() - looked < 3000) return player;
    looked = Date.now();
    try {
      const el = document.querySelector('[data-testid="control-button-playpause"]');
      const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
      for (let f = key && el[key]; f && !player; f = f.return) {
        const v = f.memoizedProps && f.memoizedProps.value;
        if (!v || typeof v.resolve !== "function") continue;
        try {
          const p = v.resolve(Symbol.for("PlayerAPI"));
          if (p && typeof p.getState === "function" && typeof p.getQueue === "function") {
            player = p;
            try { p.getEvents().addListener("update", soon); } catch (_) {}
          }
        } catch (_) {}
      }
    } catch (_) {}
    return player;
  };
  const stateOf = () => { try { return (spotify() && player.getState()) || null; } catch (_) { return null; } };
  // The next song: one you queued, else the next in the playlist. None while a song repeats.
  const upNext = () => {
    try {
      const st = stateOf();
      if (!st || st.repeat === 2) return null;
      const q = player.getQueue() || {};
      const n = (q.queued || [])[0] || (q.nextUp || [])[0];
      if (!n || !n.name || n.type === "ad") return null;
      return { title: n.name, artist: (n.artists || []).map((a) => a.name).filter(Boolean).join(", ") };
    } catch (_) { return null; }
  };
  // Playing, by Spotify's player; else by the song's own audio: the state the page reports can stay "none" or "paused" while
  // it plays. No audio found: by its clock moving (a hidden page's may not: then as it was).
  let tock = { s: -1, moved: 0 }, was = false;
  const isPlaying = () => {
    if (Date.now() < meant.until) return (was = meant.playing);
    const st = stateOf();
    if (st && st.item && typeof st.isPaused === "boolean") return (was = !st.isPaused);
    const p = clockOf("playback-position");
    if (p && p.s !== tock.s) tock = { s: p.s, moved: tock.s >= 0 && p.s > tock.s && p.s - tock.s <= 3 ? Date.now() : 0 };
    const real = media();
    if (ms && ms.playbackState === "playing") was = true;
    else if (real.length) was = real.some((m) => !m.paused);
    else if (tock.moved && Date.now() - tock.moved < 2500) was = true;
    else if (!document.hidden) was = false;
    return was;
  };
  // A hidden page may stop redrawing its clock: the time moves on from when it last changed.
  let shown = { s: -1, title: "", at: 0 };
  // Just jumped (the app's bar): there, until Spotify's clock shows it (a hidden page's may not).
  let sought = null;
  const times = (playing, title) => {
    const t = readTimes(playing, title);
    if (!sought) return t;
    const p = clockOf("playback-position"), at = Date.now();
    if (title !== sought.title || (p ? p.s !== sought.s : at - sought.from > 1500)) { sought = null; return t; }
    if (playing) sought.to += (at - sought.at) / 1000;
    sought.at = at;
    return { duration: t.duration, position: t.duration ? Math.min(t.duration, sought.to) : sought.to };
  };
  // Not during an ad, say.
  const canSeek = () => {
    const st = stateOf();
    return st && st.item ? !(st.restrictions && st.restrictions.canSeek === false) : !!handlers.seekto;
  };
  const seek = (to) => {
    if (!canSeek()) return;
    const p = clockOf("playback-position"), at = Date.now();
    const mine = (sought = { to, s: p ? p.s : -1, title: ms && ms.metadata ? ms.metadata.title : "", at, from: at });
    const failed = () => { if (sought === mine) sought = null; last = ""; report(); };
    try {
      if (player && typeof player.seekTo === "function") Promise.resolve(player.seekTo(Math.round(to * 1000))).catch(failed);
      else if (handlers.seekto) handlers.seekto({ action: "seekto", seekTime: to });
      else failed();
    } catch (_) { failed(); }
  };
  const readTimes = (playing, title) => {
    const p = clockOf("playback-position"), d = clockOf("playback-duration");
    if (p && d) {
      if (p.s !== shown.s || title !== shown.title || !playing) shown = { s: p.s, title, at: Date.now() };
      const duration = d.left ? p.s + d.s : d.s;
      return { duration, position: Math.min(duration, p.s + (playing ? (Date.now() - shown.at) / 1000 : 0)) };
    }
    if (pos) return { duration: pos.duration, position: pos.position + (playing ? ((Date.now() - pos.at) / 1000) * pos.rate : 0) };
    const el = media().find((x) => x.duration > 0 && !x.paused) || media().find((x) => x.duration > 0);
    return el ? { duration: el.duration, position: el.currentTime } : { duration: 0, position: 0 };
  };
  const button = (id) => document.querySelector('[data-testid="' + id + '"]');
  // What's coming up, for the app's list: your queue, then the rest of the playlist or album.
  // Null when Spotify's player can't be read (signed out, say).
  const queue = () => {
    try {
      const st = stateOf(), q = st && player.getQueue();
      if (!q) return null;
      const song = (n) => {
        const pics = n.images || (n.album && n.album.images) || [];
        const pic = pics.find((i) => i && i.label === "small") || pics[0];
        return { title: n.name, artist: (n.artists || []).map((a) => a.name).filter(Boolean).join(", ") || (n.show && n.show.name) || "", art: String((pic && pic.url) || "").replace(/^spotify:image:/, "https://i.scdn.co/image/") };
      };
      const songs = (list, max) => (list || []).filter((n) => n && n.name && n.type !== "ad").slice(0, max).map(song);
      const c = st.context && st.context.metadata;
      return { queued: songs(q.queued, 50), next: songs(q.nextUp, 30), from: String((c && c.context_description) || "") };
    } catch (_) { return null; }
  };
  window.__aoMedia = (action, at) => {
    if (action === "queue") return send("media?d=" + encodeURIComponent(JSON.stringify({ queue: queue() })));
    meant.until = 0;
    // What it came to is reported shortly after, changed or not: the app showed its guess at once.
    setTimeout(() => { last = ""; report(); }, 600);
    if (action === "seekto") return seek(at);
    // Spotify's own button switches whichever way is right.
    if (action === "toggle" && button("control-button-playpause")) return button("control-button-playpause").click();
    const h = handlers[action === "toggle" ? (isPlaying() ? "pause" : "play") : action];
    if (h) { try { h({ action }); return; } catch (_) {} }
    const b = { toggle: "control-button-playpause", play: "control-button-playpause", pause: "control-button-playpause", nexttrack: "control-button-skip-forward", previoustrack: "control-button-skip-back" }[action];
    const el = b && button(b);
    if (el) el.click();
  };
  let last = "", lastAt = 0, lastPos = 0;
  const report = () => {
    const m = ms && ms.metadata;
    const playing = isPlaying();
    let { duration, position } = times(playing, m ? m.title : "");
    if (!Number.isFinite(duration)) duration = 0;
    if (!Number.isFinite(position)) position = 0;
    const art = m && m.artwork && m.artwork.length ? m.artwork[m.artwork.length - 1].src : "";
    const now = { title: m ? m.title : "", artist: m ? m.artist : "", album: m ? m.album : "", art, playing, next: upNext(), canSeek: canSeek() };
    const key = JSON.stringify([now, Math.round(duration)]);
    // A change or a skip within the track at once; while playing, the position every 5 s (the app
    // moves it on in between).
    const expected = lastPos + (playing ? (Date.now() - lastAt) / 1000 : 0);
    if (key === last && Math.abs(position - expected) < 2 && !(playing && Date.now() - lastAt > 5000)) return;
    last = key;
    lastAt = Date.now();
    lastPos = position;
    send("media?d=" + encodeURIComponent(JSON.stringify({ ...now, position, duration })));
  };
  setInterval(report, 1000);
  // Links elsewhere: a normal tab beside this one (the Spotify page stays).
  const ours = (h) => /(^|\.)spotify\.com$/i.test(h);
  window.addEventListener("click", (e) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
    const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
    if (!a || !/^https?:/i.test(a.href)) return;
    let host = "";
    try { host = new URL(a.href).hostname; } catch (_) { return; }
    if (ours(host)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    send("open/0?u=" + encodeURIComponent(a.href));
  }, true);
})();
"#;

/// Where the Spotify page may go itself: Spotify, and the sign-ins it offers (Google, Apple,
/// Facebook) with what they load. Anywhere else opens in a normal tab instead.
fn spotify_allows(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return true;
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let under = |d: &str| host == d || host.ends_with(&format!(".{d}"));
    ["spotify.com", "scdn.co", "spotifycdn.com", "google.com", "gstatic.com", "googleusercontent.com", "apple.com", "facebook.com", "fbcdn.net"].iter().any(|d| under(d))
}

fn label_for(id: &str) -> String {
    let clean: String = id.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    format!("browser-{clean}")
}

#[cfg(not(target_os = "macos"))]
fn rect(x: f64, y: f64, width: f64, height: f64) -> tauri::Rect {
    tauri::Rect {
        position: LogicalPosition::new(x, y).into(),
        size: LogicalSize::new(width.max(1.0), height.max(1.0)).into(),
    }
}

impl Browsers {
    fn get(&self, id: &str) -> Result<Webview, String> {
        self.pages.lock().unwrap().get(id).cloned().ok_or_else(|| "browser closed".to_string())
    }

    /// Takes out every page in this window.
    fn take_window(&self, window: &str) -> Vec<Webview> {
        let mut pages = self.pages.lock().unwrap();
        let ids: Vec<String> = pages.iter().filter(|(_, w)| w.window().label() == window).map(|(id, _)| id.clone()).collect();
        ids.iter().filter_map(|id| pages.remove(id)).collect()
    }

    /// A window closed, and its pages with it.
    pub fn window_closed(&self, window: &str) {
        self.take_window(window);
        #[cfg(target_os = "macos")]
        self.views.lock().unwrap().remove(window);
    }
}

/// Opens a browser webview (hidden until `browser_set_visible`).
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    window: Window,
    browsers: tauri::State<'_, Browsers>,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    mobile: Option<bool>,
    spotify: Option<bool>,
) -> Result<(), String> {
    if browsers.pages.lock().unwrap().contains_key(&id) {
        return Ok(());
    }
    let url = Url::parse(&url).map_err(|e| format!("invalid URL: {e}"))?;

    let nav_app = app.clone();
    let nav_id = id.clone();
    let load_app = app.clone();
    let load_id = id.clone();
    let title_app = app.clone();
    let title_id = id.clone();
    let open_app = app.clone();
    let open_id = id.clone();

    let mobile = mobile.unwrap_or(false);
    let mut builder = WebviewBuilder::new(label_for(&id), WebviewUrl::External(url))
        .user_agent(if mobile { MOBILE_USER_AGENT } else { USER_AGENT })
        .initialization_script(PAGE_SCRIPT);
    if mobile {
        builder = builder.initialization_script(TOUCH_SCRIPT);
    }
    let spotify = spotify.unwrap_or(false);
    if spotify {
        builder = builder.initialization_script(SPOTIFY_SCRIPT);
    }
    let guard_app = app.clone();
    let guard_id = id.clone();
    let builder = builder
        .on_navigation(move |url| {
            if url.scheme() != "aobrowser" {
                // The Spotify page doesn't leave Spotify: elsewhere opens in a normal tab.
                if spotify && !spotify_allows(url) {
                    let _ = guard_app.emit(EVENT, BrowserEvent::Open { id: guard_id.clone(), url: url.to_string(), background: false });
                    return false;
                }
                return true;
            }
            let path = format!("{}{}", url.host_str().unwrap_or(""), url.path());
            let mut parts = path.split('/');
            let event = match (parts.next(), parts.next(), parts.next()) {
                (Some("key"), Some(code), Some(mods)) => Some(BrowserEvent::Key {
                    id: nav_id.clone(),
                    code: code.to_string(),
                    shift: mods.starts_with('1'),
                    alt: mods.get(1..2) == Some("1"),
                }),
                (Some("focus"), _, _) => Some(BrowserEvent::Focus { id: nav_id.clone() }),
                (Some("find"), Some(count), Some(index)) => Some(BrowserEvent::Find {
                    id: nav_id.clone(),
                    count: count.parse().unwrap_or(0),
                    index: index.parse().unwrap_or(-1),
                }),
                (Some("open"), Some(background), _) => url
                    .query_pairs()
                    .find(|(k, _)| k == "u")
                    .map(|(_, v)| BrowserEvent::Open { id: nav_id.clone(), url: v.into_owned(), background: background == "1" }),
                (Some("menu"), Some(x), Some(y)) => url.query_pairs().find(|(k, _)| k == "u").map(|(_, v)| BrowserEvent::LinkMenu {
                    id: nav_id.clone(),
                    url: v.into_owned(),
                    x: x.parse().unwrap_or(0.0),
                    y: y.parse().unwrap_or(0.0),
                }),
                (Some("media"), _, _) => url
                    .query_pairs()
                    .find(|(k, _)| k == "d")
                    .map(|(_, v)| BrowserEvent::Media { id: nav_id.clone(), data: v.into_owned() }),
                (Some("url"), _, _) => url
                    .query_pairs()
                    .find(|(k, _)| k == "u")
                    .map(|(_, v)| BrowserEvent::UrlChanged { id: nav_id.clone(), url: v.into_owned() }),
                _ => None,
            };
            if let Some(e) = event {
                let _ = nav_app.emit(EVENT, e);
            }
            false // never actually navigate to aobrowser://
        })
        // Anything else that asks for a new window: a page's own window.open (Jira, Google and
        // most apps open links that way), or a target="_blank" link inside a frame, where the
        // page script doesn't run. WebKit alone does nothing with these; they open as a new tab.
        .on_new_window(move |url, _features| {
            if matches!(url.scheme(), "http" | "https") {
                let _ = open_app.emit(EVENT, BrowserEvent::Open { id: open_id.clone(), url: url.to_string(), background: false });
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .on_page_load(move |_webview, payload| {
            let url = payload.url().to_string();
            let e = match payload.event() {
                PageLoadEvent::Started => BrowserEvent::Loading { id: load_id.clone(), url },
                PageLoadEvent::Finished => BrowserEvent::Loaded { id: load_id.clone(), url },
            };
            let _ = load_app.emit(EVENT, e);
        })
        .on_document_title_changed(move |_webview, title| {
            let _ = title_app.emit(EVENT, BrowserEvent::Title { id: title_id.clone(), title });
        });

    let webview = window
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(width.max(1.0), height.max(1.0)))
        .map_err(|e| e.to_string())?;
    webview.hide().map_err(|e| e.to_string())?;
    browsers.pages.lock().unwrap().insert(id, webview);
    Ok(())
}

/// Moves and resizes a browser to match its placeholder (logical pixels in the window).
#[tauri::command]
pub async fn browser_set_bounds(
    app: AppHandle,
    browsers: tauri::State<'_, Browsers>,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    viewport_height: Option<f64>,
) -> Result<bool, String> {
    let webview = browsers.get(&id)?;
    #[cfg(target_os = "macos")]
    {
        place(&app, &browsers, &webview, x, y, width, height, viewport_height)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, viewport_height);
        webview.set_bounds(rect(x, y, width, height)).map_err(|e| e.to_string())?;
        Ok(false)
    }
}

/// Puts the page exactly over its placeholder: the placeholder's rect, in the app page's
/// own coordinates, converted by macOS into the coordinates of the view the page sits in.
/// wry's own set_bounds flips y against that view's height, which outside full screen
/// isn't the app page's (the title bar's height apart), leaving the page over the toolbar.
#[cfg(target_os = "macos")]
/// Returns whether the page wasn't where it should be (it's sent again now and then while
/// shown: something on the native side moving it is then put right, and reported).
fn place(app: &AppHandle, browsers: &Browsers, webview: &Webview, x: f64, y: f64, width: f64, height: f64, viewport_height: Option<f64>) -> Result<bool, String> {
    use objc2_app_kit::NSView;
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use tauri::Manager;

    // The app's page in the window this one is in (its label is the window's).
    let window = webview.window().label().to_string();
    let known = browsers.views.lock().unwrap().get(&window).copied();
    let main_view = if let Some(view) = known {
        view
    } else {
        let main = app.get_webview(&window).ok_or("the window's page not found")?;
        let (tx, rx) = std::sync::mpsc::channel();
        main.with_webview(move |w| {
            let _ = tx.send(w.inner() as usize);
        })
        .map_err(|e| e.to_string())?;
        let view = rx.recv_timeout(std::time::Duration::from_secs(2)).map_err(|e| e.to_string())?;
        browsers.views.lock().unwrap().insert(window, view);
        view
    };
    let (width, height) = (width.max(1.0), height.max(1.0));
    let (tx, rx) = std::sync::mpsc::channel();
    webview
        .with_webview(move |w| unsafe {
            // Both are WKWebViews (NSViews) that live as long as their windows; this runs on
            // the main thread, as AppKit needs.
            let page = &*(w.inner() as *const NSView);
            let app_view = &*(main_view as *const NSView);
            let Some(parent) = page.superview() else { return };
            // Outside full screen the app's own page view runs up under the title bar and
            // WebKit draws its content that much lower: the page's y=0 isn't the view's top.
            // The gap is the view's height less the page's (window.innerHeight); in full
            // screen there's none. Without it the page sat a title bar high, over the toolbar.
            let inset = viewport_height
                .map(|vh| (app_view.bounds().size.height - vh).max(0.0))
                .unwrap_or(0.0);
            let frame = parent.convertRect_fromView(CGRect::new(CGPoint::new(x, y + inset), CGSize::new(width, height)), Some(app_view));
            let was = page.frame();
            let off = (was.origin.x - frame.origin.x).abs() > 0.5
                || (was.origin.y - frame.origin.y).abs() > 0.5
                || (was.size.width - frame.size.width).abs() > 0.5
                || (was.size.height - frame.size.height).abs() > 0.5;
            if off {
                page.setFrame(frame);
            }
            no_insets(page);
            let _ = tx.send(off);
        })
        .map_err(|e| e.to_string())?;
    Ok(rx.recv_timeout(std::time::Duration::from_secs(2)).unwrap_or(false))
}

/// Outside full screen the window has a title bar over its top, and WebKit insets a page's
/// content by that much on its own. A tab below the toolbar isn't under it, but after a page
/// load the inset still took effect and drew the page a title bar higher, over the toolbar.
#[cfg(target_os = "macos")]
unsafe fn no_insets(page: &objc2_app_kit::NSView) {
    use objc2::runtime::{Bool, NSObjectProtocol};
    use objc2::{msg_send, sel};
    use objc2_foundation::NSEdgeInsets;
    if page.respondsToSelector(sel!(_setAutomaticallyAdjustsContentInsets:)) {
        let _: () = msg_send![page, _setAutomaticallyAdjustsContentInsets: Bool::NO];
    }
    let zero = NSEdgeInsets { top: 0.0, left: 0.0, bottom: 0.0, right: 0.0 };
    if page.respondsToSelector(sel!(setObscuredContentInsets:)) {
        let _: () = msg_send![page, setObscuredContentInsets: zero];
    } else if page.respondsToSelector(sel!(_setTopContentInset:)) {
        let _: () = msg_send![page, _setTopContentInset: 0.0f64];
    }
}

/// A still picture of the page (a JPEG data URL), shown in its place while it's hidden because
/// the app draws over it (a dialog, a menu): native pages sit above the app's own, so without
/// it the page's area went black.
#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn browser_snapshot(browsers: tauri::State<'_, Browsers>, id: String) -> Result<String, String> {
    use base64::Engine;
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::sync::{Arc, Mutex};

    let webview = browsers.get(&id)?;
    let (tx, rx) = std::sync::mpsc::channel::<Option<Vec<u8>>>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    webview
        .with_webview(move |w| unsafe {
            let page = w.inner() as *mut AnyObject;
            let tx = tx.clone();
            // Called on the main thread with an NSImage (or nil and an error).
            let done = RcBlock::new(move |image: *mut AnyObject, _err: *mut AnyObject| {
                let bytes = if image.is_null() {
                    None
                } else {
                    let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
                    let rep: *mut AnyObject = if tiff.is_null() { std::ptr::null_mut() } else { msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff] };
                    let props: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
                    // NSBitmapImageFileTypeJPEG = 3
                    let data: *mut AnyObject = if rep.is_null() { std::ptr::null_mut() } else { msg_send![rep, representationUsingType: 3usize, properties: props] };
                    if data.is_null() {
                        None
                    } else {
                        let len: usize = msg_send![data, length];
                        let ptr: *const u8 = msg_send![data, bytes];
                        Some(std::slice::from_raw_parts(ptr, len).to_vec())
                    }
                };
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(bytes);
                }
            });
            let none: *mut AnyObject = std::ptr::null_mut();
            let _: () = msg_send![page, takeSnapshotWithConfiguration: none, completionHandler: &*done];
        })
        .map_err(|e| e.to_string())?;
    let bytes = rx
        .recv_timeout(std::time::Duration::from_millis(800))
        .map_err(|_| "no snapshot".to_string())?
        .ok_or("no snapshot")?;
    Ok(format!("data:image/jpeg;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn browser_snapshot(_id: String) -> Result<String, String> {
    Err("not supported".into())
}

/// The page's own icon, looked up in the page: its <link rel="icon">s (then /favicon.ico),
/// fetched by the page itself, so with its sign-in and through the Mac's own network
/// settings (the daemon's fetch can't get past a sign-in page or a network that inspects
/// HTTPS). Returns JSON: {"icon": data URL} or, when the page couldn't read one (another
/// site's icon that doesn't allow it), {"hrefs": [the icons' URLs]} for the daemon to try.
const ICON_SCRIPT: &str = r#"
const links = [...document.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"]')]
  .filter((l) => l.href);
const size = (l) => Math.max(0, ...(l.getAttribute('sizes') || '').split(/\s+/).map((s) => parseInt(s, 10) || 0));
const score = (l) => (/svg/.test(l.type) || /\.svg(\?|$)/.test(l.href) ? 1000 : Math.min(size(l), 256)) + (l.relList.contains('icon') ? 1 : 0);
const hrefs = [...new Set([...links.sort((a, b) => score(b) - score(a)).map((l) => l.href), location.origin + '/favicon.ico'])].slice(0, 4);
for (const href of hrefs) {
  try {
    if (href.startsWith('data:image/')) return JSON.stringify({ icon: href });
    const r = await fetch(href, { credentials: 'include' });
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!r.ok || !type.startsWith('image/')) continue;
    const blob = await r.blob();
    if (!blob.size || blob.size > 100000) continue;
    const icon = await new Promise((done) => { const f = new FileReader(); f.onload = () => done(f.result); f.onerror = () => done(null); f.readAsDataURL(blob); });
    if (typeof icon === 'string' && icon.startsWith('data:image/')) return JSON.stringify({ icon });
  } catch (e) {}
}
return JSON.stringify({ hrefs });
"#;

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn browser_icon(browsers: tauri::State<'_, Browsers>, id: String) -> Result<String, String> {
    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};
    use std::sync::{Arc, Mutex};

    let webview = browsers.get(&id)?;
    let (tx, rx) = std::sync::mpsc::channel::<Option<String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));
    webview
        .with_webview(move |w| unsafe {
            let page = w.inner() as *mut AnyObject;
            let tx = tx.clone();
            let done = RcBlock::new(move |result: *mut AnyObject, _err: *mut AnyObject| {
                let text = if result.is_null() {
                    None
                } else {
                    let is_string: bool = msg_send![result, isKindOfClass: class!(NSString)];
                    if is_string {
                        let utf8: *const std::ffi::c_char = msg_send![result, UTF8String];
                        (!utf8.is_null()).then(|| std::ffi::CStr::from_ptr(utf8).to_string_lossy().into_owned())
                    } else {
                        None
                    }
                };
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(text);
                }
            });
            let body: *mut AnyObject = msg_send![class!(NSString), alloc];
            let bytes = ICON_SCRIPT.as_bytes();
            // NSUTF8StringEncoding = 4
            let body: *mut AnyObject = msg_send![body, initWithBytes: bytes.as_ptr() as *const std::ffi::c_void, length: bytes.len(), encoding: 4usize];
            // Kuroko's own script world: the page's scripts can't change what fetch does here.
            let world: *mut AnyObject = msg_send![class!(WKContentWorld), defaultClientWorld];
            let none: *mut AnyObject = std::ptr::null_mut();
            let _: () = msg_send![page, callAsyncJavaScript: body, arguments: none, inFrame: none, inContentWorld: world, completionHandler: &*done];
            let _: () = msg_send![body, release];
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(std::time::Duration::from_secs(6))
        .map_err(|_| "no icon".to_string())?
        .ok_or_else(|| "no icon".to_string())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn browser_icon(_id: String) -> Result<String, String> {
    Err("not supported".into())
}

/// Shows or hides a browser (hidden while its tab isn't visible or something overlaps it).
#[tauri::command]
pub async fn browser_set_visible(browsers: tauri::State<'_, Browsers>, id: String, visible: bool) -> Result<(), String> {
    let webview = browsers.get(&id)?;
    if visible { webview.show() } else { webview.hide() }.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_navigate(browsers: tauri::State<'_, Browsers>, id: String, url: String) -> Result<(), String> {
    let url = Url::parse(&url).map_err(|e| format!("invalid URL: {e}"))?;
    browsers.get(&id)?.navigate(url).map_err(|e| e.to_string())
}

/// "back", "forward" or "reload".
#[tauri::command]
pub async fn browser_history(browsers: tauri::State<'_, Browsers>, id: String, action: String) -> Result<(), String> {
    let webview = browsers.get(&id)?;
    match action.as_str() {
        "back" => webview.eval("history.back()"),
        "forward" => webview.eval("history.forward()"),
        "reload" => webview.reload(),
        other => return Err(format!("unknown action: {other}")),
    }
    .map_err(|e| e.to_string())
}

/// Page zoom (1.0 = 100%), set per browser tab with ⌘+ / ⌘− / ⌘0.
#[tauri::command]
pub async fn browser_set_zoom(browsers: tauri::State<'_, Browsers>, id: String, scale: f64) -> Result<(), String> {
    browsers.get(&id)?.set_zoom(scale.clamp(0.3, 3.0)).map_err(|e| e.to_string())
}

/**
 * ⌘F in a browser tab: the page's own find (window.find), run in the page. `fresh`
 * starts from the top for a new query; otherwise it moves to the next (or previous,
 * `backwards`) match. An empty query clears the selection. The page reports back how
 * many matches there are and which one is selected (aobrowser://find/<count>/<index>).
 */
#[tauri::command]
pub async fn browser_find(
    browsers: tauri::State<'_, Browsers>,
    id: String,
    query: String,
    backwards: bool,
    fresh: bool,
) -> Result<(), String> {
    let q = serde_json::to_string(&query).map_err(|e| e.to_string())?;
    let script = format!(
        r#"(() => {{
  const q = {q}, back = {backwards}, fresh = {fresh};
  const sel = getSelection();
  if (!q) {{ sel.removeAllRanges(); return; }}
  if (fresh) sel.removeAllRanges();
  const ok = window.find(q, false, back, true, false, true, false);
  const needle = q.toLowerCase();
  const count = (text) => {{ let n = 0; for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) n++; return n; }};
  const all = document.createRange();
  all.selectNodeContents(document.body);
  const total = count(all.toString().toLowerCase());
  let index = -1;
  if (ok && sel.rangeCount) {{
    const s = sel.getRangeAt(0);
    const before = document.createRange();
    before.setStart(document.body, 0);
    before.setEnd(s.startContainer, s.startOffset);
    index = count(before.toString().toLowerCase());
    const el = s.startContainer.nodeType === 1 ? s.startContainer : s.startContainer.parentElement;
    el && el.scrollIntoView({{ block: "center" }});
  }}
  location.href = "aobrowser://find/" + total + "/" + index;
}})()"#
    );
    browsers.get(&id)?.eval(&script).map_err(|e| e.to_string())
}

/// The Spotify page's playback: "toggle", "play", "pause", "nexttrack", "previoustrack", or
/// "seekto" with `at`, the seconds into the track. "queue" changes nothing: the page answers with
/// what's coming up.
#[tauri::command]
pub async fn browser_media(browsers: tauri::State<'_, Browsers>, id: String, action: String, at: Option<f64>) -> Result<(), String> {
    if !["toggle", "play", "pause", "nexttrack", "previoustrack", "seekto", "queue"].contains(&action.as_str()) {
        return Err("unknown action".into());
    }
    let at = at.filter(|s| s.is_finite() && *s >= 0.0).unwrap_or(0.0);
    browsers.get(&id)?.eval(&format!("window.__aoMedia && window.__aoMedia({action:?}, {at})")).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn browser_focus(browsers: tauri::State<'_, Browsers>, id: String) -> Result<(), String> {
    browsers.get(&id)?.set_focus().map_err(|e| e.to_string())
}

/// Whether the mouse's main button is really held, as macOS has it: WebKit can say it isn't in
/// the middle of a drag (dragGuard.ts).
#[tauri::command]
pub fn mouse_button_down() -> bool {
    #[cfg(target_os = "macos")]
    {
        use objc2::{class, msg_send};
        let buttons: usize = unsafe { msg_send![class!(NSEvent), pressedMouseButtons] };
        buttons & 1 == 1
    }
    #[cfg(not(target_os = "macos"))]
    false
}

/// Gives keyboard focus back to the app's own page (the calling window's). A hidden browser keeps macOS's
/// keyboard focus, so after switching away from one, keys would go nowhere.
#[tauri::command]
pub async fn browser_unfocus(webview: Webview) -> Result<(), String> {
    webview.set_focus().map_err(|e| e.to_string())
}

/// Hides first: a native view must never stay on screen, even if closing it fails.
fn shut(webview: Webview) {
    let _ = webview.hide();
    if let Err(e) = webview.close() {
        eprintln!("[browser] close failed: {e}");
    }
}

#[tauri::command]
pub async fn browser_close(browsers: tauri::State<'_, Browsers>, id: String) -> Result<(), String> {
    let webview = browsers.pages.lock().unwrap().remove(&id);
    if let Some(w) = webview {
        shut(w);
    }
    Ok(())
}

/// Closes every browser view in the calling window. The app calls this when its page
/// (re)loads: views from before a reload have no tab left to control them.
#[tauri::command]
pub async fn browser_close_all(window: Window, browsers: tauri::State<'_, Browsers>) -> Result<(), String> {
    for w in browsers.take_window(window.label()) {
        shut(w);
    }
    Ok(())
}

/// Deletes every website cookie (signing the browser tabs out of most sites), and
/// returns how many there were. Only http(s) cookies: the app's own storage
/// (settings, favourites, kept by the tauri:// page) is left alone, which is why
/// this isn't WebKit's "clear all browsing data" (that wipes the app's too).
#[tauri::command]
pub async fn browser_clear_cookies(app: AppHandle) -> Result<usize, String> {
    use tauri::Manager;
    // Every webview shares WebKit's default store, so the main one reaches them all.
    let main = app.get_webview("main").ok_or("main webview not found")?;
    let cookies = main.cookies().map_err(|e| e.to_string())?;
    let count = cookies.len();
    for cookie in cookies {
        main.delete_cookie(cookie).map_err(|e| e.to_string())?;
    }
    Ok(count)
}

/// Shows only these browser views and hides the rest of the calling window's: the app reports which
/// ones belong to tabs that are actually on screen.
#[tauri::command]
pub async fn browser_keep_only(window: Window, browsers: tauri::State<'_, Browsers>, ids: Vec<String>) -> Result<(), String> {
    let map = browsers.pages.lock().unwrap();
    for (id, w) in map.iter() {
        if !ids.contains(id) && w.window().label() == window.label() {
            let _ = w.hide();
        }
    }
    Ok(())
}
