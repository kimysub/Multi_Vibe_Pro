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
}
