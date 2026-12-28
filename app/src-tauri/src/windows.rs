//! Tasks in their own windows (right-click a task → Open in new window).
//!
//! The window's label is `chat-<task id>`, which is also how its page knows what to show
//! (src/lib/windowKind.ts). The main window keeps the list of them; everything they share goes
//! between the pages as events (src/lib/windowBus.ts). Here: making a window, and tidying up
//! after one closes.

use crate::{browser::Browsers, pty::Ptys};
use serde::Deserialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, WebviewUrl, WebviewWindowBuilder, Window};

pub const MAIN: &str = "main";
const PREFIX: &str = "chat-";
const WIDTH: f64 = 1100.0;
const HEIGHT: f64 = 800.0;

/// Where a window was last time (logical pixels).
#[derive(Clone, Copy, Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

fn label_for(task: &str) -> Result<String, String> {
    if task.is_empty() || !task.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("not a task".into());
    }
    Ok(format!("{PREFIX}{task}"))
}

/// Whether a window there could be got hold of: its top edge's middle is on a screen that's
/// still connected.
fn reachable(b: &Bounds, monitors: &[Monitor]) -> bool {
    let (x, y) = (b.x + b.width / 2.0, b.y + 12.0);
    monitors.iter().any(|m| {
        let at: LogicalPosition<f64> = m.position().to_logical(m.scale_factor());
        let size: LogicalSize<f64> = m.size().to_logical(m.scale_factor());
        x >= at.x && x < at.x + size.width && y >= at.y && y < at.y + size.height
    })
}

/// Opens a task's window, or brings the one it has to the front (`focus`).
#[tauri::command]
pub async fn chat_window_open(app: AppHandle, task: String, title: String, bounds: Option<Bounds>, focus: bool) -> Result<(), String> {
    let label = label_for(&task)?;
    if let Some(w) = app.get_window(&label) {
        if focus {
            let _ = w.unminimize();
            w.set_focus().map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let monitors = app.available_monitors().unwrap_or_default();
    let bounds = bounds.filter(|b| b.width >= 1.0 && b.height >= 1.0 && reachable(b, &monitors));
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::default())
        .title(title)
        .min_inner_size(560.0, 420.0)
        .focused(focus);
    builder = match bounds {
        Some(b) => builder.inner_size(b.width, b.height).position(b.x, b.y),
        None => {
            // A little down and across from the main window, each further than the last.
            let step = 60.0 + 28.0 * app.windows().keys().filter(|l| l.starts_with(PREFIX)).count() as f64;
            let main = app.get_window(MAIN).and_then(|w| {
                let at: LogicalPosition<f64> = w.outer_position().ok()?.to_logical(w.scale_factor().ok()?);
                Some(Bounds { x: at.x + step, y: at.y + step, width: WIDTH, height: HEIGHT })
            });
            let builder = builder.inner_size(WIDTH, HEIGHT);
            match main.filter(|b| reachable(b, &monitors)) {
                Some(b) => builder.position(b.x, b.y),
                None => builder.center(),
            }
        }
    };
    // Its own window, never a tab of the main one (macOS makes tabs of an app's windows in full screen).
    #[cfg(target_os = "macos")]
    {
        builder = builder.tabbing_identifier(&label);
    }
    builder.build().map(|_| ()).map_err(|e| e.to_string())
}

/// Asks a task's window to close: its page hands over what it holds first (ChatWindow.tsx).
/// False: it has no window.
#[tauri::command]
pub async fn chat_window_close(app: AppHandle, task: String) -> Result<bool, String> {
    match app.get_window(&label_for(&task)?) {
        Some(w) => w.close().map(|_| true).map_err(|e| e.to_string()),
        None => Ok(false),
    }
}

/// A window has gone. The main one takes the app with it, as when it was the only one (the
/// others come back next time). A task's: its web pages and terminal connections go too (the
/// shells carry on), and the main window is told the task is back with it.
pub fn closed(window: &Window) {
    let app = window.app_handle();
    let label = window.label();
    if label == MAIN {
        app.exit(0);
        return;
    }
    let Some(task) = label.strip_prefix(PREFIX) else { return };
    app.state::<Browsers>().window_closed(label);
    app.state::<Ptys>().close_window(label);
    let _ = app.emit("chat-window-closed", task);
}
