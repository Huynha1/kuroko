//! Pseudo-terminals for the terminal tabs.
//!
//! Each terminal tab runs `tmux attach` for one of the task's tmux sessions
//! inside a PTY. Output is streamed to the tab over a Tauri channel; keystrokes
//! and resizes come back through commands. Closing a tab only ends the `tmux
//! attach` client, so the shell inside tmux keeps running.

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;
use tauri::ipc::Channel;

struct Session {
    /// The window its tab is in (its label).
    window: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys {
    sessions: Mutex<HashMap<u32, Session>>,
    next_id: AtomicU32,
}

#[derive(Clone, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PtyEvent {
    Data { data: String },
    Exit,
}

impl Ptys {
    pub fn open(&self, window: String, argv: Vec<String>, cols: u16, rows: u16, on_event: Channel<PtyEvent>) -> Result<u32, String> {
        let (program, args) = argv.split_first().ok_or("empty command")?;
        let pair = native_pty_system()
            .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())?;

        let mut cmd = CommandBuilder::new(program);
        cmd.args(args);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        // tmux falls back to ASCII without a UTF-8 locale; apps started from Finder often have none.
        if std::env::var("LANG").map(|l| !l.contains("UTF-8")).unwrap_or(true) {
            cmd.env("LANG", "en_US.UTF-8");
        }

        let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.sessions
            .lock()
            .unwrap()
            .insert(id, Session { window, master: pair.master, writer, child });

        // Blocking reads on their own thread; forward output as UTF-8 text,
        // carrying over any multi-byte character split across reads.
        std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut pending: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        let valid = match std::str::from_utf8(&pending) {
                            Ok(_) => pending.len(),
                            Err(e) if e.error_len().is_none() => e.valid_up_to(), // incomplete tail
                            Err(_) => pending.len(),                             // invalid bytes: send lossily
                        };
                        if valid > 0 {
                            let data = String::from_utf8_lossy(&pending[..valid]).into_owned();
                            pending.drain(..valid);
                            if on_event.send(PtyEvent::Data { data }).is_err() {
                                break;
                            }
                        }
                    }
                }
            }
            let _ = on_event.send(PtyEvent::Exit);
        });

        Ok(id)
    }

    pub fn write(&self, id: u32, data: &str) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        let s = sessions.get_mut(&id).ok_or("terminal closed")?;
        s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        s.writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let sessions = self.sessions.lock().unwrap();
        let s = sessions.get(&id).ok_or("terminal closed")?;
        s.master
            .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
            .map_err(|e| e.to_string())
    }

    /// Ends the `tmux attach` client. The tmux session itself keeps running.
    pub fn close(&self, id: u32) {
        if let Some(mut s) = self.sessions.lock().unwrap().remove(&id) {
            let _ = s.child.kill();
            let _ = s.child.wait();
        }
    }

    /// A window closed: its tabs' clients end, or they'd hold their terminals at its size.
    pub fn close_window(&self, window: &str) {
        let mut sessions = self.sessions.lock().unwrap();
        let ids: Vec<u32> = sessions.iter().filter(|(_, s)| s.window == window).map(|(id, _)| *id).collect();
        let gone: Vec<Session> = ids.iter().filter_map(|id| sessions.remove(id)).collect();
        drop(sessions);
        std::thread::spawn(move || {
            for mut s in gone {
                let _ = s.child.kill();
                let _ = s.child.wait();
            }
        });
    }
}
