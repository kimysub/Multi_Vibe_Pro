//! `AppState` — the multi-session registry (≙ the Swift `ConnectionPool` /
//! per-pane `TerminalSessionViewModel` ownership). One backend hosts N panes;
//! each pane is a `Session` keyed by an `AtomicU32` id (the plan §2 seam).
//!
//! Sessions are stored as `Arc<dyn Session + Send + Sync>` so the registry is
//! transport-agnostic: a local PTY (`LocalSession`) and an SSH channel
//! (`SshSession`) share one code path for `write`/`resize`/`close`. The shared
//! `KnownHostsStore` lives here too so every SSH connection persists its TOFU
//! decision to the same `known_hosts.json`.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::watch;

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::session::Session;
use crate::ssh::pool::ConnectionPool;

/// Shared application state managed by Tauri (`.manage(AppState::new())`).
pub struct AppState {
    sessions: Arc<Mutex<HashMap<u32, Arc<SessionEntry>>>>,
    next_id: AtomicU32,
    /// Shared TOFU host-key store, persisted to `known_hosts.json` under the
    /// platform config dir (≙ Swift `KnownHostsStore` in `%APPDATA%`).
    known_hosts: Arc<Mutex<KnownHostsStore>>,
    /// The connection pool: one russh `Handle` per `(host, port, user)`, N
    /// channels (plan W3, ≙ Swift `ConnectionPool`). Two panes to the same host
    /// share one handshake + auth.
    pool: ConnectionPool,
}

type CloseResult = Result<(), String>;

enum CloseState {
    Idle,
    Closing(watch::Receiver<Option<CloseResult>>),
    Closed,
}

struct SessionEntry {
    session: Arc<dyn Session + Send + Sync>,
    close_state: Mutex<CloseState>,
}

fn lock_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    match mutex.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

impl AppState {
    pub fn new() -> Self {
        Self::with_known_hosts_path(Self::known_hosts_path())
    }

    pub(crate) fn with_known_hosts_path(known_hosts_path: PathBuf) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU32::new(1),
            known_hosts: Arc::new(Mutex::new(KnownHostsStore::new(known_hosts_path))),
            pool: ConnectionPool::new(),
        }
    }

    /// `<config_dir>/TerminalApp/known_hosts.json` (≙ Mac `%APPDATA%` location,
    /// plan §2). Falls back to the current dir if no config dir is available.
    fn known_hosts_path() -> PathBuf {
        Self::known_hosts_path_from_override(std::env::var_os(
            "MULTI_VIBE_PRO_KNOWN_HOSTS_PATH",
        ))
    }

    fn known_hosts_path_from_override(override_path: Option<OsString>) -> PathBuf {
        if let Some(path) = override_path {
            return PathBuf::from(path);
        }
        let base = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
        base.join("TerminalApp").join("known_hosts.json")
    }

    /// A cheap clone of the shared host-key store handle (for the SSH connect path).
    pub fn known_hosts(&self) -> Arc<Mutex<KnownHostsStore>> {
        self.known_hosts.clone()
    }

    /// The shared connection pool (cheap to borrow; `open_pane` reuses or connects).
    pub fn pool(&self) -> &ConnectionPool {
        &self.pool
    }

    /// Registers a live session and returns its stable id.
    pub fn register(&self, session: Arc<dyn Session + Send + Sync>) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        lock_recover(&self.sessions).insert(
            id,
            Arc::new(SessionEntry {
                session,
                close_state: Mutex::new(CloseState::Idle),
            }),
        );
        id
    }

    /// Looks up a live session (cheap Arc clone).
    pub fn get(&self, id: u32) -> Option<Arc<dyn Session + Send + Sync>> {
        lock_recover(&self.sessions)
            .get(&id)
            .map(|entry| entry.session.clone())
    }

    /// Closes once, shares an in-progress result, and retains failures for retry.
    pub async fn close(&self, id: u32) -> anyhow::Result<()> {
        let Some(entry) = lock_recover(&self.sessions).get(&id).cloned() else {
            return Ok(());
        };

        let mut receiver = {
            let mut state = lock_recover(&entry.close_state);
            match &*state {
                CloseState::Idle => {
                    let (sender, receiver) = watch::channel(None);
                    let follower = receiver.clone();
                    *state = CloseState::Closing(receiver);
                    let sessions = self.sessions.clone();
                    let entry = entry.clone();
                    tokio::spawn(async move {
                        let session = entry.session.clone();
                        let result = match tokio::spawn(async move { session.close().await }).await {
                            Ok(result) => result.map_err(|error| error.to_string()),
                            Err(error) => Err(format!("session close worker failed: {error}")),
                        };
                        if result.is_ok() {
                            *lock_recover(&entry.close_state) = CloseState::Closed;
                            lock_recover(&sessions).remove(&id);
                        } else {
                            *lock_recover(&entry.close_state) = CloseState::Idle;
                        }
                        let _ = sender.send(Some(result));
                    });
                    follower
                }
                CloseState::Closing(receiver) => receiver.clone(),
                CloseState::Closed => return Ok(()),
            }
        };

        let result = receiver
            .wait_for(Option::is_some)
            .await
            .map_err(|error| anyhow::anyhow!("close result unavailable: {error}"))?
            .clone()
            .ok_or_else(|| anyhow::anyhow!("close completed without a result"))?;
        result.map_err(anyhow::Error::msg)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
#[path = "state_close_tests.rs"]
mod tests;
