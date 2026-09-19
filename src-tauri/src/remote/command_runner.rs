//! One-shot remote command execution (plan W6, ≙ Swift `RemoteCommandRunner`).
//!
//! Opens a THROWAWAY session channel on the shared pooled connection, `exec`s a
//! single command, collects the channel's output (stdout + stderr, the PTY-merged
//! stream the Swift runner returns) until EOF/Close, and returns it as a CR-
//! stripped string. Unlike a pane's [`SshSession`](crate::session::ssh_session)
//! there is no PTY, no interactive read loop, and no `request_shell` — just an
//! exec channel collected to EOF.
//!
//! It reuses the W3 [`ConnectionPool`]: the first call to a `(host, port, user)`
//! connects (handshake → TOFU → auth), and the provisioner's several one-shot
//! commands then ride sibling channels on that same handle. The owning channel
//! task is THIS function's local loop (it lives only for the command's duration).

use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::ChannelMsg;

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::ssh::connection::AuthParams;
use crate::ssh::pool::ConnectionPool;

/// Wall-clock cap for a single command (open channel + exec + collect). EOF
/// normally ends the call far sooner; this guards a hung remote command (≙ the
/// Swift runner's 20s watchdog).
const DEFAULT_TIMEOUT: Duration = Duration::from_secs(20);

/// Runs one-shot commands over the shared pooled connection. Cheap to clone —
/// it just carries the connection coordinates and a pool/store handle.
#[derive(Clone)]
pub struct RemoteCommandRunner {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthParams,
    pool: ConnectionPool,
    store: Arc<Mutex<KnownHostsStore>>,
    timeout: Duration,
}

impl RemoteCommandRunner {
    /// Builds a runner bound to one host. `pool` + `store` come from `AppState`
    /// so the runner trusts exactly the hosts the panes already trust and shares
    /// the panes' connection.
    pub fn new(
        host: impl Into<String>,
        port: u16,
        username: impl Into<String>,
        auth: AuthParams,
        pool: ConnectionPool,
        store: Arc<Mutex<KnownHostsStore>>,
    ) -> Self {
        Self {
            host: host.into(),
            port,
            username: username.into(),
            auth,
            pool,
            store,
            timeout: DEFAULT_TIMEOUT,
        }
    }

    /// Override the per-command wall-clock cap (tests use a short one).
    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout;
        self
    }

    /// Runs `command` on the remote and returns its output (stdout + stderr,
    /// `\r` stripped — the PTY-merged stream the Swift runner returns). Errors on
    /// connect/auth failure, channel-open failure, or timeout. Exit status is left
    /// to existing callers that interpret output (including provisioner cleanup).
    pub async fn run(&self, command: &str) -> anyhow::Result<String> {
        self.execute(command, false).await
    }

    /// Requires a confirmed channel close and zero exit status for explicit reap.
    pub async fn run_checked(&self, command: &str) -> anyhow::Result<String> {
        self.execute(command, true).await
    }

    async fn execute(&self, command: &str, require_success: bool) -> anyhow::Result<String> {
        let fut = self.run_inner(command, require_success);
        match tokio::time::timeout(self.timeout, fut).await {
            Ok(result) => result,
            Err(_) => Err(anyhow::anyhow!(
                "remote command timed out after {}s",
                self.timeout.as_secs()
            )),
        }
    }

    async fn run_inner(&self, command: &str, require_success: bool) -> anyhow::Result<String> {
        let mut channel = self
            .pool
            .open_pane(
                &self.host,
                self.port,
                &self.username,
                self.auth.clone(),
                self.store.clone(),
            )
            .await?;

        channel.exec(true, command.as_bytes()).await?;

        let mut out: Vec<u8> = Vec::new();
        let mut exit_status = None;
        loop {
            match channel.wait().await {
                Some(ChannelMsg::Data { data }) => out.extend_from_slice(&data),
                // stderr (extended data) is interleaved, matching the Swift
                // runner's PTY-merged stdout+stderr collection.
                Some(ChannelMsg::ExtendedData { data, .. }) => out.extend_from_slice(&data),
                // ExitStatus may arrive before EOF; keep collecting any trailing
                // Data until the channel actually closes.
                Some(ChannelMsg::ExitStatus { exit_status: status }) => exit_status = Some(status),
                Some(ChannelMsg::Eof) if !require_success => break,
                Some(ChannelMsg::Eof) => {}
                Some(ChannelMsg::Close) => break,
                None if require_success => anyhow::bail!("remote command transport ended before channel close"),
                None => break,
                _ => {}
            }
        }
        // CR-strip ("\r\n" → "\n"), matching the Swift `OutputBuffer.text`.
        let output = String::from_utf8_lossy(&out).replace('\r', "");
        if !require_success {
            let _ = channel.close().await;
            return Ok(output);
        }
        match exit_status {
            Some(0) => Ok(output),
            Some(status) => anyhow::bail!("remote command exited with status {status}: {output}"),
            None => anyhow::bail!("remote command closed without an exit status"),
        }
    }
}
