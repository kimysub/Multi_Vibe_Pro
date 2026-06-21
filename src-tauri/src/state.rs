//! `AppState` — the multi-session registry (≙ the Swift `ConnectionPool` /
//! per-pane `TerminalSessionViewModel` ownership). One backend hosts N panes;
//! each pane is a `Session` keyed by an `AtomicU32` id (the plan §2 seam).

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use crate::session::local_session::LocalSession;

/// Shared application state managed by Tauri (`.manage(AppState::new())`).
pub struct AppState {
    sessions: Mutex<HashMap<u32, Arc<LocalSession>>>,
    next_id: AtomicU32,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            next_id: AtomicU32::new(1),
        }
    }

    /// Registers a live session and returns its stable id.
    pub fn register(&self, session: Arc<LocalSession>) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        self.sessions.lock().unwrap().insert(id, session);
        id
    }

    /// Looks up a live session (cheap Arc clone).
    pub fn get(&self, id: u32) -> Option<Arc<LocalSession>> {
        self.sessions.lock().unwrap().get(&id).cloned()
    }

    /// Removes a session from the registry, returning it so the caller can
    /// tear it down (the explicit-close path — ≙ Swift `SessionReaper`).
    pub fn remove(&self, id: u32) -> Option<Arc<LocalSession>> {
        self.sessions.lock().unwrap().remove(&id)
    }
}

impl Default for AppState {
    fn default() -> Self {
        Self::new()
    }
}
