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

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SshSessionMode {
    Shell,
    #[default]
    Tmux,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Project {
    pub id: Uuid,
    pub name: String,
    /// Connection kind the project reopens with: `"ssh"` (default — every
    /// pre-existing catalog entry was an SSH connection) or `"local"`. Drives
    /// which `SpawnConfig` the frontend rebuilds on restore. `#[serde(default)]`
    /// so catalogs written before local projects existed still load as `"ssh"`.
    #[serde(default = "default_project_kind")]
    pub kind: String,
    /// For `kind == "local"`: which local shell to relaunch
    /// (`"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or empty for the host default).
    /// Empty/absent for SSH projects. `#[serde(default)]` for backward compat.
    #[serde(default)]
    pub shell: String,
    /// SSH coordinates. Defaulted so a `kind == "local"` project may omit them
    /// (a local project has no host/username; the frontend sends empties).
    #[serde(default)]
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub root_directory: String,
    #[serde(default)]
    pub ssh_session_mode: SshSessionMode,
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
    /// Archived projects keep only their settings and ToDos: they are hidden
    /// from the main list and own no panes until restored. `#[serde(default)]`
    /// so older catalogs load as not archived.
    #[serde(default)]
    pub archived: bool,
}

/// Pre-local catalogs had no `kind` field; every entry was an SSH connection.
fn default_project_kind() -> String {
    "ssh".to_string()
}

/// Default SSH port for a project missing the field (a local project omits it).
fn default_ssh_port() -> u16 {
    22
}
