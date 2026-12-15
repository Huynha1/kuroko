import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";
import { installDragGuard } from "./lib/dragGuard";
import { watchStalls } from "./lib/perfLog";

// Panel dividers keep hold of the mouse until it's let go (see lib/dragGuard.ts).
installDragGuard();
// The window stalling (over 2 s without drawing) goes in daemon.log, to find what's slow.
if ("__TAURI_INTERNALS__" in window) watchStalls();

// In a normal browser during `npm run dev` (not inside Tauri), run the UI on
// sample data so it can be reviewed visually. See src/dev/browserPreview.ts.
const preview =
  import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)
    ? import("./dev/browserPreview").then((m) => m.installBrowserPreview())
    : Promise.resolve();

const render = () =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  );

// Browser tabs are native views that outlive a page reload: close any left
// over before rendering (so a new tab's view is never caught by the cleanup).
void preview
  .then(() => import("./components/BrowserView"))
  .then((m) => m.closeOrphanBrowsers())
  .finally(render);
