//! Bridge between the UI and the agent daemon.
//!
//! The daemon listens on a Unix socket (`~/.agent-orchestrator/daemon.sock`) and
//! speaks newline-delimited JSON. This module keeps one connection open,
//! matches responses to requests by id, and re-emits pushed events to the
//! frontend as `daemon-event`. If the daemon isn't running, it is started as a
//! detached process so it outlives the app window.
//!
//! A daemon left running from before an update speaks an older protocol (its
//! `hello` says which version). On connecting, an outdated daemon is stopped
//! and a new one started, so the app never talks to old code.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};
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

    /// Connect to the daemon, starting it if needed (or replacing an outdated
    /// one), and spawn the reader task.
    async fn connect(&self) -> Result<(u64, OwnedWriteHalf), String> {
        let (mut lines, write_half) = {
            let (reader, writer, hello) = open().await?;
            match hello_version(&hello) {
                Some((version, pid)) if version != expected_version() || outdated_build(&hello) => {
                    eprintln!("daemon speaks protocol {version} (build {:?}), expected {} ({BUILD}): restarting it", hello.get("build"), expected_version());
                    drop((reader, writer));
                    stop_daemon(pid).await;
                    let (reader, writer, hello) = open().await?;
                    let _ = self.app.emit("daemon-event", hello);
                    (reader, writer)
                }
                _ => {
                    let _ = self.app.emit("daemon-event", hello);
                    (reader, writer)
                }
            }
        };

        let generation = self.next_generation.fetch_add(1, Ordering::Relaxed);
        let pending = self.pending.clone();
        let writer = self.writer.clone();
        let app = self.app.clone();

        tauri::async_runtime::spawn(async move {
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

type Lines = tokio::io::Lines<BufReader<OwnedReadHalf>>;

/// Connects (starting the daemon if it isn't running) and reads its `hello`.
async fn open() -> Result<(Lines, OwnedWriteHalf, Value), String> {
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
    let mut lines = BufReader::new(read_half).lines();
    // The daemon greets every connection first.
    let hello = match tokio::time::timeout(Duration::from_secs(5), lines.next_line()).await {
        Ok(Ok(Some(line))) => serde_json::from_str::<Value>(&line).unwrap_or(Value::Null),
        _ => return Err("the daemon didn't say hello".into()),
    };
    Ok((lines, write_half, hello))
}

/// The protocol version this app was built with, from the daemon's own source.
fn expected_version() -> u64 {
    const PROTOCOL: &str = include_str!("../../../daemon/src/protocol.ts");
    PROTOCOL
        .lines()
        .find_map(|l| l.trim().strip_prefix("export const PROTOCOL_VERSION = "))
        .and_then(|v| v.trim_end_matches(';').trim().parse().ok())
        .expect("PROTOCOL_VERSION in daemon/src/protocol.ts")
}

/// (protocol version, pid) from a `hello` event.
fn hello_version(hello: &Value) -> Option<(u64, u32)> {
    if hello.get("event")?.as_str()? != "hello" {
        return None;
    }
    let version = hello.get("protocolVersion")?.as_u64()?;
    let pid = hello.get("pid")?.as_u64()? as u32;
    Some((version, pid))
}

/// Asks a daemon to shut down (SIGTERM: it closes its agents and removes its
/// socket) and waits up to 5 s for it to exit.
async fn stop_daemon(pid: u32) {
    use std::process::{Command, Stdio};
    let signal = |args: &[&str]| {
        Command::new("kill")
            .args(args)
            .arg(pid.to_string())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    };
    signal(&[]);
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if !signal(&["-0"]) {
            return;
        }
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

/// This app's version, given to the daemon it starts and checked on connecting.
const BUILD: &str = env!("CARGO_PKG_VERSION");

/// An installed app replaces a daemon that some other copy of the app started
/// (after an update, the old one keeps running the old code otherwise). Dev builds
/// don't: there the daemon is often started by hand.
fn outdated_build(hello: &Value) -> bool {
    !cfg!(debug_assertions) && hello.get("build").and_then(Value::as_str) != Some(BUILD)
}

/// Dev builds run the daemon straight from the repo; the installed app runs its
/// own copy, bundled in `Kuroko.app/Contents/Resources/daemon`.
fn daemon_dir() -> PathBuf {
    if !cfg!(debug_assertions) {
        if let Some(dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.parent()?.join("Resources/daemon")))
            .filter(|d| d.join("src/main.ts").is_file())
        {
            return dir;
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../daemon")
}

/// The first `node` on the given PATH (the user's shell's, so nvm or Homebrew's).
fn find_node_in(path: &str) -> PathBuf {
    for dir in path.split(':') {
        let node = PathBuf::from(dir).join("node");
        if node.is_file() {
            return node;
        }
    }
    PathBuf::from("node")
}

/// Runs the user's shell and returns the PATH it sets up, or None if it takes too long.
fn shell_path(flags: &str, limit: Duration) -> Option<String> {
    use std::process::{Command, Stdio};
    const MARK: &str = "__KUROKO_PATH__";
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let mut child = Command::new(shell)
        .args([flags, &format!("printf '{MARK}%s{MARK}' \"$PATH\"")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let started = std::time::Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut out = String::new();
    std::io::Read::read_to_string(&mut child.stdout.take()?, &mut out).ok()?;
    let path = out.split(MARK).nth(1)?.trim().to_string();
    (!path.is_empty()).then_some(path)
}

/// The PATH the user's own shell sets up (`.zprofile`, `.zshrc`, nvm, Homebrew…).
/// An app opened from Finder or the Dock gets only `/usr/bin:/bin:/usr/sbin:/sbin`,
/// and the daemon's agents would then find no `npm`, `gh` or `claude`.
///
/// An interactive shell (the one that reads `.zshrc`) can take seconds to start, so
/// its PATH is cached: this start uses the one saved last time, and a background
/// thread asks again for next time. The very first start uses a login shell, which
/// is quick and covers `.zprofile` (Homebrew).
fn login_path() -> Option<String> {
    let cache = state_dir().join("shell-path");
    let cached = std::fs::read_to_string(&cache).ok().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    std::thread::spawn(move || {
        if let Some(path) = shell_path("-ilc", Duration::from_secs(20)) {
            let _ = std::fs::write(&cache, path);
        }
    });
    cached.or_else(|| shell_path("-lc", Duration::from_secs(2)))
}

/// The shell's PATH, then the app's own, then the usual install places; no repeats.
fn daemon_path() -> String {
    let mut dirs: Vec<String> = Vec::new();
    let sources = [login_path().unwrap_or_default(), std::env::var("PATH").unwrap_or_default()];
    let home = std::env::var("HOME").unwrap_or_default();
    let extra = [
        format!("{home}/.local/bin"),
        format!("{home}/.cargo/bin"),
        format!("{home}/.bun/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/usr/bin".into(),
        "/bin".into(),
        "/usr/sbin".into(),
        "/sbin".into(),
    ];
    for d in sources.iter().flat_map(|p| p.split(':').map(str::to_string)).chain(extra) {
        if !d.is_empty() && !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    dirs.join(":")
}

/// Keeps the log small: past 5 MB it moves to `daemon.log.1` (replacing the older one).
fn rotate_log(log: &std::path::Path) {
    if std::fs::metadata(log).map(|m| m.len() > 5 * 1024 * 1024).unwrap_or(false) {
        let _ = std::fs::rename(log, log.with_extension("log.1"));
    }
}

fn spawn_daemon() -> Result<(), String> {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    let dir = state_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    rotate_log(&dir.join("daemon.log"));
    let path = daemon_path();
    let log = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("daemon.log"))
        .map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    Command::new(find_node_in(&path))
        .env("PATH", &path)
        // A dev build's daemon says "dev", so an installed app always replaces it.
        .env("KUROKO_BUILD", if cfg!(debug_assertions) { "dev" } else { BUILD })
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
