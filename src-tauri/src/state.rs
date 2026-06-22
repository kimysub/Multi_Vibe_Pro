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
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::session::Session;
use crate::ssh::pool::ConnectionPool;

/// Shared application state managed by Tauri (`.manage(AppState::new())`).
pub struct AppState {
    sessions: Mutex<HashMap<u32, Arc<dyn Session + Send + Sync>>>,
    next_id: AtomicU32,
    /// Shared TOFU host-key store, persisted to `known_hosts.json` under the
    /// platform config dir (≙ Swift `KnownHostsStore` in `%APPDATA%`).
    known_hosts: Arc<Mutex<KnownHostsStore>>,
    /// The connection pool: one russh `Handle` per `(host, port, user)`, N
    /// channels (plan W3, ≙ Swift `ConnectionPool`). Two panes to the same host
    /// share one handshake + auth.
    pool: ConnectionPool,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            next_id: AtomicU32::new(1),
            known_hosts: Arc::new(Mutex::new(KnownHostsStore::new(Self::known_hosts_path()))),
            pool: ConnectionPool::new(),
        }
    }

    /// `<config_dir>/TerminalApp/known_hosts.json` (≙ Mac `%APPDATA%` location,
    /// plan §2). Falls back to the current dir if no config dir is available.
    fn known_hosts_path() -> PathBuf {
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
        self.sessions.lock().unwrap().insert(id, session);
        id
    }

    /// Looks up a live session (cheap Arc clone).
    pub fn get(&self, id: u32) -> Option<Arc<dyn Session + Send + Sync>> {
        self.sessions.lock().unwrap().get(&id).cloned()
    }

    /// Removes a session from the registry, returning it so the caller can
    /// tear it down (the explicit-close path — ≙ Swift `SessionReaper`).
    pub fn remove(&self, id: u32) -> Option<Arc<dyn Session + Send + Sync>> {
        self.sessions.lock().unwrap().remove(&id)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
