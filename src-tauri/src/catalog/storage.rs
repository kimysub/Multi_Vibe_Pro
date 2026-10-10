use std::fs::{self, OpenOptions};
#[cfg(unix)]
use std::fs::File;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::{bail, Context, Result};

use super::{Catalog, CatalogLoadFailure, CatalogLoadResult, CatalogSaveReport};

static UNIQUE_FILE_ID: AtomicU64 = AtomicU64::new(0);

pub(super) fn load(path: &Path) -> CatalogLoadResult {
    load_with_restore(path, |from, to| fs::rename(from, to))
}

fn load_with_restore<F>(path: &Path, restore: F) -> CatalogLoadResult
where
    F: for<'a, 'b> FnOnce(&'a Path, &'b Path) -> std::io::Result<()>,
{
    if restore_interrupted_replace(path, restore).is_err() {
        return recovery_required(path, CatalogLoadFailure::Unreadable);
    }
    match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice(&bytes) {
            Ok(catalog) => CatalogLoadResult::Loaded { catalog },
            Err(_) => recovery_required(path, CatalogLoadFailure::Corrupt),
        },
        Err(error) if error.kind() == ErrorKind::NotFound => CatalogLoadResult::Missing {
            catalog: Catalog::default(),
        },
        Err(_) => recovery_required(path, CatalogLoadFailure::Unreadable),
    }
}

pub(super) fn save(
    catalog: &Catalog,
    path: &Path,
    allow_recovery_overwrite: bool,
) -> Result<CatalogSaveReport> {
    let directory = path
        .parent()
        .context("catalog path has no parent directory")?;
    fs::create_dir_all(directory).context("create catalog directory")?;
    if interrupted_replace_exists(path)? {
        if !allow_recovery_overwrite {
            bail!("catalog recovery must be confirmed before resolving interrupted replacement");
        }
        restore_interrupted_replace(path, |from, to| fs::rename(from, to))?;
    }
    let preserved_catalog_path = preserve_existing_catalog(path, allow_recovery_overwrite)?;
    let bytes = serde_json::to_vec_pretty(catalog).context("serialize catalog")?;
    let temporary_path = unique_sibling(path, "tmp");
    let mut temporary = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary_path)
        .context("create temporary catalog")?;
    let write_result = (|| -> Result<()> {
        temporary.write_all(&bytes).context("write temporary catalog")?;
        temporary.sync_all().context("sync temporary catalog")?;
        drop(temporary);
        replace_file(&temporary_path, path).context("replace catalog")?;
        sync_directory(directory)?;
        Ok(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary_path);
    }
    write_result?;
    Ok(CatalogSaveReport {
        preserved_catalog_path: preserved_catalog_path
            .map(|backup| backup.to_string_lossy().into_owned()),
    })
}

fn recovery_required(path: &Path, reason: CatalogLoadFailure) -> CatalogLoadResult {
    CatalogLoadResult::RecoveryRequired {
        reason,
        catalog_path: path.to_string_lossy().into_owned(),
    }
}

fn preserve_existing_catalog(path: &Path, allow_recovery_overwrite: bool) -> Result<Option<PathBuf>> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error).context("read existing catalog before replacement"),
    };
    if !allow_recovery_overwrite {
        if serde_json::from_slice::<Catalog>(&bytes).is_ok() {
            return Ok(None);
        }
        bail!("catalog recovery must be confirmed before replacing invalid data");
    }
    let backup = unique_sibling(path, "corrupt");
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&backup)
        .context("create corrupt catalog backup")?;
    file.write_all(&bytes).context("preserve corrupt catalog bytes")?;
    file.sync_all().context("sync corrupt catalog backup")?;
    Ok(Some(backup))
}

fn unique_sibling(path: &Path, label: &str) -> PathBuf {
    let id = UNIQUE_FILE_ID.fetch_add(1, Ordering::Relaxed);
    let mut name = path
        .file_name()
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| "catalog.json".into());
    name.push(format!(".{label}.{}.{}", std::process::id(), id));
    path.with_file_name(name)
}

fn replace_backup(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| "catalog.json".into());
    name.push(".replace-backup");
    path.with_file_name(name)
}

#[cfg(windows)]
fn replace_file(temporary_path: &Path, path: &Path) -> Result<()> {
    let backup = replace_backup(path);
    if interrupted_replace_exists(path)? {
        bail!("refusing to replace catalog while a replacement backup is unresolved");
    }
    let staged_previous = if path.exists() {
        fs::rename(path, &backup).context("stage previous catalog")?;
        true
    } else {
        false
    };
    if let Err(error) = fs::rename(temporary_path, path) {
        if staged_previous {
            fs::rename(&backup, path).with_context(|| {
                format!("restore previous catalog after install failed: {error}")
            })?;
        }
        return Err(error).context("install replacement catalog");
    }
    if staged_previous {
        fs::remove_file(backup).context("remove replacement backup")?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn replace_file(temporary_path: &Path, path: &Path) -> Result<()> {
    fs::rename(temporary_path, path).context("atomically install replacement catalog")
}

fn interrupted_replace_exists(path: &Path) -> Result<bool> {
    let backup = replace_backup(path);
    match fs::symlink_metadata(backup) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error).context("inspect replacement backup"),
    }
}

fn restore_interrupted_replace<F>(path: &Path, restore: F) -> Result<()>
where
    F: for<'a, 'b> FnOnce(&'a Path, &'b Path) -> std::io::Result<()>,
{
    if !interrupted_replace_exists(path)? {
        return Ok(());
    }
    match fs::symlink_metadata(path) {
        Ok(_) => bail!("catalog and replacement backup both exist; explicit recovery is required"),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error).context("inspect catalog before interrupted recovery"),
    }
    let backup = replace_backup(path);
    restore(&backup, path).context("restore interrupted catalog replacement")
}

#[cfg(unix)]
fn sync_directory(path: &Path) -> Result<()> {
    File::open(path)
        .and_then(|directory| directory.sync_all())
        .context("sync catalog directory")
}

#[cfg(not(unix))]
fn sync_directory(_path: &Path) -> Result<()> {
    Ok(())
}

#[cfg(test)]
#[path = "storage_tests.rs"]
mod tests;
