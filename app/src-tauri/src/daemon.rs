//! Bridge between the UI and the agent daemon.
//!
//! The daemon listens on a Unix socket (`~/.agent-orchestrator/daemon.sock`) and
//! speaks newline-delimited JSON. This module keeps one connection open,
//! matches responses to requests by id, and re-emits pushed events to the
//! frontend as `daemon-event`. If the daemon isn't running, it is started as a
//! detached process so it outlives the app window.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::unix::OwnedWriteHalf;
use tokio::net::UnixStream;
use tokio::sync::{oneshot, Mutex};

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

/// The live connection, tagged with a generation number so a reader task for an
/// old connection can't clear a newer one.
type Writer = Arc<Mutex<Option<(u64, OwnedWriteHalf)>>>;

pub struct Daemon {
    app: AppHandle,
    writer: Writer,
    pending: Pending,
    next_id: AtomicU64,
    next_generation: AtomicU64,
}

impl Daemon {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            writer: Arc::new(Mutex::new(None)),
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            next_generation: AtomicU64::new(1),
        }
    }

    pub async fn request(&self, method: &str, params: Option<Value>) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let line = json!({ "id": id, "method": method, "params": params }).to_string() + "\n";
        if let Err(e) = self.write_line(&line).await {
            self.pending.lock().await.remove(&id);
            return Err(e);
        }

        // Creating a worktree on a large repo can take a while.
        match tokio::time::timeout(Duration::from_secs(120), rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err("daemon disconnected".into()),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("daemon did not answer `{method}` in time"))
            }
        }
    }

    async fn write_line(&self, line: &str) -> Result<(), String> {
        let mut writer = self.writer.lock().await;
        if writer.is_none() {
            *writer = Some(self.connect().await?);
        }
        if writer.as_mut().unwrap().1.write_all(line.as_bytes()).await.is_err() {
            // Stale connection (daemon restarted): reconnect once and retry.
            *writer = Some(self.connect().await?);
            writer
                .as_mut()
                .unwrap()
                .1
                .write_all(line.as_bytes())
                .await
                .map_err(|e| format!("write to daemon failed: {e}"))?;
        }
        Ok(())
    }

    /// Connect to the daemon, starting it if needed, and spawn the reader task.
    async fn connect(&self) -> Result<(u64, OwnedWriteHalf), String> {
        let socket = state_dir().join("daemon.sock");
        let stream = match UnixStream::connect(&socket).await {
            Ok(s) => s,
            Err(_) => {
                spawn_daemon()?;
                let mut last_err = String::new();
                let mut connected = None;
                for _ in 0..50 {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    match UnixStream::connect(&socket).await {
                        Ok(s) => {
                            connected = Some(s);
                            break;
                        }
                        Err(e) => last_err = e.to_string(),
                    }
                }
                connected.ok_or_else(|| {
                    format!(
                        "couldn't start the daemon ({last_err}); see {}",
                        state_dir().join("daemon.log").display()
                    )
                })?
            }
        };

        let (read_half, write_half) = stream.into_split();
        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        let pending = self.pending.clone();
        let writer = self.writer.clone();
        let app = self.app.clone();

        tauri::async_runtime::spawn(async move {
            let mut lines = BufReader::new(read_half).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                if msg.get("event").is_some() {
                    let _ = app.emit("daemon-event", msg);
                } else if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                    if let Some(tx) = pending.lock().await.remove(&id) {
                        let result = if msg.get("ok") == Some(&Value::Bool(true)) {
                            Ok(msg.get("result").cloned().unwrap_or(Value::Null))
                        } else {
                            Err(msg
                                .get("error")
                                .and_then(Value::as_str)
                                .unwrap_or("unknown daemon error")
                                .to_string())
                        };
                        let _ = tx.send(result);
                    }
                }
            }
            // Connection closed: drop it so the next request reconnects (writes to
            // a dead socket can appear to succeed), fail whatever was in flight,
            // and tell the UI.
            {
                let mut w = writer.lock().await;
                if matches!(*w, Some((g, _)) if g == generation) {
                    *w = None;
                }
            }
            for (_, tx) in pending.lock().await.drain() {
                let _ = tx.send(Err("daemon disconnected".into()));
            }
            let _ = app.emit("daemon-event", json!({ "event": "disconnected" }));
        });

        Ok((generation, write_half))
    }
}

fn state_dir() -> PathBuf {
    std::env::var_os("AGENT_ORCHESTRATOR_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".agent-orchestrator"))
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

/// Dev builds run the daemon straight from the repo. Packaging comes later.
fn daemon_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../daemon")
}

/// Apps launched from Finder don't get the shell's PATH, so look in the usual places too.
fn find_node() -> PathBuf {
    let candidates = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default()
        .into_iter()
        .chain(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    for dir in candidates {
        let node = dir.join("node");
        if node.is_file() {
            return node;
        }
    }
    PathBuf::from("node")
}

fn spawn_daemon() -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let dir = state_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("daemon.log"))
        .map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    Command::new(find_node())
        .args(["--disable-warning=ExperimentalWarning", "src/main.ts"])
        .current_dir(daemon_dir())
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(log_err)
        // Own process group, so quitting the app (or Ctrl-C in `tauri dev`) doesn't kill it.
        .process_group(0)
        .spawn()
        .map_err(|e| format!("couldn't start daemon: {e}"))?;
    Ok(())
}
