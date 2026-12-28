// Which window this is: the main one, or a task in its own (right-click → Open in new window).
// Known before anything is drawn, from the window's label (src-tauri/src/windows.rs). In the
// browser preview, from the address (?window=<task id>).

function read(): string | null {
  if (typeof window === "undefined") return null;
  const native = (window as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__;
  const label = native?.metadata?.currentWindow?.label;
  if (label) return label.startsWith("chat-") ? label.slice("chat-".length) : null;
  return import.meta.env?.DEV ? new URLSearchParams(window.location.search).get("window") : null;
}

/** The task this window is for; null in the main window. */
export const windowTask: string | null = read();
