//! Local JSON catalog (replaces SwiftData; plan W7). One file under the OS data
//! dir holds the project/session/pane-layout records. No cross-device sync in v1.

mod storage;

use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::model::Project;

#[derive(Default, Serialize, Deserialize)]
pub struct Catalog {
    #[serde(default)]
    pub projects: Vec<Project>,
    /// Retain desktop preferences when moving between supported app branches.
    #[serde(default)]
    pub last_project_id: Option<String>,
    #[serde(default)]
    pub terminal_font_size: Option<f64>,
    /// App-wide terminal font-family override picked in the toolbar.
    /// None/absent = the frontend's default bundled-D2Coding stack.
    #[serde(default)]
    pub terminal_font: Option<String>,
    /// App-wide (not per-project) sidebar collapsed state. None/absent = the
    /// frontend's default expanded state.
    #[serde(default)]
    pub sidebar_collapsed: Option<bool>,
    #[serde(default)]
    pub sidebar_width: Option<u32>,
    #[serde(default)]
    pub file_panel_width: Option<u32>,
    #[serde(default)]
    pub file_panel_visible: Option<bool>,
    /// App-wide (not per-project) WebGL terminal rendering. None/absent = the
    /// frontend's default ENABLED state; `Some(false)` is the user's escape
    /// hatch to the DOM renderer when the GPU path misbehaves.
    #[serde(default)]
    pub gpu_rendering: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogLoadFailure {
    Corrupt,
    Unreadable,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CatalogLoadResult {
    Loaded { catalog: Catalog },
    Missing { catalog: Catalog },
    RecoveryRequired {
        reason: CatalogLoadFailure,
        catalog_path: String,
    },
}

#[derive(Serialize)]
pub struct CatalogSaveReport {
    pub preserved_catalog_path: Option<String>,
}

impl Catalog {
    pub fn app_path(app: &tauri::AppHandle) -> Result<PathBuf> {
        #[cfg(target_os = "android")]
        {
            use tauri::Manager;
            let path = app
                .path()
                .app_data_dir()?
                .join("MultiVibePro")
                .join("catalog.json");
            Self::preserve_legacy_file(&Self::default_path(), &path)?;
            Ok(path)
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = app;
            Ok(Self::default_path())
        }
    }

    fn preserve_legacy_file(legacy: &Path, path: &Path) -> Result<()> {
        if !path.try_exists()? && legacy.is_file() {
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            std::fs::copy(legacy, path)?;
        }
        Ok(())
    }

    /// `%APPDATA%/MultiVibePro/catalog.json` on Windows; the platform data dir
    /// elsewhere (falls back to the temp dir if none is resolvable).
    pub fn default_path() -> PathBuf {
        if let Some(path) = std::env::var_os("MULTI_VIBE_PRO_CATALOG_PATH") {
            if !path.is_empty() {
                return PathBuf::from(path);
            }
        }
        let base = dirs::data_dir().unwrap_or_else(std::env::temp_dir);
        base.join("MultiVibePro").join("catalog.json")
    }

    pub fn load(path: &Path) -> CatalogLoadResult {
        storage::load(path)
    }

    pub fn save(
        &self,
        path: &Path,
        allow_recovery_overwrite: bool,
    ) -> Result<CatalogSaveReport> {
        storage::save(self, path, allow_recovery_overwrite)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_startup_preferences_survive_catalog_round_trip() {
        let original = serde_json::json!({
            "projects": [], "last_project_id": "synthetic-project", "terminal_font_size": 19
        });
        let catalog: Catalog = serde_json::from_value(original).expect("desktop catalog");
        let encoded = serde_json::to_value(&catalog).expect("saved catalog");
        assert_eq!(encoded["last_project_id"], "synthetic-project");
        assert_eq!(encoded["terminal_font_size"], 19.0);
        let legacy: Catalog = serde_json::from_str("{\"projects\":[]}").expect("legacy catalog");
        assert!(legacy.last_project_id.is_none());
        assert!(legacy.terminal_font_size.is_none());
    }

    #[test]
    fn android_catalog_migration_preserves_legacy_and_existing_destination() {
        let dir = std::env::temp_dir().join(format!("mvp-catalog-migrate-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let legacy = dir.join("legacy.json");
        let destination = dir.join("private/catalog.json");
        let original = br#"{"projects":[],"sidebar_collapsed":true}"#;
        std::fs::write(&legacy, original).expect("legacy fixture");
        Catalog::preserve_legacy_file(&legacy, &destination).expect("migrate");
        assert_eq!(std::fs::read(&destination).expect("destination"), original);
        assert_eq!(std::fs::read(&legacy).expect("legacy retained"), original);
        std::fs::write(&destination, b"existing private catalog").expect("existing fixture");
        Catalog::preserve_legacy_file(&legacy, &destination).expect("keep existing");
        assert_eq!(
            std::fs::read(destination).expect("existing retained"),
            b"existing private catalog"
        );
        std::fs::remove_dir_all(dir).expect("remove test directory");
    }

    #[test]
    fn ssh_session_mode_round_trips_as_shell_or_tmux() {
        for mode in ["shell", "tmux"] {
            let json = serde_json::json!({ "projects": [{
                "id": "33333333-3333-3333-3333-333333333333",
                "name": "Remote",
                "ssh_session_mode": mode
            }] });

            let catalog: Catalog = serde_json::from_value(json).expect("deserialize mode");
            let encoded = serde_json::to_value(&catalog).expect("serialize mode");

            assert_eq!(encoded["projects"][0]["ssh_session_mode"], mode);
            let restored: Catalog = serde_json::from_value(encoded).expect("restore mode");
            assert_eq!(
                serde_json::to_value(&restored).expect("serialize restored mode")["projects"][0]
                    ["ssh_session_mode"],
                mode
            );
        }
    }

    #[test]
    fn legacy_catalog_defaults_ssh_session_mode_to_tmux() {
        let json = r#"{"projects":[{
            "id":"33333333-3333-3333-3333-333333333333",
            "name":"Legacy", "host":"host", "username":"user"
        }]}"#;

        let catalog: Catalog = serde_json::from_str(json).expect("deserialize legacy catalog");
        let encoded = serde_json::to_value(&catalog).expect("serialize legacy catalog");

        assert_eq!(encoded["projects"][0]["ssh_session_mode"], "tmux");
    }

    #[test]
    fn unknown_ssh_session_mode_is_rejected() {
        let json = serde_json::json!({ "projects": [{
            "id": "33333333-3333-3333-3333-333333333333",
            "name": "Remote", "ssh_session_mode": "exec"
        }] });

        assert!(serde_json::from_value::<Catalog>(json).is_err());
    }

    #[test]
    fn empty_catalog_round_trips() {
        let dir = std::env::temp_dir().join(format!("mvp-catalog-test-{}", std::process::id()));
        let path = dir.join("catalog.json");
        let cat = Catalog::default();
        cat.save(&path, false).expect("save");
        let CatalogLoadResult::Loaded { catalog: loaded } = Catalog::load(&path) else {
            panic!("saved catalog must load");
        };
        assert_eq!(loaded.projects.len(), 0);
        assert_eq!(loaded.terminal_font, None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// `terminal_font` (frontend field name) round-trips, and a catalog written
    /// BEFORE the field existed still loads (serde default = None).
    #[test]
    fn terminal_font_round_trips_and_defaults() {
        let with: Catalog = serde_json::from_str(r#"{"projects":[],"terminal_font":"Menlo"}"#)
            .expect("deserialize with terminal_font");
        assert_eq!(with.terminal_font.as_deref(), Some("Menlo"));
        let json = serde_json::to_string(&with).expect("serialize");
        assert!(json.contains(r#""terminal_font":"Menlo""#));

        let legacy: Catalog =
            serde_json::from_str(r#"{"projects":[]}"#).expect("deserialize legacy catalog");
        assert_eq!(legacy.terminal_font, None);
    }

    /// `sidebar_collapsed` (frontend field name) round-trips, and a catalog
    /// written BEFORE the field existed still loads (serde default = None).
    #[test]
    fn sidebar_collapsed_round_trips_and_defaults() {
        let with: Catalog = serde_json::from_str(r#"{"projects":[],"sidebar_collapsed":true}"#)
            .expect("deserialize with sidebar_collapsed");
        assert_eq!(with.sidebar_collapsed, Some(true));
        let json = serde_json::to_string(&with).expect("serialize");
        assert!(json.contains(r#""sidebar_collapsed":true"#));

        let legacy: Catalog =
            serde_json::from_str(r#"{"projects":[]}"#).expect("deserialize legacy catalog");
        assert_eq!(legacy.sidebar_collapsed, None);
    }

    /// `gpu_rendering` (frontend field name) round-trips in BOTH positions, and
    /// a catalog written BEFORE the field existed still loads. The absent case
    /// matters more than usual here: absent must stay `None` so the frontend can
    /// read it as ENABLED — if it ever defaulted to `Some(false)`, every existing
    /// user's catalog would silently downgrade them to the DOM renderer.
    #[test]
    fn gpu_rendering_round_trips_and_defaults() {
        let off: Catalog = serde_json::from_str(r#"{"projects":[],"gpu_rendering":false}"#)
            .expect("deserialize with gpu_rendering=false");
        assert_eq!(off.gpu_rendering, Some(false));
        let json = serde_json::to_string(&off).expect("serialize");
        assert!(json.contains(r#""gpu_rendering":false"#));

        let on: Catalog = serde_json::from_str(r#"{"projects":[],"gpu_rendering":true}"#)
            .expect("deserialize with gpu_rendering=true");
        assert_eq!(on.gpu_rendering, Some(true));

        let legacy: Catalog =
            serde_json::from_str(r#"{"projects":[]}"#).expect("deserialize legacy catalog");
        assert_eq!(legacy.gpu_rendering, None);
    }

    /// The SHARED IPC CONTRACT: a JSON catalog with the exact frontend field names
    /// (and the `{"split":{...}}` / `{"leaf":"<uuid>"}` PaneLayout shapes) must
    /// deserialize into our types and re-serialize to the same field names, so the
    /// frontend's `load_catalog`/`save_catalog` round-trips losslessly.
    #[test]
    fn contract_json_round_trips_with_exact_field_names() {
        let sid = "11111111-1111-1111-1111-111111111111";
        let other = "22222222-2222-2222-2222-222222222222";
        let pid = "33333333-3333-3333-3333-333333333333";
        let json = format!(
            r#"{{
  "projects": [
    {{
      "id": "{pid}",
      "name": "Demo",
      "host": "example.com",
      "port": 2222,
      "username": "alice",
      "root_directory": "~/work",
      "sessions": [
        {{ "id": "{sid}", "title": "shell", "tmux_id": "demo-abc123", "order": 0 }}
      ],
      "pane_layout": {{
        "split": {{
          "axis": "horizontal",
          "fraction": 0.5,
          "first": {{ "leaf": "{sid}" }},
          "second": {{ "leaf": "{other}" }}
        }}
      }},
      "focused_session_id": "{sid}",
      "todos": [
        {{ "id": "t1", "text": "ship W9", "done": false }},
        {{ "id": "t2", "text": "wire frontend", "done": true }}
      ]
    }}
  ]
}}"#
        );

        let cat: Catalog = serde_json::from_str(&json).expect("contract JSON must deserialize");
        assert_eq!(cat.projects.len(), 1);
        let p = &cat.projects[0];
        assert_eq!(p.name, "Demo");
        assert_eq!(p.port, 2222);
        assert_eq!(p.root_directory, "~/work");
        assert_eq!(p.sessions[0].tmux_id, "demo-abc123");
        assert_eq!(p.sessions[0].order, 0);
        assert!(p.pane_layout.is_some());
        assert_eq!(p.focused_session_id.map(|u| u.to_string()).as_deref(), Some(sid));
        // W9 ToDos: the `{ id, text, done }` contract round-trips.
        assert_eq!(p.todos.len(), 2);
        assert_eq!(p.todos[0].id, "t1");
        assert_eq!(p.todos[0].text, "ship W9");
        assert!(!p.todos[0].done);
        assert!(p.todos[1].done);

        // Re-serialize and confirm the contract field names + enum shapes survive.
        let out = serde_json::to_value(&cat).expect("serialize");
        let proj = &out["projects"][0];
        assert_eq!(proj["root_directory"], "~/work");
        assert_eq!(proj["focused_session_id"], sid);
        assert_eq!(proj["todos"][0]["id"], "t1");
        assert_eq!(proj["todos"][0]["text"], "ship W9");
        assert_eq!(proj["todos"][0]["done"], false);
        assert_eq!(proj["todos"][1]["done"], true);
        let split = &proj["pane_layout"]["split"];
        assert_eq!(split["axis"], "horizontal");
        assert_eq!(split["fraction"], 0.5);
        assert_eq!(split["first"]["leaf"], sid);
        assert_eq!(split["second"]["leaf"], other);
        let sess = &proj["sessions"][0];
        assert_eq!(sess["id"], sid);
        assert_eq!(sess["title"], "shell");
        assert_eq!(sess["tmux_id"], "demo-abc123");
        assert_eq!(sess["order"], 0);
    }

    /// BACKWARD COMPAT: a pre-W9 catalog (no `todos` key) must still load, with
    /// `todos` defaulting to an empty list (`#[serde(default)]`).
    #[test]
    fn pre_w9_catalog_without_todos_loads_with_empty_list() {
        let pid = "33333333-3333-3333-3333-333333333333";
        let json = format!(
            r#"{{ "projects": [ {{
                "id": "{pid}", "name": "Old", "host": "h", "port": 22, "username": "u"
            }} ] }}"#
        );
        let cat: Catalog = serde_json::from_str(&json).expect("legacy catalog must deserialize");
        assert_eq!(cat.projects.len(), 1);
        assert!(cat.projects[0].todos.is_empty());
    }

    /// BACKWARD COMPAT: a pre-local catalog (no `kind`/`shell` keys) must load with
    /// `kind` defaulting to `"ssh"` (every old project was an SSH connection) and
    /// an empty `shell` tag (`#[serde(default ...)]`).
    #[test]
    fn pre_local_catalog_defaults_kind_to_ssh() {
        let pid = "33333333-3333-3333-3333-333333333333";
        let json = format!(
            r#"{{ "projects": [ {{
                "id": "{pid}", "name": "Old", "host": "h", "port": 22, "username": "u"
            }} ] }}"#
        );
        let cat: Catalog = serde_json::from_str(&json).expect("legacy catalog must deserialize");
        assert_eq!(cat.projects[0].kind, "ssh");
        assert_eq!(cat.projects[0].shell, "");
    }

    /// A LOCAL project persists `kind: "local"` + its `shell` tag and may omit the
    /// SSH coordinates (host/username default to empty, port to 22), so a restored
    /// local project relaunches the same shell.
    #[test]
    fn local_project_round_trips_kind_and_shell() {
        let pid = "44444444-4444-4444-4444-444444444444";
        let json = format!(
            r#"{{ "projects": [ {{
                "id": "{pid}", "name": "WSL box", "kind": "local", "shell": "wsl",
                "root_directory": "/home/me"
            }} ] }}"#
        );
        let cat: Catalog = serde_json::from_str(&json).expect("local project must deserialize");
        let p = &cat.projects[0];
        assert_eq!(p.kind, "local");
        assert_eq!(p.shell, "wsl");
        assert_eq!(p.host, "", "a local project has no host");
        assert_eq!(p.port, 22, "missing port defaults to 22");
        assert_eq!(p.username, "");
        assert_eq!(p.root_directory, "/home/me");

        // Re-serialize and confirm the contract field names survive.
        let out = serde_json::to_value(&cat).expect("serialize");
        let proj = &out["projects"][0];
        assert_eq!(proj["kind"], "local");
        assert_eq!(proj["shell"], "wsl");
    }

    #[test]
    fn panel_preferences_round_trip_and_legacy_values_remain_optional() {
        let with: Catalog = serde_json::from_str(
            r#"{"projects":[],"sidebar_width":320,"file_panel_width":640,"file_panel_visible":true}"#,
        )
        .expect("deserialize panel preferences");
        assert_eq!(with.sidebar_width, Some(320));
        assert_eq!(with.file_panel_width, Some(640));
        assert_eq!(with.file_panel_visible, Some(true));

        let out = serde_json::to_value(&with).expect("serialize panel preferences");
        assert_eq!(out["sidebar_width"], 320);
        assert_eq!(out["file_panel_width"], 640);
        assert_eq!(out["file_panel_visible"], true);

        let legacy: Catalog = serde_json::from_str(r#"{"projects":[]}"#).expect("legacy catalog");
        assert_eq!(legacy.sidebar_width, None);
        assert_eq!(legacy.file_panel_width, None);
        assert_eq!(legacy.file_panel_visible, None);
    }
}
