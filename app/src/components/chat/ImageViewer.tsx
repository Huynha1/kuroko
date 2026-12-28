// A picture full size over the app, for every picture in a chat. Zoom with a pinch, ⌘ and scroll,
// + and −, the buttons, or a click on it; move it by scrolling or dragging. Esc, ✕ or a click
// beside it closes. While it's open the app's shortcuts don't reach what's behind it.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Maximize, Minus, Plus, X } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { clampView, clickScale, fitScale, maxScale, zoomTo, type Size, type View } from "@/lib/imageZoom";
import { cn } from "@/lib/utils";

const STEP = 1.4;
/** Kept clear around a fitting picture. */
const MARGIN = 48;
/** WebKit's own pinch event. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

export function ImageViewer({ url, label, path, onClose }: { url: string; label: string; path?: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<Size | null>(null);
  const [failed, setFailed] = useState(false);
  const [area, setArea] = useState<Size>({ w: window.innerWidth, h: window.innerHeight });
  /** null: fitting the window (also as that changes size). */
  const [view, setView] = useState<View | null>(null);
  const [dragging, setDragging] = useState(false);
  /** The button went down on the picture and moved: letting go isn't a click. */
  const moved = useRef(false);

  // Fitting leaves a margin; zoomed in, the whole window is used.
  const inner: Size = { w: Math.max(80, area.w - MARGIN * 2), h: Math.max(80, area.h - MARGIN * 2) };
  const fit = image ? fitScale(image, inner) : 1;
  const shown: View = image && view ? clampView(view, image, inner) : { scale: fit, x: 0, y: 0 };
  const zoomed = shown.scale > fit * 1.001;
  const latest = useRef({ image, inner, fit, shown, zoomed, onClose });
  useLayoutEffect(() => {
    latest.current = { image, inner, fit, shown, zoomed, onClose };
  });

  const zoom = useCallback((scale: (v: View) => number, at = { x: 0, y: 0 }) => {
    setView((was) => {
      const { image, inner, fit } = latest.current;
      if (!image) return was;
      const from = was ? clampView(was, image, inner) : { scale: fit, x: 0, y: 0 };
      const next = zoomTo(from, scale(from), at, image, inner);
      return next.scale <= fit * 1.001 ? null : next;
    });
  }, []);
  const pan = useCallback((dx: number, dy: number) => {
    setView((was) => {
      const { image, inner } = latest.current;
      return was && image ? clampView({ ...was, x: was.x + dx, y: was.y + dy }, image, inner) : was;
    });
  }, []);

  useEffect(() => {
    const el = box.current!;
    const before = document.activeElement as HTMLElement | null;
    el.focus({ preventScroll: true });
    const resize = () => setArea({ w: window.innerWidth, h: window.innerHeight });
    const from = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - window.innerWidth / 2, y: e.clientY - window.innerHeight / 2 });

    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      // A mouse wheel reports lines, not pixels.
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        const by = Math.max(-60, Math.min(60, e.deltaY * unit));
        zoom((v) => v.scale * Math.exp(-by * 0.01), from(e));
      } else pan(-e.deltaX * unit, -e.deltaY * unit);
    };
    let start = 1;
    const pinchStart = (e: Event) => {
      e.preventDefault();
      start = latest.current.shown.scale;
    };
    const pinch = (e: Event) => {
      e.preventDefault();
      const g = e as GestureEvent;
      zoom(() => start * g.scale, from(g));
    };
    const key = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && e.code === "KeyR") return; // reload the interface, as ever
      // Nothing behind it acts on keys: ⌘W closed the hidden tab, ⌘⌫ asked to delete the task.
      e.stopImmediatePropagation();
      const done = () => e.preventDefault();
      if (e.key === "Escape" || (e.metaKey && e.code === "KeyW")) return done(), latest.current.onClose();
      if (e.altKey || e.ctrlKey) return;
      if (e.key === "+" || e.key === "=" || e.code === "Equal") return done(), zoom((v) => v.scale * STEP);
      if (e.key === "-" || e.code === "Minus") return done(), zoom((v) => v.scale / STEP);
      if (e.code === "Digit0") return done(), setView(null);
      const move = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
      if (move) return done(), pan(move[0], move[1]);
      if (e.metaKey) done(); // ⌘P, ⌘F…: nothing here for them
    };
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", key, true);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", pinchStart);
    el.addEventListener("gesturechange", pinch);
    el.addEventListener("gestureend", pinchStart);
    return () => {
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", key, true);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", pinchStart);
      el.removeEventListener("gesturechange", pinch);
      el.removeEventListener("gestureend", pinchStart);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [zoom, pan]);

  const button = "flex size-7 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white disabled:pointer-events-none disabled:opacity-35";
  return createPortal(
    // Its events stay its own: React passes them on to the chat it was opened from.
    <div
      ref={box}
      role="dialog"
      aria-modal
      aria-label={label}
      tabIndex={-1}
      data-covers-app
      onPointerDown={(e) => {
        e.stopPropagation();
        moved.current = false;
      }}
      onContextMenu={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !moved.current) onClose();
      }}
      className="fixed inset-0 z-50 overflow-hidden bg-black/85 outline-none select-none duration-150 animate-in fade-in-0"
    >
      {failed ? (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-white/70">This picture couldn't be shown.</p>
      ) : (
        <img
          src={url}
          alt={label}
          draggable={false}
          referrerPolicy="no-referrer"
          // A drawing (SVG) without a size of its own has none to give.
          onLoad={(e) => setImage({ w: e.currentTarget.naturalWidth || 800, h: e.currentTarget.naturalHeight || 600 })}
          onError={() => setFailed(true)}
          onPointerDown={(e) => {
            e.stopPropagation();
            moved.current = false;
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            let last = { x: e.clientX, y: e.clientY };
            const first = last;
            const el = e.currentTarget;
            const move = (ev: PointerEvent) => {
              if (Math.hypot(ev.clientX - first.x, ev.clientY - first.y) > 4) moved.current = true;
              if (moved.current) {
                pan(ev.clientX - last.x, ev.clientY - last.y);
                last = { x: ev.clientX, y: ev.clientY };
              }
            };
            const up = () => {
              setDragging(false);
              el.removeEventListener("pointermove", move);
              el.removeEventListener("pointerup", up);
              el.removeEventListener("pointercancel", up);
            };
            el.addEventListener("pointermove", move);
            el.addEventListener("pointerup", up);
            el.addEventListener("pointercancel", up);
          }}
          onClick={(e) => {
            e.stopPropagation();
            // The second click of a double-click would undo the first.
            if (moved.current || e.detail > 1) return;
            if (zoomed) setView(null);
            else zoom(() => clickScale(fit), { x: e.clientX - area.w / 2, y: e.clientY - area.h / 2 });
          }}
          style={
            image
              ? { width: image.w * shown.scale, height: image.h * shown.scale, transform: `translate(calc(-50% + ${shown.x}px), calc(-50% + ${shown.y}px))` }
              : { visibility: "hidden" }
          }
          className={cn("absolute top-1/2 left-1/2 max-w-none rounded-md shadow-2xl", dragging && zoomed ? "cursor-grabbing" : zoomed ? "cursor-grab" : "cursor-zoom-in")}
        />
      )}
      <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)" className={cn(button, "absolute top-3 right-3 size-8 bg-black/50")}>
        <X className="size-5" />
      </button>
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-1/2 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 py-1 pr-1.5 pl-3 text-xs text-white/80"
      >
        <span className="mr-1 max-w-72 truncate">{label}</span>
        {path && (
          <button type="button" onClick={() => void revealItemInDir(path).catch(() => {})} className="mr-1 shrink-0 underline underline-offset-2 hover:text-white">
            Show in Finder
          </button>
        )}
        <button type="button" className={button} disabled={!image || !zoomed} onClick={() => zoom((v) => v.scale / STEP)} aria-label="Zoom out" title="Zoom out (−)">
          <Minus className="size-3.5" />
        </button>
        <span className="w-10 shrink-0 text-center tabular-nums" title="Of the picture's own size">
          {image ? `${Math.round(shown.scale * 100)}%` : ""}
        </span>
        <button type="button" className={button} disabled={!image || shown.scale >= maxScale(fit) * 0.999} onClick={() => zoom((v) => v.scale * STEP)} aria-label="Zoom in" title="Zoom in (+, pinch, or ⌘ and scroll)">
          <Plus className="size-3.5" />
        </button>
        <button type="button" className={button} disabled={!zoomed} onClick={() => setView(null)} aria-label="Fit the window" title="Fit the window (0)">
          <Maximize className="size-3.5" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
