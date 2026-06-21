//! Local JSON catalog (replaces SwiftData; plan W7). One file under the OS data
//! dir holds the project/session/pane-layout records. No cross-device sync in v1.

use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::{Deserialize, Serialize};

use crate::model::Project;

#[derive(Default, Serialize, Deserialize)]
pub struct Catalog {
    #[serde(default)]
    pub projects: Vec<Project>,
}

impl Catalog {
    /// `%APPDATA%/MultiVibePro/catalog.json` on Windows; the platform data dir
    /// elsewhere (falls back to the temp dir if none is resolvable).
    pub fn default_path() -> PathBuf {
        let base = dirs::data_dir().unwrap_or_else(std::env::temp_dir);
        base.join("MultiVibePro").join("catalog.json")
    }

    /// Loads the catalog, or an empty one if the file is missing/unreadable.
    pub fn load(path: &Path) -> Catalog {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Persists the whole catalog (the dataset is small), creating the dir.
    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(path, serde_json::to_vec_pretty(self)?)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_catalog_round_trips() {
        let dir = std::env::temp_dir().join(format!("mvp-catalog-test-{}", std::process::id()));
        let path = dir.join("catalog.json");
        let cat = Catalog::default();
        cat.save(&path).expect("save");
        let loaded = Catalog::load(&path);
        assert_eq!(loaded.projects.len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
