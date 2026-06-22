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

use async_trait::async_trait;
use base64::Engine;
use russh::client::Handle;
use russh::ChannelMsg;
use tauri::ipc::Channel as IpcChannel;
use tokio::sync::mpsc;

use crate::session::{Session, SessionEvent};
use crate::ssh::connection::{self, AuthParams};
use crate::ssh::handler::ClientHandler;
use crate::hostkey::known_hosts::KnownHostsStore;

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
    /// When `Some`, run this command instead of an interactive login shell
    /// (the tmux launch command in later milestones; a plain marker in tests).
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
        store: Arc<Mutex<KnownHostsStore>>,
        on_event: IpcChannel<SessionEvent>,
    ) -> anyhow::Result<Arc<SshSession>> {
        Self::spawn_with_sink(config, store, move |ev| {
            let _ = on_event.send(ev);
        })
        .await
    }

    /// Core implementation, decoupled from Tauri's Channel so the SSH data path
    /// is unit-testable with a plain closure sink (mirrors `LocalSession`).
    pub async fn spawn_with_sink<F>(
        config: SshConfig,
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
            launch_command,
        } = config;

        // connect → TOFU host-key check → auth ladder (all before we spawn the
        // driver task, so a failure surfaces synchronously to the caller).
        let handle = connection::connect(&host, port, &username, auth, store).await?;

        // Open the session channel and request a PTY, then a shell or an exec.
        let channel = handle.channel_open_session().await?;
        channel
            .request_pty(true, "xterm-256color", cols as u32, rows as u32, 0, 0, &[])
            .await?;
        match &launch_command {
            Some(cmd) => channel.exec(true, cmd.as_bytes()).await?,
            None => channel.request_shell(true).await?,
        }

        let (tx, rx) = mpsc::channel::<Cmd>(256);

        // The single owning task. `handle` is moved in and kept alive here so the
        // connection (and its keepalive) lives as long as the session.
        tokio::spawn(drive(handle, channel, rx, sink));

        Ok(Arc::new(SshSession { tx }))
    }
}

/// The owning task's event loop. Selects between inbound [`Cmd`]s and outbound
/// russh channel messages; the only place the russh `Channel` is touched.
async fn drive<F>(
    handle: Handle<ClientHandler>,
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
                    Some(ChannelMsg::Data { data }) => {
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                        sink(SessionEvent::Output(b64));
                    }
                    Some(ChannelMsg::ExtendedData { data, .. }) => {
                        // stderr (ext code 1) is interleaved into the terminal too.
                        let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                        sink(SessionEvent::Output(b64));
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

    let _ = channel.close().await;
    // Drop the handle (ends keepalive / closes the connection if last channel).
    let _ = handle
        .disconnect(russh::Disconnect::ByApplication, "", "")
        .await;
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
