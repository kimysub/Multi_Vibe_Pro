//! Local-shell session over a pseudo-terminal (≙ Swift `LocalProcessSession`,
//! plan W2). Uses `portable-pty`, which resolves to ConPTY on Windows and
//! forkpty/openpty on Unix — so this same code path runs on the macOS dev box
//! (forkpty) and the Windows target (ConPTY).
//!
//! Threading: `portable-pty` is blocking, so the read loop runs on its own OS
//! thread (the analogue of the Swift session's owning queue) and pushes
//! coalesced, base64-encoded batches to a sink. The production sink forwards to
//! the frontend over a per-session `tauri::ipc::Channel`; tests use a plain
//! closure, so the PTY data path is verifiable without Tauri's IPC layer.
//! `write`/`resize`/`close` are applied synchronously from Tauri command
//! threads; every handle is `Mutex`-guarded so the session is `Send + Sync`.

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use base64::Engine;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use tauri::ipc::Channel;

use crate::session::{local_shell_choice, shell, Session, SessionEvent};

/// Read buffer / coalescing ceiling. One `read()` already coalesces what's
/// available up to this size into a single batch (plan §2.2: keep batches
/// modest on WebView2; W0 tunes the exact value under a sustained flood).
const READ_BUF: usize = 32 * 1024;

pub struct LocalSession {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    child: Arc<Mutex<Option<LocalChild>>>,
}

struct LocalChild {
    process: Box<dyn Child + Send + Sync>,
    kill_sent: bool,
}

impl LocalSession {
    /// Production entry point: streams events to the frontend Channel. `shell` is
    /// the optional frontend shell tag (`"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`,
    /// or `None` for the host default) — see [`local_shell_choice`].
    pub fn spawn(
        cols: u16,
        rows: u16,
        cwd: Option<String>,
        shell: Option<String>,
        on_event: Channel<SessionEvent>,
    ) -> anyhow::Result<Arc<LocalSession>> {
        Self::spawn_with_sink(cols, rows, cwd, shell, move |ev| {
            let _ = on_event.send(ev);
        })
    }

    /// Core implementation: opens a PTY, spawns the local shell, and starts the
    /// reader thread that pushes coalesced batches to `sink`. Decoupled from
    /// Tauri's Channel so it is unit-testable (see tests below).
    pub fn spawn_with_sink<F>(
        cols: u16,
        rows: u16,
        cwd: Option<String>,
        shell: Option<String>,
        sink: F,
    ) -> anyhow::Result<Arc<LocalSession>>
    where
        F: Fn(SessionEvent) + Send + 'static,
    {
        let pty_system = native_pty_system();
        let pair = pty_system.openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })?;

        // Resolve program + args BEFORE moving `cwd`. For WSL the working dir is
        // baked into `--cd <dir>` args (wsl.exe ignores the process cwd); every
        // arg is a separate argv element via CommandBuilder::arg (NOT a shell
        // line), so a user-controlled dir with spaces/metacharacters is safe —
        // no shell-injection surface.
        let is_wsl = shell::parse_shell_kind(shell.as_deref()) == Some(shell::ShellKind::Wsl);
        let choice = local_shell_choice(shell.as_deref(), cwd.as_deref());
        let mut cmd = CommandBuilder::new(choice.program);
        for arg in choice.args {
            cmd.arg(arg);
        }
        // Preserve the parent environment (PATH/HOME on Unix, SystemRoot/COMSPEC
        // on Windows) — the inverse of the Catalyst strip-everything policy (plan W2).
        for (k, v) in std::env::vars() {
            cmd.env(k, v);
        }
        // Apply the process cwd only for non-WSL shells. WSL already has the dir
        // in its `--cd` args, and a Linux path used as a Windows process cwd would
        // fail to spawn — so it MUST be skipped here.
        if !is_wsl {
            if let Some(dir) = cwd {
                if !dir.trim().is_empty() {
                    cmd.cwd(dir);
                }
            }
        }

        let child = pair.slave.spawn_command(cmd)?;
        // Drop the slave promptly so ClosePseudoConsole isn't deferred (the
        // wezterm #463 teardown race called out in plan W2).
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;

        let session = Arc::new(LocalSession {
            master: Mutex::new(pair.master),
            writer: Mutex::new(writer),
            child: Arc::new(Mutex::new(Some(LocalChild {
                process: child,
                kill_sent: false,
            }))),
        });

        // Reader thread: coalesced batch -> base64 -> sink. Ends on EOF/error,
        // emitting a single `Closed` event.
        std::thread::spawn(move || {
            let mut buf = [0u8; READ_BUF];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        sink(SessionEvent::Closed { error: None });
                        break;
                    }
                    Ok(n) => {
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
                        sink(SessionEvent::Output(b64));
                    }
                    Err(e) => {
                        sink(SessionEvent::Closed {
                            error: Some(e.to_string()),
                        });
                        break;
                    }
                }
            }
        });

        Ok(session)
    }

    pub fn write(&self, data: &[u8]) -> anyhow::Result<()> {
        let mut w = self.writer.lock().unwrap();
        w.write_all(data)?;
        w.flush()?;
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> anyhow::Result<()> {
        self.master.lock().unwrap().resize(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        Ok(())
    }

    /// Explicit close: idempotent kill + reap on Tokio's blocking worker pool.
    pub async fn close(&self) -> anyhow::Result<()> {
        let child = self.child.clone();
        tokio::task::spawn_blocking(move || {
            let mut slot = child
                .lock()
                .map_err(|error| anyhow::anyhow!("local child lock poisoned: {error}"))?;
            let Some(child) = slot.as_mut() else {
                return Ok(());
            };
            if !child.kill_sent {
                child.process.kill()?;
                child.kill_sent = true;
            }
            child.process.wait()?;
            slot.take();
            Ok(())
        })
        .await
        .map_err(|error| anyhow::anyhow!("local close worker failed: {error}"))?
    }
}

/// Unifies the local PTY behind the transport seam. The inherent methods are
/// synchronous (portable-pty is blocking). Write/resize remain brief inline
/// operations; close delegates blocking kill/wait to the blocking worker pool.
#[async_trait]
impl Session for LocalSession {
    async fn write(&self, data: &[u8]) -> anyhow::Result<()> {
        LocalSession::write(self, data)
    }

    async fn resize(&self, cols: u16, rows: u16) -> anyhow::Result<()> {
        LocalSession::resize(self, cols, rows)
    }

    async fn close(&self) -> anyhow::Result<()> {
        LocalSession::close(self).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    // Drives a real local PTY on the host (forkpty on macOS/Linux): writes a
    // command and confirms its echoed/printed output comes back through the
    // read loop — proves the spawn/write/read data path works (plan W4 AC4).
    // Unix-only: a headless Windows ConPTY shell isn't guaranteed in CI.
    #[cfg(unix)]
    #[tokio::test]
    async fn local_pty_echoes_command_output() {
        let (tx, rx) = mpsc::channel::<String>();
        let session = LocalSession::spawn_with_sink(80, 24, None, None, move |ev| {
            if let SessionEvent::Output(b64) = ev {
                if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                    let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
                }
            }
        })
        .expect("spawn local pty");

        session
            .write(b"printf 'MVP_MARKER_OK\\n'\n")
            .expect("write to pty");

        let mut seen = String::new();
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if let Ok(chunk) = rx.recv_timeout(Duration::from_millis(500)) {
                seen.push_str(&chunk);
                if seen.contains("MVP_MARKER_OK") {
                    break;
                }
            }
        }
        session.close().await.expect("close local pty");
        assert!(
            seen.contains("MVP_MARKER_OK"),
            "expected marker in PTY output, got: {seen:?}"
        );
    }
}
