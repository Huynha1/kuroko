import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";

// In a normal browser during `npm run dev` (not inside Tauri), run the UI on
// sample data so it can be reviewed visually. See src/dev/browserPreview.ts.
const preview =
  import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)
    ? import("./dev/browserPreview").then((m) => m.installBrowserPreview())
    : Promise.resolve();

void preview.then(() =>
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>,
  ),
);
