//! Native-host runtime adapter for the Files & Git panel (PowerShell / pwsh /
//! cmd panes). Lists/reads via `std::fs` and runs git as a child process. The
//! pure argv/parse/sort logic lives in the parent [`super`] module; this file is
//! the live OS glue (its real exercise is the on-device Windows gate — on this
//! repo's discipline runtime = on-device only, Architecture §4.12).

use std::path::{Path, PathBuf};
use std::process::Command;

use super::{cap_lossy, sort_entries, DirEntry};

/// Lists `cwd` one level deep via `std::fs::read_dir`, directories first. An
/// empty `cwd` falls back to the process working directory (`.`).
pub fn list_dir(cwd: &str) -> anyhow::Result<Vec<DirEntry>> {
    let dir: PathBuf = if cwd.trim().is_empty() {
        PathBuf::from(".")
    } else {
        PathBuf::from(cwd)
    };
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| anyhow::anyhow!("cannot read {}: {e}", dir.display()))?
    {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        // `file_type()` avoids a follow-symlink stat; fall back to is_dir() probe.
        let is_dir = entry
            .file_type()
            .map(|t| t.is_dir())
            .unwrap_or_else(|_| entry.path().is_dir());
        let size = entry.metadata().ok().map(|m| m.len());
        entries.push(DirEntry { name, is_dir, size });
    }
    sort_entries(&mut entries);
    Ok(entries)
}

/// Reads up to `cap` bytes of `path` (resolved against `cwd` when relative) and
/// returns it UTF-8-lossy. Reads the whole file then truncates; a 512 KB cap on a
/// pathological multi-GB file still buffers it once, which is acceptable for the
/// viewer's interactive use (matches the SFTP read's bounded-prefix contract).
pub fn read_file(path: &str, cwd: &str, cap: usize) -> anyhow::Result<String> {
    let resolved = resolve(path, cwd);
    let bytes = std::fs::read(&resolved)
        .map_err(|e| anyhow::anyhow!("cannot read {}: {e}", resolved.display()))?;
    Ok(cap_lossy(&bytes, cap))
}

/// Runs `git <args>` as a child process, capturing stdout+stderr merged (so a
/// "fatal: not a git repository" surfaces in the returned string, exactly like
/// the SSH path's folded `2>&1`). Returns `Ok` even on a non-zero exit — only a
/// spawn failure (git not installed / not on PATH) is an `Err`.
pub fn git(args: &[String], cap: usize) -> anyhow::Result<String> {
    let mut cmd = Command::new("git");
    cmd.args(args);
    super::suppress_console(&mut cmd); // no console flash on Windows
    let output = cmd
        .output()
        .map_err(|e| anyhow::anyhow!("git not found on PATH ({e})"))?;
    let mut merged = output.stdout;
    merged.extend_from_slice(&output.stderr);
    Ok(cap_lossy(&merged, cap))
}

/// Resolves a user/browser path against `cwd`: an absolute path is used verbatim;
/// a relative one is joined onto `cwd` (or used as-is when `cwd` is empty).
fn resolve(path: &str, cwd: &str) -> PathBuf {
    let p = Path::new(path);
    if p.is_absolute() || cwd.trim().is_empty() {
        p.to_path_buf()
    } else {
        Path::new(cwd).join(p)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_dir_reads_a_real_temp_dir_sorted() {
        let base = std::env::temp_dir().join(format!("mvp-fsops-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("zsub")).unwrap();
        std::fs::create_dir_all(base.join("Asub")).unwrap();
        std::fs::write(base.join("readme.txt"), b"hello").unwrap();

        let entries = list_dir(base.to_str().unwrap()).unwrap();
        let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        // Dirs first (case-insensitive alpha), then files.
        assert_eq!(names, vec!["Asub", "zsub", "readme.txt"]);
        assert!(entries[0].is_dir && entries[1].is_dir && !entries[2].is_dir);
        assert_eq!(entries[2].size, Some(5));

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn read_file_caps_and_resolves_relative() {
        let base = std::env::temp_dir().join(format!("mvp-fsops-read-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&base).unwrap();
        std::fs::write(base.join("f.txt"), b"abcdefghij").unwrap();

        let whole = read_file("f.txt", base.to_str().unwrap(), 1000).unwrap();
        assert_eq!(whole, "abcdefghij");
        let capped = read_file("f.txt", base.to_str().unwrap(), 4).unwrap();
        assert_eq!(capped, "abcd");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn list_dir_errors_on_missing_directory() {
        let missing = std::env::temp_dir().join("mvp-fsops-does-not-exist-xyz");
        assert!(list_dir(missing.to_str().unwrap()).is_err());
    }
}
