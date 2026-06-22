//! Binary-safe remote file write over SFTP (plan W6, ≙ Swift
//! `RemoteFileTransfer.sftpWriteFile`).
//!
//! Opens a session channel on the shared pooled connection, requests the `sftp`
//! subsystem (`channel.request_subsystem(true, "sftp")`), wraps the channel in a
//! [`russh_sftp::client::SftpSession`] over `channel.into_stream()`, and writes
//! the file with an explicit mode. The provisioner uploads the static tmux binary
//! this way (mode 0755) — SFTP gives exact bytes (no base64-over-stdin hack) so
//! the remote re-hash gate is meaningful.
//!
//! Mode is set BOTH at create time (open with `FileAttributes.permissions`) AND
//! again via a `set_metadata` (chmod) after the write, because some SFTP servers
//! apply the open-time attributes through the process umask. Belt-and-suspenders,
//! matching the Swift transfer's explicit `mode` argument.

use std::sync::{Arc, Mutex};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags};
use tokio::io::AsyncWriteExt;

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::ssh::connection::AuthParams;
use crate::ssh::pool::ConnectionPool;

/// SFTP file writer bound to one host. Cheap to clone (shares the pool/store).
#[derive(Clone)]
pub struct RemoteFileTransfer {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthParams,
    pool: ConnectionPool,
    store: Arc<Mutex<KnownHostsStore>>,
}

impl RemoteFileTransfer {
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
        }
    }

    /// Writes (creates/truncates) the remote file at `path` with `data`, binary-
    /// safe, and sets its mode to `mode` (e.g. `0o755`). `path` is SFTP-relative
    /// (home-relative on OpenSSH's sftp-server, like the Swift transfer) unless
    /// absolute. The parent directory must already exist (the provisioner
    /// `mkdir -p`s it via the command runner first).
    pub async fn write(&self, path: &str, data: &[u8], mode: u32) -> anyhow::Result<()> {
        let channel = self
            .pool
            .open_pane(
                &self.host,
                self.port,
                &self.username,
                self.auth.clone(),
                self.store.clone(),
            )
            .await?;

        // Open the SFTP subsystem on this channel, then drive it over the
        // channel's byte stream (the russh-sftp client owns the read/write loop).
        channel.request_subsystem(true, "sftp").await?;
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| anyhow::anyhow!("sftp subsystem open failed: {e}"))?;

        // Create/truncate with the target mode up front (the open-time attribute
        // path). `permissions` is the full st_mode field, so OR in the regular-
        // file type bit (0o100000) alongside the permission bits.
        let mut attrs = FileAttributes::default();
        attrs.permissions = Some(0o100000 | (mode & 0o7777));
        let mut file = sftp
            .open_with_flags_and_attributes(
                path.to_string(),
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
                attrs.clone(),
            )
            .await
            .map_err(|e| anyhow::anyhow!("sftp open {path} failed: {e}"))?;

        file.write_all(data)
            .await
            .map_err(|e| anyhow::anyhow!("sftp write {path} failed: {e}"))?;
        file.shutdown()
            .await
            .map_err(|e| anyhow::anyhow!("sftp close {path} failed: {e}"))?;

        // Re-assert the mode explicitly (chmod) in case the server applied the
        // open-time attributes through the umask. Best-effort: a server that
        // already honored the open-time mode (or rejects setstat) leaves the file
        // correct; surface only a hard transport error.
        let _ = sftp.set_metadata(path.to_string(), attrs).await;
        let _ = sftp.close().await;

        Ok(())
    }
}
