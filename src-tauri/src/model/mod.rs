//! Data model (≙ Swift `Core/Model`). `pane_layout` is the ported pure
//! split-tree (tested). `Project`/`SessionConfig` are the catalog records that
//! replace the SwiftData `@Model`s; `connection_protocol` is dropped (v1 is
//! SSH + local only) per the plan.

pub mod pane_layout;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
pub struct SessionConfig {
    pub id: Uuid,
    pub title: String,
    /// Stable, app-owned tmux session name (see `tmux::launcher::make_tmux_id`).
    pub tmux_id: String,
    #[serde(default)]
    pub order: i32,
}

/// A single sidebar ToDo entry (≙ the Swift `ToDoItem`), persisted per-project in
/// the catalog. `id` is a frontend-owned string (not a `Uuid`) so the JS side can
/// mint ids however it likes; the SHARED IPC contract is `{ id, text, done }`.
#[derive(Clone, Serialize, Deserialize)]
pub struct ToDoItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub root_directory: String,
    #[serde(default)]
    pub sessions: Vec<SessionConfig>,
    /// Persisted pane tiling (the ported `PaneLayout`); `None` until first split.
    #[serde(default)]
    pub pane_layout: Option<pane_layout::PaneLayout>,
    #[serde(default)]
    pub focused_session_id: Option<Uuid>,
    /// Per-project sidebar ToDos (≙ the Swift `ToDoItem` list). `#[serde(default)]`
    /// so catalogs written before W9 (no `todos` key) still load as an empty list.
    #[serde(default)]
    pub todos: Vec<ToDoItem>,
}
