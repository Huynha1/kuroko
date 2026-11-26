// Rust side of the app: the bridge to the agent daemon (daemon.rs).
// Phase 3 adds the PTY (portable-pty) that attaches xterm.js to tmux.

mod daemon;

use daemon::Daemon;
use serde_json::Value;
use std::sync::Arc;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(Arc::new(Daemon::new(app.handle().clone())));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![daemon_request])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
