import { FindBar, useFindRequest } from "@/components/FindBar";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ArrowRight, Clock, ExternalLink, Globe, Link2, Lock, RotateCcwSquare, RotateCw, Search, Smartphone, Star, X } from "lucide-react";
import { bare, inlineCompletion, localSuggestions, recordTitle, recordVisit, type Suggestion } from "@/lib/browserHistory";
import { daemon } from "@/lib/daemon";
import { perfLog } from "@/lib/perfLog";
import { learnPageIcon } from "@/lib/favicons";
import { parkBrowser, unparkBrowser } from "@/lib/browserPark";
import { SiteIcon } from "@/components/SiteIcon";
import { hostOf, isFavorite, toggleFavorite, useFavorites, type Favorite } from "@/lib/favorites";
import { draggedDivider, draggingDivider } from "@/lib/dragGuard";
import { cn } from "@/lib/utils";

/**
 * Turns what was typed in the address bar into a URL: "4100" or ":4100" →
 * localhost, "example.com" → https, anything that isn't an address → a Google search.
 */
export function normalizeUrl(input: string): string {
  const s = input.trim();
  if (!s) return s;
  if (/^:?\d{2,5}(\/.*)?$/.test(s)) return `http://localhost${s.startsWith(":") ? s : `:${s}`}`;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return s;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(s)) return `http://${s}`;
  if (!/\s/.test(s) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/|$)/i.test(s)) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

/** Short tab title: "localhost:4100", the site's host name, or "New tab". */
export function browserTitle(url: string): string {
  if (!url) return "New tab";
  try {
    const u = new URL(url);
    return u.host || url;
  } catch {
    return url || "Browser";
  }
}

const isLocal = (url: string) => {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};

const portOf = (url: string) => {
  try {
    const u = new URL(url);
    return Number(u.port || (u.protocol === "https:" ? 443 : 80));
  } catch {
    return 0;
  }
};

/** In the real app pages are native webviews; the Chrome preview falls back to a frame. */
// Checked when used, not at import: the preview flag is set after modules load.
const isNative = () => !(window as unknown as { __AO_PREVIEW__?: boolean }).__AO_PREVIEW__;

type Reachability = "checking" | "up" | "down";

/** Native views owned by mounted browser tabs. Anything else is a leftover and gets hidden. */
const liveViews = new Set<string>();

/** Closes native views left over from before the page (re)loaded. Called once at startup. */
export function closeOrphanBrowsers(): Promise<void> {
  return isNative() ? invoke<void>("browser_close_all").catch(() => {}) : Promise.resolve();
}

type BrowserEvent =
  | { kind: "loading" | "loaded" | "urlChanged"; id: string; url: string }
  | { kind: "title"; id: string; title: string }
  | { kind: "key"; id: string; code: string; shift: boolean; alt: boolean }
  | { kind: "focus"; id: string }
  | { kind: "open"; id: string; url: string; background: boolean }
  | { kind: "linkMenu"; id: string; url: string; x: number; y: number }
  | { kind: "find"; id: string; count: number; index: number };

// Anything the app draws that could overlap a native page: dialogs, menus,
// popovers, dropdowns. Native views sit above the HTML, so the page is hidden
// while one of these overlaps it. (Tooltips are ignored, unless marked data-covers-app: a
// tab's, which opens over its page.)
const OVERLAYS =
  '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [data-slot$="-overlay"], [data-covers-app]';

// A page takes a moment to step aside (a still of it is taken first), and it's drawn above the
// app: a menu or dialog opening meanwhile showed underneath it. So it waits, undrawn, until the
// page has gone (index.css, .pages-leaving), with its opening animation held at the start. Never
// for long: a page slow to give its still is hidden without one.
const LEAVE_MAX_MS = 250;
let leaving = 0;
/** Holds what's opening; the function returned lets it show (once, whoever calls it). */
function holdOverlays(): () => void {
  leaving++;
  document.documentElement.classList.add("pages-leaving");
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (--leaving === 0) document.documentElement.classList.remove("pages-leaving");
  };
}

/** What of the app's sits over the page area (for the log: its kind and size only), or null. */
function overlayOver(r: DOMRect): string | null {
  for (const el of document.querySelectorAll(OVERLAYS)) {
    if (el.querySelector('[data-slot="tooltip-content"]')) continue;
    const o = el.getBoundingClientRect();
    if (!(o.width && o.height && o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top)) continue;
    // Left behind fully faded or hidden (a menu that didn't finish closing): it covers nothing.
    // One that's only just opening is see-through too, but its animation isn't over: it counts from
    // its very first frame, or it would show, vanish while the page leaves, and show again.
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || cs.display === "none") continue;
    const inner = el.firstElementChild;
    const faded = [el, inner].some((x) => x && Number(getComputedStyle(x).opacity) === 0 && !x.getAnimations().some((a) => a.playState === "running" || a.playState === "paused"));
    if (faded) continue;
    const kind = el.getAttribute("role") ?? el.getAttribute("data-slot") ?? (el.hasAttribute("data-radix-popper-content-wrapper") ? "popper" : "covers-app");
    return `${kind} ${Math.round(o.width)}x${Math.round(o.height)}${inner?.getAttribute("data-state") ? ` (${inner.getAttribute("data-state")})` : ""}`;
  }
  return null;
}

// A drag (a tab, a task, a split) hides browser pages while it's under way: the class "no-select"
// marks one. If its release was missed (let go over a page, or outside the window), the class
// stayed and every page stayed hidden: black, or a frozen picture that a reload didn't change.
// So a drag only counts while a button is really down, and a move with no button down ends a
// stuck one (a pointerup is sent for the drag's own listeners to finish with).
let buttonsDown = false;
/** Counts presses: an answer about an earlier one doesn't end a later drag. */
let presses = 0;
let askingButton = false;

/**
 * Where the native page goes: its slot, but while a divider beside it is dragged, a little short
 * of it. Moving the page takes a moment, and it's drawn above the app: it would cover the line.
 */
const DIVIDER_ROOM = 12;
function pageBox(r: DOMRect): { x: number; y: number; width: number; height: number } {
  const box = { x: r.left, y: r.top, width: r.width, height: r.height };
  const divider = draggedDivider();
  if (!divider || r.width < 60 || r.height < 60) return box;
  const d = divider.getBoundingClientRect();
  const near = (edge: number, line: number) => Math.abs(edge - line) < 24;
  if (divider.getAttribute("aria-orientation") === "horizontal") {
    if (d.right <= r.left || d.left >= r.right) return box;
    const line = (d.top + d.bottom) / 2;
    if (near(r.top, line)) return { ...box, y: r.top + DIVIDER_ROOM, height: r.height - DIVIDER_ROOM };
    if (near(r.bottom, line)) return { ...box, height: r.height - DIVIDER_ROOM };
  } else {
    if (d.bottom <= r.top || d.top >= r.bottom) return box;
    const line = (d.left + d.right) / 2;
    if (near(r.left, line)) return { ...box, x: r.left + DIVIDER_ROOM, width: r.width - DIVIDER_ROOM };
    if (near(r.right, line)) return { ...box, width: r.width - DIVIDER_ROOM };
  }
  return box;
}

if (typeof window !== "undefined") {
  const up = () => (buttonsDown = false);
  window.addEventListener("pointerdown", (e) => {
    presses++;
    buttonsDown = e.buttons !== 0;
  }, true);
  window.addEventListener("pointerup", up, true);
  window.addEventListener("pointercancel", up, true);
  window.addEventListener("blur", up);
  window.addEventListener(
    "pointermove",
    (e) => {
      // A divider's drag: WebKit can say no button is held in the middle of one (dragGuard.ts sorts it out).
      if (draggingDivider()) return;
      if (e.buttons !== 0 || !document.documentElement.classList.contains("no-select")) {
        buttonsDown = e.buttons !== 0;
        return;
      }
      // Said of a tab's drag too: macOS is asked before it's ended.
      if (askingButton) return;
      askingButton = true;
      const press = presses;
      void invoke<boolean>("mouse_button_down")
        .catch(() => false)
        .then((down) => {
          if (down || press !== presses || !document.documentElement.classList.contains("no-select")) return;
          buttonsDown = false;
          perfLog("[browser] a drag's release was missed: ended it, so browser pages show again");
          window.dispatchEvent(new PointerEvent("pointerup", { clientX: e.clientX, clientY: e.clientY, bubbles: true }));
          document.documentElement.classList.remove("no-select", "resizing-panes");
        })
        .finally(() => (askingButton = false));
    },
    true,
  );
}

/**
 * A browser tab. In the app, the page is a native WebKit view (browser.rs)
 * kept exactly over this tab's page area, so any site works, with real history
 * and logins shared across tasks. The toolbar is ours.
 *
 * For local addresses it first checks something is listening; until then it
 * explains that the dev server isn't running and keeps checking.
 */
export function BrowserView({
  zoom = 1,
  browserId,
  url,
  port,
  onNavigate,
  onTitle,
  onPageFocus,
  onOpenTab,
  spotify = false,
}: {
  /** Spotify's page: it reports what's playing (the sidebar's player) and doesn't leave Spotify. */
  spotify?: boolean;
  /** Page zoom (1 = 100%), ⌘+ / ⌘−. */
  zoom?: number;
  browserId: string;
  url: string;
  port: number;
  /** The page moved to a new URL (saved in the layout). */
  onNavigate: (url: string) => void;
  /** The page's title changed (shown on the tab). */
  onTitle: (title: string) => void;
  /** The page itself got focus (a click inside it), so its pane is the focused one. */
  onPageFocus: () => void;
  /** A link to open in a new tab: ⌘-click or middle-click (in the background), ⌘⇧-click, target="_blank". */
  onOpenTab?: (url: string, background: boolean) => void;
}) {
  // ⌘F: find on the page (browser.rs runs window.find in it and reports the matches).
  const [findOpen, closeFind, findNonce] = useFindRequest(`browser:${browserId}`);
  const [found, setFound] = useState<{ count: number; index: number | null } | null>(null);
  const findQuery = useRef("");
  const pageFind = (query: string, backwards: boolean, fresh: boolean) => {
    findQuery.current = query;
    if (!query) setFound(null);
    if (isNative() && opened.current) void invoke("browser_find", { id: instance.current, query, backwards, fresh }).catch(() => {});
  };
  const [target, setTarget] = useState(url); // last address opened from the bar
  const [pageUrl, setPageUrl] = useState(url); // where the page actually is
  const [address, setAddress] = useState(url);
  /** The page's own title (for naming a favourite), once it has told us. */
  const [pageTitle, setPageTitle] = useState("");
  const favorites = useFavorites();
  const starred = favorites.length > 0 && isFavorite(pageUrl);

  // Address bar suggestions: favourites and pages visited often (completed inline as
  // you type, like Chrome), then Google's search suggestions.
  const [typed, setTyped] = useState("");
  const [suggesting, setSuggesting] = useState(false);
  const [picked, setPicked] = useState(-1);
  const [searches, setSearches] = useState<string[]>([]);
  // The completion's part to select (what you didn't type), after each keystroke. A new pair every
  // time, so it applies even when the address comes out the same (typing the completion's next
  // letter): keyed on the address alone it didn't, the completion was left unselected and typing
  // went on after it.
  const [selectAfter, setSelectAfter] = useState<{ range: [number, number] } | null>(null);
  const shownUrl = useRef(url);
  shownUrl.current = pageUrl;
  useLayoutEffect(() => {
    if (selectAfter && addressRef.current) addressRef.current.setSelectionRange(selectAfter.range[0], selectAfter.range[1]);
  }, [selectAfter]);
  useEffect(() => {
    const q = typed.trim();
    if (!suggesting || !q || /^:?\d{2,5}$/.test(q)) return setSearches([]);
    let stale = false;
    const t = setTimeout(() => {
      void daemon.searchSuggestions(q).then((list) => !stale && setSearches(list)).catch(() => {});
    }, 150);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [typed, suggesting]);
  const local = suggesting ? localSuggestions(typed, favorites) : [];
  const suggestions: Suggestion[] = [
    ...local,
    ...searches
      .filter((q) => q.toLowerCase() !== typed.trim().toLowerCase() || !local.length)
      .slice(0, Math.max(2, 8 - local.length))
      .map((q): Suggestion => ({ kind: "search", value: q, title: q })),
  ];
  const closeSuggestions = () => {
    setSuggesting(false);
    setPicked(-1);
    setSearches([]);
  };
  const pick = (sg: Suggestion) => {
    closeSuggestions();
    go(sg.value);
    addressRef.current?.blur();
  };
  const [loading, setLoading] = useState(false);
  const [checkKey, setCheckKey] = useState(0);
  const [reach, setReach] = useState<Reachability>(isLocal(url) ? "checking" : "up");
  const [frameKey, setFrameKey] = useState(0);
  /** The page area; the native page sits exactly over `slotRef` (all of it, or the phone frame in it). */
  const areaRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  /** A still of the page, shown while it's hidden under something of the app's (a dialog). */
  const [still, setStill] = useState<string | null>(null);
  /** A link right-clicked in the page: its menu, at that point in the window. */
  const [linkMenu, setLinkMenu] = useState<{ url: string; x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Nothing around a browser tab scrolls, but WebKit still scrolls a clipped (overflow-hidden)
  // box to bring a focused field or the address bar's suggestions into view. Outside full
  // screen, after a search, that moved the panel up: the toolbar went out of sight and the
  // page, which follows its slot, covered it, until a resize put the scroll back. So any
  // scroll of the boxes this tab sits in (or of the window) is undone at once.
  useEffect(() => {
    const onScroll = (e: Event) => {
      const root = rootRef.current;
      if (!root) return;
      if (e.target === document) {
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
        return;
      }
      const el = e.target;
      if (!(el instanceof HTMLElement) || !el.contains(root)) return;
      const { overflowX, overflowY } = getComputedStyle(el);
      if (/auto|scroll/.test(overflowX + overflowY)) return; // a real scroller: leave it
      if (el.scrollTop || el.scrollLeft) {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    };
    document.addEventListener("scroll", onScroll, true);
    return () => document.removeEventListener("scroll", onScroll, true);
  }, []);

  // Phone view: the page in a phone-sized frame, as an iPhone (see browser.rs). Kept per tab.
  const [device, setDeviceState] = useState<Device | null>(() => (spotify ? null : loadDevice(browserId))); // Spotify: no phone view (nor its button)
  const setDevice = (d: Device | null) => {
    setDeviceState(d);
    saveDevice(browserId, d);
  };
  const mobile = !!device;
  const [area, setArea] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // A phone bigger than the area is shown smaller (the page zoomed out to match), so
  // the page still lays out at the phone's width.
  const fit = device && area.w ? Math.min(1, (area.w - 2 * FRAME_PAD - HANDLE) / device.w, (area.h - 2 * FRAME_PAD - HANDLE) / device.h) : 1;
  const scale = Math.max(0.2, fit);
  const [resizing, setResizing] = useState(false);
  const startResize = (e: React.PointerEvent, axis: "x" | "y" | "xy") => {
    if (!device) return;
    e.preventDefault();
    // The drag stays with the handle even over the page (macOS sends a drag to where it began).
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, w: device.w, h: device.h };
    setResizing(true);
    const move = (ev: PointerEvent) => {
      // Centred frame: it grows both ways, so the edge under the cursor moves half as far.
      const w = axis !== "y" ? clamp(Math.round(start.w + (2 * (ev.clientX - start.x)) / scale), 240, 1600) : start.w;
      const h = axis !== "x" ? clamp(Math.round(start.h + (ev.clientY - start.y) / scale), 320, 2400) : start.h;
      setDeviceState({ name: "Responsive", w, h });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setResizing(false);
      setDeviceState((d) => (saveDevice(browserId, d), d));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const addressRef = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  // One native webview per mount (React may mount twice in development; each
  // mount must only ever close its own).
  const instance = useRef("");

  // Latest values for the long-lived effects below.
  const live = useRef({ reach, target, onNavigate, onTitle, onPageFocus, onOpenTab });
  live.current = { reach, target, onNavigate, onTitle, onPageFocus, onOpenTab };

  useEffect(() => {
    if (document.activeElement !== addressRef.current) setAddress(pageUrl);
  }, [pageUrl]);

  // A new, empty tab: ready to type an address or a search.
  useEffect(() => {
    // Not in a closed side panel (squeezed to nothing, but loaded): your typing would go nowhere.
    if (!url)
      requestAnimationFrame(() => {
        if (addressRef.current?.closest('[data-slot="resizable-panel"]')?.clientWidth !== 0) addressRef.current?.focus();
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const hasPage = target !== "";

  // The page's zoom: the tab's own (⌘+ / ⌘−), times phone view's fit.
  // Spotify's page won't go narrower than 800 px or shorter than 600 (it cuts off the rest), so in
  // less room it's zoomed out until all of it fits, following the panel's size.
  const spotifyFit = spotify && area.w && area.h ? Math.max(0.3, Math.floor(Math.min(1, area.w / SPOTIFY_MIN.w, area.h / SPOTIFY_MIN.h) * 100) / 100) : 1;
  const pageZoom = spotifyFit < 1 ? Math.min(zoom, spotifyFit) : zoom * (device ? scale : 1);
  const zoomRef = useRef(pageZoom);
  zoomRef.current = pageZoom;
  useEffect(() => {
    if (isNative() && opened.current) void invoke("browser_set_zoom", { id: instance.current, scale: pageZoom }).catch(() => {});
  }, [pageZoom]);

  // ── Native webview: created once there's a page, closed with the tab ───────
  // Set while the tab itself goes (another task shown, the side panel closed), as opposed
  // to the page being re-created (phone view): its page is then kept for a while, hidden.
  // Declared before the page's effect so its cleanup runs first.
  const leaving = useRef(false);
  /** The page was kept from before: already loaded, so the dev-server check doesn't reload it. */
  const keptPage = useRef(false);
  /** Page views that have sent any event (a load starting, a title…). */
  const heard = useRef(new Set<string>());
  useEffect(() => {
    leaving.current = false;
    return () => {
      leaving.current = true;
    };
  }, []);
  useEffect(() => {
    if (!isNative() || !hasPage) return;
    const kept = unparkBrowser(browserId, mobile);
    if (kept) {
      instance.current = kept;
      opened.current = true;
      keptPage.current = true;
      liveViews.add(kept);
      if (zoomRef.current !== 1) void invoke("browser_set_zoom", { id: kept, scale: zoomRef.current }).catch(() => {});
      return () => {
        opened.current = false;
        liveViews.delete(kept);
        if (leaving.current) parkBrowser(browserId, kept, mobile);
        else void invoke("browser_close", { id: kept }).catch(() => {});
      };
    }
    let closed = false;
    const id = `${browserId}-${Math.random().toString(36).slice(2, 8)}`;
    instance.current = id;
    const r = slotRef.current?.getBoundingClientRect();
    invoke("browser_open", {
      id,
      mobile,
      spotify,
      // Switching phone view re-creates the page: at the address it's at now.
      url: shownUrl.current || live.current.target,
      x: r?.left ?? 0,
      y: r?.top ?? 0,
      width: r?.width ?? 1,
      height: r?.height ?? 1,
    })
      .then(() => {
        if (closed) void invoke("browser_close", { id });
        else {
          opened.current = true;
          liveViews.add(id);
          // A new page that never starts loading means WebKit itself isn't answering (not the
          // app hiding it): noted, to tell the two apart.
          setTimeout(() => {
            if (!closed && !heard.current.has(id)) perfLog(`[browser] a new page sent nothing in 10 s (${liveViews.size} page(s) open)`);
          }, 10_000);
          if (zoomRef.current !== 1) void invoke("browser_set_zoom", { id, scale: zoomRef.current }).catch(() => {});
        }
      })
      .catch((err) => console.error("[browser] open failed", err));
    return () => {
      const wasOpen = opened.current;
      closed = true;
      opened.current = false;
      liveViews.delete(id);
      // The tab went off screen: keep the page, hidden, to come back to.
      if (leaving.current && wasOpen) return parkBrowser(browserId, id, mobile);
      // Close it, and hide anything no mounted tab owns (in case a close failed).
      void invoke("browser_close", { id }).catch(() => {});
      void invoke("browser_keep_only", { ids: [...liveViews] }).catch(() => {});
    };
  }, [browserId, hasPage, mobile]); // eslint-disable-line react-hooks/exhaustive-deps

  // The workspace asks for keyboard focus here after a tab switch (see focusTabset).
  useEffect(() => {
    const el = areaRef.current;
    if (!el || !isNative()) return;
    // Two frames: the view is shown by the next visibility check, and a hidden one can't take focus.
    const focusPage = () =>
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (opened.current) void invoke("browser_focus", { id: instance.current }).catch(() => {});
        }),
      );
    el.addEventListener("ao:focus-page", focusPage);
    return () => el.removeEventListener("ao:focus-page", focusPage);
  }, []);

  // Keep it over the page area, and hidden whenever the area isn't really
  // visible: hidden tab, collapsed pane, a tab drag, an overlapping menu or dialog.
  useEffect(() => {
    if (!isNative()) return;
    let raf = 0;
    let lastBounds = "";
    // When the bounds last changed, and whether they've been sent again since they settled.
    let changedAt = 0;
    let settled = true;
    let checkedAt = 0;
    let lastVisible: boolean | null = null;
    // Each show or hide: a still that arrives after a newer one is dropped.
    let visToken = 0;
    let lastId = "";
    let coveredSince = 0;
    let coverLogged = false;
    /** A move or resize of the page is on its way. */
    let placing = false;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = slotRef.current;
      if (!opened.current || !el) return;
      // A new page view (phone view switched on or off re-creates it) starts hidden and
      // unplaced: forget what was sent for the old one, so it's shown and placed.
      if (instance.current !== lastId) {
        lastId = instance.current;
        lastBounds = "";
        lastVisible = null;
      }
      const r = el.getBoundingClientRect();
      const shown =
        r.width > 4 &&
        r.height > 4 &&
        el.getClientRects().length > 0 &&
        live.current.reach === "up" &&
        live.current.target !== "";
      // Something of the app's over it (a dialog, a menu) or a drag under way: the page is
      // hidden (it would sit above them), and a still of it shows in its place.
      // Not while resizing panes: the page stays and is laid out afresh as its width changes (a
      // still would stretch). The drag isn't lost over it: macOS keeps sending a drag's moves and
      // its release to the view it began in.
      const root = document.documentElement.classList;
      const dragging = buttonsDown && root.contains("no-select") && !root.contains("resizing-panes");
      const over = shown && !dragging ? overlayOver(r) : null;
      const covered = shown && (dragging || !!over);
      const visible = shown && !covered;
      // Kept hidden by something for a while: noted once (what kind, never the page).
      if (covered) {
        coveredSince ||= performance.now();
        if (!coverLogged && performance.now() - coveredSince > 8000) {
          coverLogged = true;
          perfLog(`[browser] a page has been kept hidden 8 s by ${dragging ? "a drag" : over}`);
        }
      } else {
        coveredSince = 0;
        coverLogged = false;
      }
      if (visible) {
        const box = pageBox(r);
        const bounds = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
        const place = (check = false) => {
          placing = true;
          void invoke<boolean>("browser_set_bounds", { id: instance.current, ...box, viewportHeight: window.innerHeight }).then((moved) => {
            // Its bounds hadn't changed here, yet the page wasn't over its slot: something on
            // the native side moved it (it's put back now). Logged, to find out what.
            if (check && moved) console.warn("[browser] the page had moved off its slot; put back", bounds);
          })
          .catch(() => {})
          .finally(() => (placing = false));
        };
        // One at a time: resizing, a slow page gets the latest size next, not every one between.
        if (placing) {
          // Looked at again next frame.
        } else if (bounds !== lastBounds) {
          lastBounds = bounds;
          changedAt = performance.now();
          settled = false;
          place();
        } else if (!settled && performance.now() - changedAt > 150) {
          // Sent again once it stops moving: while a window or panel resizes, several are in
          // flight at once and can land out of order, leaving the page where an older one put
          // it (over the toolbar, say), with nothing left to correct it.
          settled = true;
          place();
        } else if (settled && performance.now() - checkedAt > 500) {
          // Twice a second, sent again even unchanged: if the native page was moved (over
          // the toolbar, say, outside full screen), it's back within half a second.
          checkedAt = performance.now();
          place(true);
        }
      }
      if (visible !== lastVisible) {
        const wasShown = lastVisible === true;
        lastVisible = visible;
        const token = ++visToken;
        const id = instance.current;
        if (covered && wasShown) {
          // The still first, then hide: the page's area doesn't go black under a menu or dialog.
          // Hidden only once the still is decoded and drawn (two frames after it's set): hiding
          // as it was set left a frame or two of neither, a black flash.
          const show = over ? holdOverlays() : null;
          const hide = () => (token === visToken ? invoke("browser_set_visible", { id, visible: false }).catch(() => {}) : Promise.resolve());
          const late = show && setTimeout(() => void hide().then(show), LEAVE_MAX_MS);
          void invoke<string>("browser_snapshot", { id })
            .then(async (url) => {
              if (token !== visToken) return;
              const img = new Image();
              img.src = url;
              await img.decode().catch(() => {});
              if (token !== visToken) return;
              setStill(url);
              await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            })
            .catch(() => {})
            .then(hide)
            .then(() => {
              if (late) clearTimeout(late);
              show?.();
            });
        } else {
          void invoke("browser_set_visible", { id, visible });
          // Shown again: the still goes once the page is drawn over it.
          if (visible) setTimeout(() => token === visToken && setStill(null), 150);
          else if (!covered) setStill(null);
        }
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [browserId]);

  // Events from the page: navigation, title, focus, and app shortcuts typed in it.
  useEffect(() => {
    if (!isNative()) return;
    const unlisten = listen<BrowserEvent>("browser-event", ({ payload: e }) => {
      heard.current.add(e.id);
      if (e.id !== instance.current) return;
      if (e.kind === "loading") {
        setLoading(true);
        setPageUrl(e.url);
      } else if (e.kind === "loaded") {
        setLoading(false);
        setPageUrl(e.url);
        recordVisit(e.url);
        live.current.onNavigate(e.url);
        void learnPageIcon(e.id, e.url);
      } else if (e.kind === "urlChanged") {
        // Changed page in place (pushState, back within a site): no load to wait for.
        setPageUrl(e.url);
        recordVisit(e.url);
        live.current.onNavigate(e.url);
      } else if (e.kind === "title") {
        if (e.title) {
          live.current.onTitle(e.title);
          setPageTitle(e.title);
          recordTitle(shownUrl.current, e.title);
        }
      } else if (e.kind === "find") {
        setFound({ count: e.count, index: e.index >= 0 ? e.index : null });
      } else if (e.kind === "open") {
        live.current.onOpenTab?.(e.url, e.background);
      } else if (e.kind === "linkMenu") {
        // The page's own position, scaled by its zoom, from where the page sits in the window.
        const r = slotRef.current?.getBoundingClientRect();
        if (r && /^https?:/i.test(e.url)) setLinkMenu({ url: e.url, x: r.left + e.x * zoomRef.current, y: r.top + e.y * zoomRef.current });
      } else if (e.kind === "focus") {
        live.current.onPageFocus();
      } else if (e.kind === "key") {
        live.current.onPageFocus();
        if (e.code === "KeyL") {
          addressRef.current?.focus();
        } else if (e.code === "KeyR") {
          void invoke("browser_history", { id: instance.current, action: "reload" });
        } else if ((e.code === "BracketLeft" || e.code === "BracketRight") && !e.shift) {
          void invoke("browser_history", { id: instance.current, action: e.code === "BracketLeft" ? "back" : "forward" });
        } else {
          // Hand it to the app's shortcut handler as if pressed outside the page.
          window.dispatchEvent(
            new KeyboardEvent("keydown", { code: e.code, metaKey: true, shiftKey: e.shift, altKey: e.alt, bubbles: true, cancelable: true }),
          );
        }
      }
    });
    return () => void unlisten.then((fn) => fn());
  }, [browserId]);

  // ── Local dev servers: check something answers before showing the page ─────
  useEffect(() => {
    if (!isLocal(target)) return setReach("up");
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      try {
        await fetch(target, { mode: "no-cors", cache: "no-store", signal: ctrl.signal });
        if (cancelled) return;
        // It just came up: load it (the webview may have shown an error page). A page kept
        // from before is already loaded: left as it was.
        const kept = keptPage.current;
        keptPage.current = false;
        if (live.current.reach !== "up" && isNative() && !kept) void invoke("browser_navigate", { id: instance.current, url: target }).catch(() => {});
        setReach("up");
      } catch {
        if (cancelled) return;
        keptPage.current = false;
        setReach("down");
        timer = setTimeout(check, 2000);
      } finally {
        clearTimeout(t);
      }
    };
    setReach((r) => (r === "up" ? r : "checking"));
    void check();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [target, checkKey, browserId]);

  const go = (raw: string) => {
    const next = normalizeUrl(raw);
    if (!next) return;
    setTarget(next);
    setPageUrl(next);
    setAddress(next);
    setPageTitle("");
    if (isLocal(next)) setReach("checking");
    if (isNative() && hasPage) void invoke("browser_navigate", { id: instance.current, url: next }).catch(() => {});
    else {
      if (!isNative()) recordVisit(next);
      setFrameKey((k) => k + 1);
      onTitle(browserTitle(next));
    }
    onNavigate(next);
  };
  const history = (action: "back" | "forward" | "reload") => {
    if (action === "reload") setCheckKey((k) => k + 1);
    if (isNative()) void invoke("browser_history", { id: instance.current, action }).catch(() => {});
    else if (action === "reload") setFrameKey((k) => k + 1);
  };

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-background">
      <div
        className="flex h-9 shrink-0 items-center gap-1 border-b px-2"
        // ⌘[ / ⌘] from the toolbar too (the page itself sends them as "key" events).
        onKeyDown={(e) => {
          if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || !hasPage || !isNative()) return;
          if (e.code !== "BracketLeft" && e.code !== "BracketRight") return;
          e.preventDefault();
          history(e.code === "BracketLeft" ? "back" : "forward");
        }}
      >
        <NavButton title="Back (⌘[)" disabled={!isNative() || !hasPage} onClick={() => history("back")}>
          <ArrowLeft className="size-3.5" />
        </NavButton>
        <NavButton title="Forward (⌘])" disabled={!isNative() || !hasPage} onClick={() => history("forward")}>
          <ArrowRight className="size-3.5" />
        </NavButton>
        <NavButton title="Reload (⌘R)" disabled={!hasPage} onClick={() => history("reload")}>
          <RotateCw className={cn("size-3.5", loading && "animate-spin text-sky-400")} />
        </NavButton>
        {spotify ? (
          // Spotify's tab stays on Spotify: its address is shown, not typed in.
          <div
            title={pageUrl}
            className="flex h-7 min-w-0 flex-1 cursor-default items-center gap-1.5 rounded-md bg-muted/40 px-2.5 text-xs text-muted-foreground select-none"
          >
            <Lock className="size-3 shrink-0" />
            <span className="truncate">{bare(pageUrl)}</span>
          </div>
        ) : (
        <form
          className="relative min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            const sg = picked >= 0 ? suggestions[picked] : undefined;
            if (sg) return pick(sg);
            closeSuggestions();
            go(address);
            addressRef.current?.blur();
          }}
        >
          <input
            ref={addressRef}
            value={address}
            onChange={(e) => {
              const v = e.target.value;
              // Deleting never re-completes (else backspace could never remove the completion).
              const deleting = ((e.nativeEvent as InputEvent).inputType ?? "").startsWith("delete");
              setTyped(v);
              setSuggesting(true);
              setPicked(-1);
              const rest = deleting ? "" : inlineCompletion(v, localSuggestions(v, favorites)[0]);
              setSelectAfter(rest ? { range: [v.length, v.length + rest.length] } : null);
              setAddress(v + rest);
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => closeSuggestions()}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                // First Esc closes the suggestions; the next puts the page's address back.
                if (suggesting && suggestions.length) return closeSuggestions();
                setAddress(pageUrl);
                e.currentTarget.blur();
              } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggesting && suggestions.length) {
                e.preventDefault();
                const next = Math.max(-1, Math.min(suggestions.length - 1, picked + (e.key === "ArrowDown" ? 1 : -1)));
                setPicked(next);
                setAddress(next < 0 ? typed : suggestions[next].kind === "search" ? suggestions[next].value : bare(suggestions[next].value));
              }
            }}
            spellCheck={false}
            autoComplete="off"
            placeholder="Search Google or enter an address  ⌘L"
            className="h-7 w-full rounded-md border border-input bg-transparent px-2.5 text-xs outline-none transition-colors focus:border-sky-500/70 dark:bg-input/30"
          />
          {/* Suggestions. data-covers-app: the page (a native view above the app) steps aside while they're open. */}
          {suggesting && suggestions.length > 0 && (
            <ul
              data-covers-app
              onMouseDown={(e) => e.preventDefault()}
              className="absolute top-full right-0 left-0 z-50 mt-1 overflow-hidden rounded-lg border bg-popover py-1 shadow-xl duration-100 animate-in fade-in-0"
            >
              {suggestions.map((sg, i) => {
                const Icon = sg.kind === "favorite" ? Star : sg.kind === "history" ? Clock : Search;
                return (
                  <li key={`${sg.kind}:${sg.value}`}>
                    <button
                      type="button"
                      onClick={() => pick(sg)}
                      onMouseEnter={() => setPicked(i)}
                      className={cn("flex w-full items-center gap-2.5 px-2.5 py-1.5 text-left text-xs", i === picked && "bg-muted")}
                    >
                      {sg.kind === "search" ? (
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <SiteIcon url={sg.value} className="size-4 rounded-[4px] [&>img]:size-3" />
                      )}
                      {sg.kind === "search" ? (
                        <span className="truncate">{sg.value}</span>
                      ) : (
                        <>
                          <span className="max-w-[45%] shrink-0 truncate">{sg.title}</span>
                          <span className="min-w-0 truncate text-[11px] text-muted-foreground">{bare(sg.value)}</span>
                        </>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </form>
        )}
        {/* Not for Spotify: phone view, favourites and your own browser have no use there. */}
        {!spotify && (
          <>
        <NavButton
          title={device ? "Leave phone view" : "Phone view: the page as on a phone (an iPhone's size and browser; the mouse acts as a finger)"}
          disabled={!hasPage}
          onClick={() => setDevice(device ? null : DEVICES[0])}
        >
          <Smartphone className={cn("size-3.5", device && "text-sky-400")} />
        </NavButton>
        <NavButton
          title={starred ? "Remove from favourites" : "Add to favourites (on every new tab, in every task)"}
          disabled={!hasPage}
          onClick={() => toggleFavorite(pageUrl, pageTitle || browserTitle(pageUrl))}
        >
          <Star className={cn("size-3.5 transition-colors", starred && "fill-amber-400 text-amber-400")} />
        </NavButton>
        <NavButton title="Open in your browser" disabled={!hasPage} onClick={() => void openUrl(pageUrl).catch(() => window.open(pageUrl, "_blank"))}>
          <ExternalLink className="size-3.5" />
        </NavButton>
          </>
        )}
      </div>

      {/* Phone view's controls: the device, its size (type it, or drag the frame's edges), rotate. */}
      {device && hasPage && (
        <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-sidebar px-2 text-xs duration-150 animate-in fade-in-0">
          <Smartphone className="size-3.5 text-sky-400" />
          <select
            value={DEVICES.some((d) => d.name === device.name) ? device.name : "Responsive"}
            onChange={(e) => {
              const d = DEVICES.find((x) => x.name === e.target.value);
              setDevice(d ? (device.h < device.w ? { ...d, w: d.h, h: d.w } : d) : { ...device, name: "Responsive" });
            }}
            className="h-6 rounded-md border border-input bg-transparent px-1.5 outline-none focus:border-sky-500/70"
          >
            {DEVICES.map((d) => (
              <option key={d.name} value={d.name}>
                {d.name}
              </option>
            ))}
            <option value="Responsive">Responsive</option>
          </select>
          <SizeInput value={device.w} min={240} max={1600} onChange={(w) => setDevice({ name: "Responsive", w, h: device.h })} />
          <span className="text-muted-foreground">×</span>
          <SizeInput value={device.h} min={320} max={2400} onChange={(h) => setDevice({ name: "Responsive", w: device.w, h })} />
          <NavButton title="Rotate" onClick={() => setDevice({ ...device, w: device.h, h: device.w })}>
            <RotateCcwSquare className="size-3.5" />
          </NavButton>
          {scale < 1 && <span className="text-muted-foreground tabular-nums">{Math.round(scale * 100)}%</span>}
          <span className="flex-1" />
          <NavButton title="Leave phone view" onClick={() => setDevice(null)}>
            <X className="size-3.5" />
          </NavButton>
        </div>
      )}

      {/* ⌘F: the page's own find. A strip above the page, since nothing may cover it. */}
      {findOpen && (
        <FindBar
          inline
          engine={{
            search: (q) => pageFind(q, false, true),
            next: () => pageFind(findQuery.current, false, false),
            prev: () => pageFind(findQuery.current, true, false),
            clear: () => {
              setFound(null);
              pageFind("", false, true);
            },
            count: found?.count ?? null,
            index: found?.index ?? null,
          }}
          onClose={() => {
            closeFind();
            if (opened.current) void invoke("browser_focus", { id: instance.current }).catch(() => {});
          }}
          nonce={findNonce}
          placeholder="Find on this page"
        />
      )}

      {/* The page area. In the app the native page sits exactly over the slot: all of
          it, or, in phone view, the phone-sized frame centred in it. */}
      {/* The slot starts 4 px in: the panel's divider lights up there, and a page would cover it. */}
      <div ref={areaRef} data-browser-page="" className={cn("relative min-h-0 flex-1 bg-background", device && hasPage && "overflow-hidden bg-muted/25", resizing && "select-none")}>
      <div
        ref={slotRef}
        className={device && hasPage ? "absolute overflow-hidden bg-background shadow-2xl ring-1 ring-border" : "absolute inset-0 left-1"}
        style={
          device && hasPage
            ? {
                width: device.w * scale,
                height: device.h * scale,
                left: Math.max(FRAME_PAD, (area.w - HANDLE - device.w * scale) / 2),
                top: Math.max(FRAME_PAD, (area.h - HANDLE - device.h * scale) / 2),
              }
            : undefined
        }
      >
        {linkMenu && (
          <LinkMenu
            {...linkMenu}
            onClose={() => setLinkMenu(null)}
            onOpenTab={live.current.onOpenTab ? (u) => live.current.onOpenTab?.(u, false) : undefined}
          />
        )}
        {still && <img src={still} alt="" aria-hidden className="pointer-events-none absolute inset-0 z-10 size-full select-none" draggable={false} />}
        {!hasPage ? (
          // Scrolls when there are many favourites; centred while they fit.
          <div className="absolute inset-0 overflow-y-auto">
            <div className="flex min-h-full flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <Globe className="size-8 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">Type an address, or anything else to search Google.</p>
              <button
                onClick={() => go(String(port))}
                className="rounded-md border px-3 py-1 text-xs transition-colors hover:bg-muted"
                title="This task's dev server ($PORT)"
              >
                Open this task's dev server · localhost:{port}
              </button>
              <FavoriteTiles favorites={favorites} onOpen={(u) => go(u)} />
            </div>
          </div>
        ) : reach !== "up" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <Globe className={cn("size-8 text-muted-foreground/60", reach === "checking" && "animate-pulse")} />
            {reach === "checking" ? (
              <p className="text-sm text-muted-foreground">Connecting to {browserTitle(target)}…</p>
            ) : (
              <>
                <p className="text-sm font-medium">Nothing is running on {browserTitle(target)} yet</p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  {portOf(target) === port ? (
                    <>
                      Start the dev server in this task's terminal; it gets <code className="font-mono">$PORT={port}</code>.
                    </>
                  ) : (
                    <>
                      Start a server on that port, or go to this task's own port,{" "}
                      <button className="underline hover:text-foreground" onClick={() => go(String(port))}>
                        localhost:{port}
                      </button>
                      .
                    </>
                  )}{" "}
                  This page checks again every few seconds and opens it as soon as it answers.
                </p>
                <button
                  onClick={() => setCheckKey((k) => k + 1)}
                  className="rounded-md border px-3 py-1 text-xs transition-colors hover:bg-muted"
                >
                  Check now
                </button>
              </>
            )}
          </div>
        ) : (
          !isNative() && (
            <iframe
              key={`${target}#${frameKey}`}
              src={target}
              title={browserTitle(target)}
              className="absolute inset-0 size-full border-0 bg-white"
              allow="clipboard-read; clipboard-write; fullscreen"
            />
          )
        )}
      </div>
      {/* Drag the frame's right edge, bottom edge or corner to resize it: the page
          resizes live, and the size updates in the phone bar above. */}
      {device && hasPage && (
        <>
          {(() => {
            const fw = device.w * scale;
            const fh = device.h * scale;
            const left = Math.max(FRAME_PAD, (area.w - HANDLE - fw) / 2);
            const top = Math.max(FRAME_PAD, (area.h - HANDLE - fh) / 2);
            const grip = "absolute rounded-full bg-muted-foreground/40 transition-colors hover:bg-sky-400";
            return (
              <>
                <div onPointerDown={(e) => startResize(e, "x")} title="Drag to resize" className="absolute cursor-ew-resize" style={{ left: left + fw, top, width: HANDLE, height: fh }}>
                  <span className={grip} style={{ left: HANDLE / 2 - 2, top: fh / 2 - 16, width: 4, height: 32 }} />
                </div>
                <div onPointerDown={(e) => startResize(e, "y")} title="Drag to resize" className="absolute cursor-ns-resize" style={{ left, top: top + fh, width: fw, height: HANDLE }}>
                  <span className={grip} style={{ left: fw / 2 - 16, top: HANDLE / 2 - 2, width: 32, height: 4 }} />
                </div>
                <div onPointerDown={(e) => startResize(e, "xy")} title="Drag to resize" className="absolute cursor-nwse-resize" style={{ left: left + fw, top: top + fh, width: HANDLE, height: HANDLE }} />
              </>
            );
          })()}
        </>
      )}
      </div>
    </div>
  );
}

/** Phone view's sizes (CSS pixels, portrait). */
interface Device {
  name: string;
  w: number;
  h: number;
}
const DEVICES: Device[] = [
  { name: "iPhone 15", w: 393, h: 852 },
  { name: "iPhone SE", w: 375, h: 667 },
  { name: "iPhone 15 Pro Max", w: 430, h: 932 },
  { name: "Pixel 8", w: 412, h: 915 },
  { name: "Galaxy S23", w: 360, h: 780 },
  { name: "iPad mini", w: 744, h: 1133 },
];
/** Room around the phone frame, and the resize handles' thickness. */
const FRAME_PAD = 16;
/** The least room Spotify's page lays itself out for. */
const SPOTIFY_MIN = { w: 800, h: 600 };
const HANDLE = 14;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const DEVICE_KEY = (id: string) => `kuroko.browserDevice.${id}`;
function loadDevice(id: string): Device | null {
  try {
    const d = JSON.parse(localStorage.getItem(DEVICE_KEY(id)) ?? "null") as Device | null;
    return d && d.w > 0 && d.h > 0 ? d : null;
  } catch {
    return null;
  }
}
function saveDevice(id: string, d: Device | null) {
  try {
    if (d) localStorage.setItem(DEVICE_KEY(id), JSON.stringify(d));
    else localStorage.removeItem(DEVICE_KEY(id));
  } catch {
    // kept for this session only
  }
}

/** A width or height for phone view: typed, applied on Enter or leaving the field. */
function SizeInput({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n) && n > 0) onChange(clamp(Math.round(n), min, max));
    else setText(String(value));
  };
  return (
    <input
      value={text}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (commit(), e.currentTarget.blur())}
      inputMode="numeric"
      className="h-6 w-12 rounded-md border border-input bg-transparent px-1.5 text-center tabular-nums outline-none focus:border-sky-500/70"
    />
  );
}

/** Favourites shown before collapsing the rest behind "+N more" (four rows of three). */
const CARDS_FOLDED = 11;

/**
 * A new tab's favourites, as cards: centred whatever the count (a lone pair sits in
 * the middle, not off to the left); past four rows, the rest open from "+N more".
 */
/**
 * A link's right-click menu (the page asked for it: see browser.rs). Fixed at the click, over the
 * page, which is hidden meanwhile (it's marked as covering the app). Closes on a choice, a click
 * elsewhere, Escape, or the window losing focus.
 */
function LinkMenu({ url, x, y, onClose, onOpenTab }: { url: string; x: number; y: number; onClose: () => void; onOpenTab?: (url: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  // Kept inside the window.
  const W = 232;
  const H = onOpenTab ? 120 : 88;
  const left = Math.min(x, window.innerWidth - W - 8);
  const top = y + H > window.innerHeight - 8 ? Math.max(8, y - H) : y;
  const choose = (f: () => void) => () => {
    f();
    onClose();
  };
  const item = "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-muted focus:bg-muted focus:outline-none";
  // In the body: fixed means the window, whatever the panels around it do.
  return createPortal(
    <div
      ref={ref}
      data-covers-app=""
      role="menu"
      tabIndex={-1}
      style={{ left, top, width: W }}
      className="fixed z-50 rounded-md border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 animate-in fade-in-0 zoom-in-95"
    >
      <p className="truncate px-2 pt-1 pb-1.5 text-[11px] text-muted-foreground" title={url}>
        {bare(url)}
      </p>
      <button role="menuitem" className={item} onClick={choose(() => void openUrl(url))}>
        <ExternalLink className="size-3.5" /> Open in default browser
      </button>
      {onOpenTab && (
        <button role="menuitem" className={item} onClick={choose(() => onOpenTab(url))}>
          <Globe className="size-3.5" /> Open in new tab
        </button>
      )}
      <button role="menuitem" className={item} onClick={choose(() => void navigator.clipboard.writeText(url))}>
        <Link2 className="size-3.5" /> Copy link
      </button>
    </div>,
    document.body,
  );
}

function FavoriteTiles({ favorites, onOpen }: { favorites: Favorite[]; onOpen: (url: string) => void }) {
  const [all, setAll] = useState(false);
  if (!favorites.length) return null;
  const folded = !all && favorites.length > CARDS_FOLDED + 1;
  const shown = folded ? favorites.slice(0, CARDS_FOLDED) : favorites;
  const card = "flex w-40 min-w-0 items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2 text-left transition-colors hover:bg-muted";
  return (
    <div className="mt-4 flex w-full max-w-lg flex-col items-center gap-2">
      <div className="flex flex-wrap justify-center gap-2">
        {shown.map((f) => (
          <button key={f.url} onClick={() => onOpen(f.url)} title={f.url} className={card}>
            <SiteIcon url={f.url} />
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium">{f.title}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{hostOf(f.url)}</span>
            </span>
          </button>
        ))}
        {folded && (
          <button onClick={() => setAll(true)} title="Show every favourite" className={cn(card, "text-muted-foreground")}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-medium">
              +{favorites.length - CARDS_FOLDED}
            </span>
            <span className="text-xs">More favourites</span>
          </button>
        )}
      </div>
      {all && favorites.length > CARDS_FOLDED + 1 && (
        <button onClick={() => setAll(false)} className="text-[11px] text-muted-foreground hover:text-foreground">
          Show fewer
        </button>
      )}
    </div>
  );
}

function NavButton({
  title,
  disabled,
  onClick,
  children,
}: {
  title: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
    >
      {children}
    </button>
  );
}
