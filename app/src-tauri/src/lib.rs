// Rust side of the app. Phase 2 adds the connection to the agent daemon;
// Phase 3 adds the PTY (portable-pty) that attaches xterm.js to tmux.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
