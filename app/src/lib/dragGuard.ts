// While a panel divider is dragged, an invisible layer covers the whole window, so
// the drag keeps every mouse move until the button is let go. Without it, passing
// over a browser tab (a native view drawn above the app, which takes the mouse) or
// starting a text selection in the chat ends the drag early in the app's WebKit:
// the divider stops and the cursor goes on without it. Browser pages stay showing
// meanwhile and follow the new size (the class "resizing-panes", see BrowserView).
//
// WebKit can also report a mouse move mid-drag as having no button held, and the
// divider library (react-resizable-panels) ends the drag on such a move. macOS is asked
// whether the button is really down: if so those moves are passed on as held, if not
// (the release was missed) the drag ends.

import { invoke } from "@tauri-apps/api/core";
import { perfLog } from "@/lib/perfLog";

const DIVIDER = '[data-slot="resizable-handle"], [role="separator"]';
const RESIZING = ["no-select", "resizing-panes"];

let layer: HTMLDivElement | null = null;
let dragged: Element | null = null;

/** A divider is being dragged: this file decides when that's over. */
export function draggingDivider(): boolean {
  return layer !== null;
}

/** Which one, and where it is now. */
export function draggedDivider(): Element | null {
  return layer ? dragged : null;
}

/** The divider a press at this point takes: under the pointer, or (the library goes by distance) lit up beside it. */
function dividerAt(e: PointerEvent): Element | null {
  const on = (e.target as Element | null)?.closest?.(DIVIDER);
  if (on) return on;
  for (const el of document.querySelectorAll('[data-separator="hover"]')) {
    const r = el.getBoundingClientRect();
    if (e.clientX >= r.left - 12 && e.clientX <= r.right + 12 && e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12) return el;
  }
  return null;
}

/** On an element's scrollbar (one that takes up room). */
function onScrollbar(e: PointerEvent): boolean {
  const el = e.target as HTMLElement | null;
  if (!el?.getBoundingClientRect || !el.clientWidth) return false;
  const r = el.getBoundingClientRect();
  const x = e.clientX - r.left - el.clientLeft;
  const y = e.clientY - r.top - el.clientTop;
  return (el.scrollHeight > el.clientHeight && el.offsetWidth - el.clientWidth > 4 && x >= el.clientWidth) || (el.scrollWidth > el.clientWidth && el.offsetHeight - el.clientHeight > 4 && y >= el.clientHeight);
}

export function installDragGuard() {
  let asking = false;
  const end = () => {
    if (!layer) return;
    layer.remove();
    layer = null;
    document.documentElement.classList.remove(...RESIZING);
    document.body.style.removeProperty("user-select");
    document.body.style.removeProperty("-webkit-user-select");
  };
  /** The button was let go without the app hearing: the library, and any other drag, are told. */
  const missedRelease = (e: PointerEvent) => {
    perfLog("[divider] a drag's release was missed: ended it");
    layer?.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary }));
    end();
  };
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      end(); // one left over
      const divider = dividerAt(e);
      if (!divider) return;
      // A scrollbar beside a divider scrolls: not both at once.
      if (!divider.contains(e.target as Node) && onScrollbar(e)) return e.stopImmediatePropagation();
      const vertical = divider.getAttribute("aria-orientation") === "horizontal";
      dragged = divider;
      layer = document.createElement("div");
      layer.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${vertical ? "row-resize" : "col-resize"};`;
      document.body.appendChild(layer);
      document.documentElement.classList.add(...RESIZING);
      document.body.style.setProperty("user-select", "none");
      document.body.style.setProperty("-webkit-user-select", "none");
    },
    true,
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!layer || e.buttons !== 0 || !e.isTrusted) return;
      e.stopImmediatePropagation();
      if (!asking) {
        asking = true;
        const drag = layer;
        // No answer (the browser preview, where such a move is always a real release): over.
        void invoke<boolean>("mouse_button_down")
          .catch(() => false)
          .then((down) => {
            if (!down && layer === drag) missedRelease(e);
          })
          .finally(() => (asking = false));
      }
      layer.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX: e.clientX,
          clientY: e.clientY,
          screenX: e.screenX,
          screenY: e.screenY,
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          isPrimary: e.isPrimary,
          buttons: 1,
        }),
      );
    },
    true,
  );
  window.addEventListener("pointerup", end, true);
  window.addEventListener("pointercancel", end, true);
  window.addEventListener("blur", end);
}
