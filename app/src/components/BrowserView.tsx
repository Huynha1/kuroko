import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, RotateCw } from "lucide-react";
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
  | { kind: "loading" | "loaded"; id: string; url: string }
  | { kind: "title"; id: string; title: string }
  | { kind: "key"; id: string; code: string; shift: boolean; alt: boolean }
  | { kind: "focus"; id: string };

// Anything the app draws that could overlap a native page: dialogs, menus,
// popovers, dropdowns. Native views sit above the HTML, so the page is hidden
// while one of these overlaps it. (Tooltips are ignored.)
const OVERLAYS =
  '[data-radix-popper-content-wrapper], [role="dialog"], [role="alertdialog"], [data-slot$="-overlay"], [data-covers-app]';

function coveredByOverlay(r: DOMRect): boolean {
  for (const el of document.querySelectorAll(OVERLAYS)) {
    if (el.querySelector('[data-slot="tooltip-content"]')) continue;
    const o = el.getBoundingClientRect();
    if (o.width && o.height && o.left < r.right && o.right > r.left && o.top < r.bottom && o.bottom > r.top) return true;
  }
  return false;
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
}: {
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
}) {
  const [target, setTarget] = useState(url); // last address opened from the bar
  const [pageUrl, setPageUrl] = useState(url); // where the page actually is
  const [address, setAddress] = useState(url);
  const [loading, setLoading] = useState(false);
  const [checkKey, setCheckKey] = useState(0);
  const [reach, setReach] = useState<Reachability>(isLocal(url) ? "checking" : "up");
  const [frameKey, setFrameKey] = useState(0);
  const slotRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const opened = useRef(false);
  // One native webview per mount (React may mount twice in development; each
  // mount must only ever close its own).
  const instance = useRef("");

  // Latest values for the long-lived effects below.
  const live = useRef({ reach, target, onNavigate, onTitle, onPageFocus });
  live.current = { reach, target, onNavigate, onTitle, onPageFocus };

  useEffect(() => {
    if (document.activeElement !== addressRef.current) setAddress(pageUrl);
  }, [pageUrl]);

  // A new, empty tab: ready to type an address or a search.
  useEffect(() => {
    if (!url) requestAnimationFrame(() => addressRef.current?.focus());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const hasPage = target !== "";

  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  useEffect(() => {
    if (isNative() && opened.current) void invoke("browser_set_zoom", { id: instance.current, scale: zoom }).catch(() => {});
  }, [zoom]);

  // ── Native webview: created once there's a page, closed with the tab ───────
  useEffect(() => {
    if (!isNative() || !hasPage) return;
    let closed = false;
    const id = `${browserId}-${Math.random().toString(36).slice(2, 8)}`;
    instance.current = id;
    const r = slotRef.current?.getBoundingClientRect();
    invoke("browser_open", {
      id,
      url: live.current.target,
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
          if (zoomRef.current !== 1) void invoke("browser_set_zoom", { id, scale: zoomRef.current }).catch(() => {});
        }
      })
      .catch((err) => console.error("[browser] open failed", err));
    return () => {
      closed = true;
      opened.current = false;
      liveViews.delete(id);
      // Close it, and hide anything no mounted tab owns (in case a close failed).
      void invoke("browser_close", { id }).catch(() => {});
      void invoke("browser_keep_only", { ids: [...liveViews] }).catch(() => {});
    };
  }, [browserId, hasPage]);

  // The workspace asks for keyboard focus here after a tab switch (see focusTabset).
  useEffect(() => {
    const el = slotRef.current;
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
    let lastVisible: boolean | null = null;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = slotRef.current;
      if (!opened.current || !el) return;
      const r = el.getBoundingClientRect();
      const visible =
        r.width > 4 &&
        r.height > 4 &&
        el.getClientRects().length > 0 &&
        live.current.reach === "up" &&
        live.current.target !== "" &&
        !document.documentElement.classList.contains("no-select") &&
        !coveredByOverlay(r);
      if (visible) {
        const bounds = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
        if (bounds !== lastBounds) {
          lastBounds = bounds;
          void invoke("browser_set_bounds", { id: instance.current, x: r.left, y: r.top, width: r.width, height: r.height });
        }
      }
      if (visible !== lastVisible) {
        lastVisible = visible;
        void invoke("browser_set_visible", { id: instance.current, visible });
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [browserId]);

  // Events from the page: navigation, title, focus, and app shortcuts typed in it.
  useEffect(() => {
    if (!isNative()) return;
    const unlisten = listen<BrowserEvent>("browser-event", ({ payload: e }) => {
      if (e.id !== instance.current) return;
      if (e.kind === "loading") {
        setLoading(true);
        setPageUrl(e.url);
      } else if (e.kind === "loaded") {
        setLoading(false);
        setPageUrl(e.url);
        live.current.onNavigate(e.url);
      } else if (e.kind === "title") {
        if (e.title) live.current.onTitle(e.title);
      } else if (e.kind === "focus") {
        live.current.onPageFocus();
      } else if (e.kind === "key") {
        live.current.onPageFocus();
        if (e.code === "KeyL") {
          addressRef.current?.focus();
        } else if (e.code === "KeyR") {
          void invoke("browser_history", { id: instance.current, action: "reload" });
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
        // It just came up: load it (the webview may have shown an error page).
        if (live.current.reach !== "up" && isNative()) void invoke("browser_navigate", { id: instance.current, url: target }).catch(() => {});
        setReach("up");
      } catch {
        if (cancelled) return;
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
    if (isLocal(next)) setReach("checking");
    if (isNative() && hasPage) void invoke("browser_navigate", { id: instance.current, url: next }).catch(() => {});
    else {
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
    <div className="flex h-full flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
        <NavButton title="Back" disabled={!isNative() || !hasPage} onClick={() => history("back")}>
          <ArrowLeft className="size-3.5" />
        </NavButton>
        <NavButton title="Forward" disabled={!isNative() || !hasPage} onClick={() => history("forward")}>
          <ArrowRight className="size-3.5" />
        </NavButton>
        <NavButton title="Reload (⌘R)" disabled={!hasPage} onClick={() => history("reload")}>
          <RotateCw className={cn("size-3.5", loading && "animate-spin")} />
        </NavButton>
        <form
          className="min-w-0 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            go(address);
            addressRef.current?.blur();
          }}
        >
          <input
            ref={addressRef}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => e.key === "Escape" && (setAddress(pageUrl), e.currentTarget.blur())}
            spellCheck={false}
            placeholder="Search Google or enter an address  ⌘L"
            className="h-7 w-full rounded-md border border-input bg-transparent px-2.5 font-mono text-xs outline-none transition-colors focus:border-sky-500/70 dark:bg-input/30"
          />
        </form>
        <NavButton title="Open in your browser" disabled={!hasPage} onClick={() => void openUrl(pageUrl).catch(() => window.open(pageUrl, "_blank"))}>
          <ExternalLink className="size-3.5" />
        </NavButton>
      </div>

      {/* The page area. In the app the native page sits exactly over this box. */}
      <div ref={slotRef} data-browser-page="" className="relative min-h-0 flex-1 bg-background">
        {!hasPage ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
            <Globe className="size-8 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">Type an address, or anything else to search Google.</p>
            <button
              onClick={() => go(String(port))}
              className="rounded-md border px-3 py-1 text-xs transition-colors hover:bg-muted"
              title="This task's dev server ($PORT)"
            >
              Open this task's dev server · localhost:{port}
            </button>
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
