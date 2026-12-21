/**
 * Brings Kuroko's window to the front (and the app with it): after a sign-in finished in your
 * browser, so you're back where you started without switching apps yourself.
 */
export function bringToFront() {
  void import("@tauri-apps/api/window")
    .then(async ({ getCurrentWindow }) => {
      const w = getCurrentWindow();
      await w.unminimize().catch(() => {});
      await w.setFocus();
    })
    .catch(() => {});
}
