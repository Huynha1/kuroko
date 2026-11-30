// While a panel divider is dragged, an invisible layer covers the whole window, so
// the drag keeps every mouse move until the button is let go. Without it, passing
// over a browser tab (a native view drawn above the app, which takes the mouse) or
// starting a text selection in the chat ends the drag early in the app's WebKit:
// the divider stops and the cursor goes on without it. The layer is marked
// data-covers-app, so browser tabs step aside while it's up (BrowserView).
//
// WebKit can also report a mouse move mid-drag as having no button held, and the
// divider library (react-resizable-panels) ends the drag on such a move. Until the
// button is really let go (pointerup), those moves are passed on as held.

const DIVIDER = '[data-slot="resizable-handle"], [role="separator"]';

export function installDragGuard() {
  let layer: HTMLDivElement | null = null;
  const end = () => {
    layer?.remove();
    layer = null;
    document.body.style.removeProperty("user-select");
    document.body.style.removeProperty("-webkit-user-select");
  };
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0) return;
      const divider = (e.target as Element | null)?.closest?.(DIVIDER);
      if (!divider) return;
      const vertical = divider.getAttribute("aria-orientation") === "horizontal";
      layer = document.createElement("div");
      layer.dataset.coversApp = "";
      layer.style.cssText = `position:fixed;inset:0;z-index:2147483647;cursor:${vertical ? "row-resize" : "col-resize"};`;
      document.body.appendChild(layer);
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
