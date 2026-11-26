// Rust side of the app:
// - daemon.rs: bridge to the agent daemon (tasks, repos, projects)
// - pty.rs:    pseudo-terminals for terminal tabs (tmux attach)

mod daemon;
mod pty;

use daemon::Daemon;
use pty::{PtyEvent, Ptys};
use serde_json::Value;
use std::sync::Arc;
use tauri::ipc::Channel;
use tauri::menu::{Menu, PredefinedMenuItem, Submenu};
use tauri::{Manager, State};

/// Forward one request to the daemon and return its result.
#[tauri::command]
async fn daemon_request(
    daemon: State<'_, Arc<Daemon>>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    daemon.request(&method, params).await
}

#[tauri::command]
fn pty_open(
    ptys: State<'_, Ptys>,
    argv: Vec<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<PtyEvent>,
) -> Result<u32, String> {
    ptys.open(argv, cols, rows, on_event)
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
        "Agent Orchestrator",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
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
    Menu::with_items(app, &[&app_menu, &edit, &view, &window])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Ptys::default())
        .setup(|app| {
            app.manage(Arc::new(Daemon::new(app.handle().clone())));
            app.set_menu(app_menu(app.handle())?)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            daemon_request,
            pty_open,
            pty_write,
            pty_resize,
            pty_close
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
