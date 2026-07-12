//! SSH-channel session behind the transport seam (plan W1/§2.2, ≙ Swift
//! `SSHSession` + `SSHChannel`).
//!
//! Threading model (plan risk #5): exactly ONE Tokio task owns the russh
//! `Channel` for the life of the session. The russh `Handle` and `Channel` are
//! never shared across tasks; instead `write`/`resize`/`close` are sent as
//! [`Cmd`] messages over a bounded mpsc to that owning task, which `select!`s
//! between inbound commands and outbound channel events. Output flows out via the
//! same coalesced base64 → [`SessionEvent::Output`] sink the local PTY uses, so
//! both transports look identical to the frontend.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use async_trait::async_trait;
use base64::Engine;
use russh::ChannelMsg;
use tauri::ipc::Channel as IpcChannel;
use tokio::sync::mpsc;

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::session::{Session, SessionEvent};
use crate::ssh::connection::AuthParams;
use crate::ssh::pool::ConnectionPool;
use crate::tmux::launcher;

/// Inbound commands routed to the owning task (the only writer of the russh
/// channel). Bounded mpsc → natural backpressure on the input side.
enum Cmd {
    Write(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

/// Connection parameters for an SSH session.
pub struct SshConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthParams,
    pub cols: u16,
    pub rows: u16,
    /// Project working directory used to `cd` before the tmux launch / shell
    /// (`""` for none). Drives `tmux::launcher`'s `cd_prefix`.
    pub root_directory: String,
    /// Whether to wrap the shell in the transparent tmux persistence backend
    /// (`tmux new-session -A -s <tmux_id>`). When `false`, a plain interactive
    /// shell (no server-side persistence) — plan W5.
    pub persistent: bool,
    /// The stable tmux session name. When `None` AND `persistent`, one is derived
    /// via `make_tmux_id` (the slug fallback uses the host as the project name).
    pub tmux_id: Option<String>,
    /// An EXPLICIT exec command that overrides all launch planning. Used by tests
    /// (e.g. `echo MARKER`) and any caller that wants a one-shot exec instead of
    /// an interactive shell. `None` defers to the persistent/plain shell logic.
    pub launch_command: Option<String>,
}

/// A live SSH session: just the command sender to the owning task. Dropping or
/// `close()`-ing it tears the channel down.
pub struct SshSession {
    tx: mpsc::Sender<Cmd>,
}

impl SshSession {
    /// Production entry point: streams events to the frontend Channel.
    pub async fn spawn(
        config: SshConfig,
        pool: &ConnectionPool,
        store: Arc<Mutex<KnownHostsStore>>,
        on_event: IpcChannel<SessionEvent>,
    ) -> anyhow::Result<Arc<SshSession>> {
        Self::spawn_with_sink(config, pool, store, move |ev| {
            let _ = on_event.send(ev);
        })
        .await
    }

    /// Core implementation, decoupled from Tauri's Channel so the SSH data path
    /// is unit-testable with a plain closure sink (mirrors `LocalSession`).
    ///
    /// The channel comes from the [`ConnectionPool`] (plan W3): the first pane to
    /// a `(host, port, user)` connects + authenticates, later panes reuse the
    /// shared russh `Handle` — this `SshSession` only ever owns its own russh
    /// `Channel`, never the `Handle`. The launch command is planned from the
    /// persistence preference (plan W5).
    pub async fn spawn_with_sink<F>(
        config: SshConfig,
        pool: &ConnectionPool,
        store: Arc<Mutex<KnownHostsStore>>,
        sink: F,
    ) -> anyhow::Result<Arc<SshSession>>
    where
        F: Fn(SessionEvent) + Send + 'static,
    {
        let SshConfig {
            host,
            port,
            username,
            auth,
            cols,
            rows,
            root_directory,
            persistent,
            tmux_id,
            launch_command,
        } = config;

        // Resolve the launch command (plan W5): an explicit override wins (tests
        // / one-shot exec); otherwise persistence requested → the transparent
        // `tmux new-session -A -s <id>` wrapper; otherwise a plain shell (`None`
        // unless a working dir requires a `cd` exec prefix).
        let launch = launch_command.or_else(|| {
            if persistent {
                let id = tmux_id.unwrap_or_else(|| launcher::make_tmux_id(&host));
                Some(launcher::persistent_command(&id, &root_directory))
            } else {
                launcher::plan(/*tmux_id*/ "", false, &root_directory, Some(false)).launch_command
            }
        });

        // Open a channel on the shared connection (connects on the first pane).
        // connect → TOFU host-key check → auth ladder happens inside the pool, so
        // a failure surfaces synchronously to the caller here.
        let channel = pool
            .open_pane(&host, port, &username, auth, store)
            .await?;

        channel
            .request_pty(true, "xterm-256color", cols as u32, rows as u32, 0, 0, &[])
            .await?;
        match &launch {
            Some(cmd) => channel.exec(true, cmd.as_bytes()).await?,
            None => channel.request_shell(true).await?,
        }

        let (tx, rx) = mpsc::channel::<Cmd>(256);

        // The single owning task for THIS channel. The russh `Handle` lives in the
        // pool's owning task, not here (plan W3 single-owner invariant).
        tokio::spawn(drive(channel, rx, sink));

        Ok(Arc::new(SshSession { tx }))
    }
}

/// Coalescing ceiling for ONE `Output` IPC event — mirrors the local PTY's
/// `READ_BUF` (keep batches modest on the webview bridge; plan §2.2).
const BATCH_MAX: usize = 32 * 1024;

/// How long to wait for a FOLLOW-UP data packet before flushing the batch. SSH
/// delivers a full-screen redraw (vim/htop through tmux) as hundreds of tiny
/// Data packets; without batching each one became its own webview IPC event +
/// `term.write` call, flooding the bridge until the pane looked frozen ("keys
/// do nothing" — they arrived, but rendering starved). One quiet tick bounds
/// the added echo latency to ~1ms while collapsing a redraw into a few events.
const BATCH_QUIET: Duration = Duration::from_millis(1);

/// Hard wall-clock ceiling for ONE drain pass. The 32KB cap alone leaves a
/// theoretical hole: a server dribbling tiny packets at a sub-millisecond
/// cadence could keep the drain alive (and user input unserviced) for
/// ~(32K / packet_bytes) × 1ms. Real PTY output never looks like that, but a
/// terminal's input latency deserves a hard bound, not a probabilistic one.
const BATCH_MAX_WALL: Duration = Duration::from_millis(8);

/// The owning task's event loop. Selects between inbound [`Cmd`]s and outbound
/// russh channel messages; the only place THIS session's russh `Channel` is
/// touched. The shared russh `Handle` is NOT held here (it lives in the pool's
/// owning task), so closing this channel leaves sibling panes on the same
/// connection alive (plan W3 AC3). `Closed{error}` is ALWAYS emitted when the
/// loop ends — EOF, explicit close, or a transport drop (plan W4: a dropped link
/// surfaces a `Closed` the frontend turns into a reconnect affordance).
///
/// Output is COALESCED before it crosses the IPC boundary: consecutive
/// Data/ExtendedData packets are merged (up to [`BATCH_MAX`] bytes or a
/// [`BATCH_QUIET`] gap) into ONE `Output` event, matching the local PTY's
/// `read()`-level batching so both transports stress the webview identically.
async fn drive<F>(
    mut channel: russh::Channel<russh::client::Msg>,
    mut rx: mpsc::Receiver<Cmd>,
    sink: F,
) where
    F: Fn(SessionEvent) + Send + 'static,
{
    let mut exit_error: Option<String> = None;
    loop {
        tokio::select! {
            msg = channel.wait() => {
                match msg {
                    // stderr (ExtendedData, ext code 1) is interleaved into the
                    // terminal too — batch both kinds into the same buffer so
                    // relative order is preserved.
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        let mut batch: Vec<u8> = data.to_vec();
                        // Drain packets that are already streaming in. `recv()`
                        // (inside `wait()`) is cancel-safe: a message is only
                        // dequeued when returned, so an elapsed timeout loses
                        // nothing. A non-data message ends the batch and is
                        // handled AFTER the flush (order preserved).
                        let mut deferred: Option<Option<ChannelMsg>> = None;
                        let drain_start = tokio::time::Instant::now();
                        while batch.len() < BATCH_MAX && drain_start.elapsed() < BATCH_MAX_WALL {
                            match tokio::time::timeout(BATCH_QUIET, channel.wait()).await {
                                Ok(Some(ChannelMsg::Data { data }))
                                | Ok(Some(ChannelMsg::ExtendedData { data, .. })) => {
                                    batch.extend_from_slice(&data);
                                }
                                Ok(other) => { deferred = Some(other); break; }
                                Err(_) => break, // quiet gap — flush what we have
                            }
                        }
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&batch);
                        sink(SessionEvent::Output(b64));
                        match deferred {
                            None => {}
                            Some(Some(ChannelMsg::ExitStatus { exit_status })) => {
                                if exit_status != 0 {
                                    exit_error = Some(format!("remote process exited with status {exit_status}"));
                                }
                                // Don't break yet — more Data may follow before EOF/Close.
                            }
                            Some(Some(ChannelMsg::Eof)) | Some(Some(ChannelMsg::Close)) | Some(None) => break,
                            Some(Some(_)) => {}
                        }
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => {
                        if exit_status != 0 {
                            exit_error = Some(format!("remote process exited with status {exit_status}"));
                        }
                        // Don't break yet — more Data may follow before EOF/Close.
                    }
                    Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => break,
                    _ => {}
                }
            }
            cmd = rx.recv() => {
                match cmd {
                    Some(Cmd::Write(bytes)) => {
                        if channel.data(&bytes[..]).await.is_err() { break; }
                    }
                    Some(Cmd::Resize { cols, rows }) => {
                        let _ = channel.window_change(cols as u32, rows as u32, 0, 0).await;
                    }
                    // Explicit close, or all senders dropped: tear the channel down.
                    Some(Cmd::Close) | None => break,
                }
            }
        }
    }

    // Close only THIS channel — the shared connection (and any sibling panes on
    // it) stays alive. The pool's owning task tears the `Handle` down when its
    // last requester/channel is gone (plan W3 AC3/AC4).
    let _ = channel.close().await;
    sink(SessionEvent::Closed { error: exit_error });
}

/// Unifies the SSH channel behind the transport seam. Every method forwards a
/// [`Cmd`] to the owning task — no direct channel access, no shared `Handle`.
#[async_trait]
impl Session for SshSession {
    async fn write(&self, data: &[u8]) -> anyhow::Result<()> {
        self.tx
            .send(Cmd::Write(data.to_vec()))
            .await
            .map_err(|_| anyhow::anyhow!("ssh session closed"))
    }

    async fn resize(&self, cols: u16, rows: u16) -> anyhow::Result<()> {
        self.tx
            .send(Cmd::Resize { cols, rows })
            .await
            .map_err(|_| anyhow::anyhow!("ssh session closed"))
    }

    async fn close(&self) {
        let _ = self.tx.send(Cmd::Close).await;
    }
}
