// Rust side of the app:
// - daemon.rs: bridge to the agent daemon (tasks, repos, projects)
// - pty.rs:    pseudo-terminals for terminal tabs (tmux attach)
// - browser.rs: native webviews for browser tabs
// - windows.rs: tasks in their own windows

mod browser;
mod daemon;
mod pty;
mod windows;

use daemon::Daemon;
use pty::{PtyEvent, Ptys};
use serde_json::Value;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::Emitter;
use tauri::{Manager, State};

/// Forward one request to the daemon and return its result.
#[tauri::command]
async fn daemon_request(
    daemon: State<'_, Arc<Daemon>>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    let started = std::time::Instant::now();
    let result = daemon.request(&method, params).await;
    // A slow answer goes in daemon.log, with its size: how long the daemon (and the connection
    // to it) took, apart from handing the answer to the window. Numbers only.
    let ms = started.elapsed().as_millis();
    if ms > 1000 && method != "app.log" {
        let bytes = result.as_ref().map(|v| v.to_string().len()).unwrap_or(0);
        let daemon = daemon.inner().clone();
        tauri::async_runtime::spawn(async move {
            let line = format!("bridge: {method} answered in {ms} ms, {bytes} bytes");
            let _ = daemon.request("app.log", Some(serde_json::json!({ "line": line }))).await;
        });
    }
    result
}

#[tauri::command]
fn pty_open(
    window: tauri::Window,
    ptys: State<'_, Ptys>,
    argv: Vec<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    ptys.open(window.label().to_string(), argv, cols, rows, on_event)
}

#[tauri::command]
fn pty_write(ptys: State<'_, Ptys>, id: u32, data: String) -> Result<(), String> {
    ptys.write(id, &data)
}

#[tauri::command]
fn pty_resize(ptys: State<'_, Ptys>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    ptys.resize(id, cols, rows)
}

#[tauri::command]
fn pty_close(ptys: State<'_, Ptys>, id: u32) {
    ptys.close(id)
}

/// The macOS menu bar. Same as the default except there's no "Close Window":
/// its ⌘W would close the whole app, and the UI uses ⌘W to close a tab.
/// The Edit menu stays, since copy and paste in the webview rely on it.
fn app_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let sep = || PredefinedMenuItem::separator(app);
    let app_menu = Submenu::with_items(
        app,
        "Kuroko",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &sep()?,
            // ⌘, from the menu reaches the app wherever focus is (terminal, web page).
            &MenuItem::with_id(app, "settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    let help = Submenu::with_items(
        app,
        "Help",
        true,
        &[&MenuItem::with_id(app, "shortcuts", "Keyboard Shortcuts", true, Some("CmdOrCtrl+/"))?],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &view, &window, &help])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(Ptys::default())
        .manage(browser::Browsers::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                windows::closed(window);
            }
        })
        .on_menu_event(|app, event| {
            // Payload: which settings section to open.
            match event.id().as_ref() {
                "settings" => {
                    let _ = app.emit("open-settings", "");
                }
                "shortcuts" => {
                    let _ = app.emit("open-settings", "shortcuts");
                }
                _ => {}
            }
        })
        .setup(|app| {
            app.manage(Arc::new(Daemon::new(app.handle().clone())));
            app.set_menu(app_menu(app.handle())?)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon_request,
            browser::browser_open,
            browser::browser_set_bounds,
            browser::browser_set_visible,
            browser::browser_snapshot,
            browser::browser_icon,
            browser::browser_navigate,
            browser::browser_history,
            browser::browser_focus,
            browser::browser_unfocus,
            browser::mouse_button_down,
            browser::browser_set_zoom,
            browser::browser_find,
            browser::browser_media,
            browser::browser_close,
            browser::browser_close_all,
            browser::browser_clear_cookies,
            browser::browser_keep_only,
            windows::chat_window_open,
            windows::chat_window_close,
            pty_open,
            pty_write,
            pty_resize,
            pty_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
