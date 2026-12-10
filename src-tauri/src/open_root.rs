//! "Open in Explorer" / "Open in VS Code" for a LOCAL project's root folder.
//!
//! Every launch is argv-based (no shell line is built from the root path), so a
//! root with spaces or shell metacharacters cannot inject a command. The WSL
//! route passes the root as the separate `--cd <dir>` argument and runs a FIXED
//! command (`explorer.exe .` / `code .`) inside the distro.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use crate::session::shell::{parse_shell_kind, ShellKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Explorer,
    VsCode,
}

/// Where the root lives, decided purely from the configured strings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RootRoute {
    /// A host-OS directory (Windows drive/UNC path, or a Unix absolute path).
    Host(String),
    /// A Linux path inside the default WSL distro (`~` = Linux home).
    Wsl(String),
}

fn is_windows_absolute(path: &str) -> bool {
    let p = path.replace('/', "\\");
    let b = p.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && b[2] == b'\\')
        || (p.starts_with("\\\\") && !p.starts_with("\\\\?\\") && !p.starts_with("\\\\.\\"))
}

/// Pure routing decision. `home` is the host home dir used for an empty root
/// on a non-WSL shell.
pub fn route(root: &str, shell: &str, windows: bool, home: Option<&str>) -> Result<RootRoute, String> {
    let root = root.trim();
    if root.contains('\0') {
        return Err("The project root path is invalid.".into());
    }
    let wsl = windows && parse_shell_kind(Some(shell)) == Some(ShellKind::Wsl);
    if windows && is_windows_absolute(root) {
        return Ok(RootRoute::Host(root.replace('/', "\\")));
    }
    if wsl {
        // Empty → Linux home, the same place a WSL pane starts in.
        let dir = if root.is_empty() { "~" } else { root };
        if !(dir.starts_with('/') || dir == "~" || dir.starts_with("~/")) {
            return Err(format!("“{dir}” is not an absolute WSL path."));
        }
        return Ok(RootRoute::Wsl(dir.to_string()));
    }
    if root.is_empty() {
        return home
            .filter(|h| !h.is_empty())
            .map(|h| RootRoute::Host(h.to_string()))
            .ok_or_else(|| "This project has no root folder set.".into());
    }
    if !windows && root.starts_with('/') {
        return Ok(RootRoute::Host(root.to_string()));
    }
    Err(format!("“{root}” is not an absolute folder path. Set the project root in Edit…"))
}

#[tauri::command]
pub async fn open_project_root(target: String, root: String, shell: String) -> Result<(), String> {
    let target = match target.as_str() {
        "explorer" => Target::Explorer,
        "vscode" => Target::VsCode,
        other => return Err(format!("Unknown open target “{other}”.")),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let home = home_dir();
        let route = route(&root, &shell, cfg!(windows), home.as_deref())?;
        launch(target, &route)
    })
    .await
    .map_err(|e| format!("Open failed: {e}"))?
}

fn home_dir() -> Option<String> {
    let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var(key).ok()
}

fn launch(target: Target, route: &RootRoute) -> Result<(), String> {
    match route {
        RootRoute::Host(dir) => {
            if !Path::new(dir).is_dir() {
                return Err(format!("Folder not found: {dir}"));
            }
            match target {
                Target::Explorer => spawn_detached(file_manager_command(dir)),
                Target::VsCode => {
                    let code = find_vscode_cli().ok_or_else(|| {
                        "VS Code was not found. Install it, or make sure the `code` command is on PATH.".to_string()
                    })?;
                    let mut cmd = Command::new(code);
                    cmd.arg(dir);
                    spawn_detached(cmd)
                }
            }
        }
        RootRoute::Wsl(dir) => {
            let mut cmd = Command::new("wsl.exe");
            cmd.args(["--exec", "sh", "-c", wsl_script(target), "sh", dir.as_str()]);
            crate::fsops::suppress_console(&mut cmd);
            let mut child = cmd.spawn().map_err(|e| format!("Could not start WSL: {e}"))?;
            // Wait briefly for a fast failure (missing folder / missing `code`).
            // A first `code .` may install the VS Code server and take longer;
            // past the deadline the launch is treated as started.
            let deadline = Instant::now() + Duration::from_secs(8);
            while Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(status)) => {
                        return match status.code() {
                            Some(0) => Ok(()),
                            Some(3) => Err(format!("Folder not found in WSL: {dir}")),
                            _ => Err(match target {
                                Target::VsCode => "VS Code could not be started from WSL. Check that `code` works inside WSL.".to_string(),
                                Target::Explorer => "Explorer could not be started from WSL.".to_string(),
                            }),
                        };
                    }
                    Ok(None) => std::thread::sleep(Duration::from_millis(100)),
                    Err(e) => return Err(format!("WSL launch failed: {e}")),
                }
            }
            Ok(())
        }
    }
}

/// Fixed `sh -c` script; the folder arrives as `$1` (never spliced into the
/// script). `~` / `~/…` expand to the Linux home. Exit 3 = folder missing.
/// `explorer.exe` exits 1 even on success, so its status is ignored.
fn wsl_script(target: Target) -> &'static str {
    match target {
        Target::Explorer => concat!(
            r#"d="$1"; case "$d" in "~") d="$HOME";; "~/"*) d="$HOME/${d#\~/}";; esac; "#,
            r#"cd -- "$d" 2>/dev/null || exit 3; explorer.exe . ; exit 0"#
        ),
        Target::VsCode => concat!(
            r#"d="$1"; case "$d" in "~") d="$HOME";; "~/"*) d="$HOME/${d#\~/}";; esac; "#,
            r#"cd -- "$d" 2>/dev/null || exit 3; exec code ."#
        ),
    }
}

fn file_manager_command(dir: &str) -> Command {
    let program = if cfg!(windows) {
        "explorer.exe"
    } else if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut cmd = Command::new(program);
    cmd.arg(dir);
    cmd
}

fn spawn_detached(mut cmd: Command) -> Result<(), String> {
    crate::fsops::suppress_console(&mut cmd);
    cmd.spawn().map(|_| ()).map_err(|e| format!("Launch failed: {e}"))
}

/// The VS Code CLI: `code(.cmd)` on PATH, else the standard install dirs.
fn find_vscode_cli() -> Option<PathBuf> {
    let name = if cfg!(windows) { "code.cmd" } else { "code" };
    let sep = if cfg!(windows) { ';' } else { ':' };
    if let Ok(path) = std::env::var("PATH") {
        for dir in path.split(sep).filter(|d| !d.is_empty()) {
            let candidate = Path::new(dir).join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    let mut fallbacks: Vec<PathBuf> = Vec::new();
    if cfg!(windows) {
        for (var, rel) in [
            ("LOCALAPPDATA", "Programs\\Microsoft VS Code\\bin\\code.cmd"),
            ("ProgramFiles", "Microsoft VS Code\\bin\\code.cmd"),
        ] {
            if let Ok(base) = std::env::var(var) {
                fallbacks.push(Path::new(&base).join(rel));
            }
        }
    } else if cfg!(target_os = "macos") {
        fallbacks.push(PathBuf::from(
            "/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code",
        ));
    }
    fallbacks.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_drive_and_unc_roots_route_to_host_regardless_of_shell() {
        assert_eq!(route("D:/repos/x", "pwsh", true, None), Ok(RootRoute::Host("D:\\repos\\x".into())));
        assert_eq!(route("D:\\a b", "wsl", true, None), Ok(RootRoute::Host("D:\\a b".into())));
        assert_eq!(
            route("\\\\wsl.localhost\\Ubuntu\\home\\u", "wsl", true, None),
            Ok(RootRoute::Host("\\\\wsl.localhost\\Ubuntu\\home\\u".into()))
        );
    }

    #[test]
    fn wsl_linux_roots_route_into_wsl_and_empty_means_home() {
        assert_eq!(route("/home/u/p", "wsl", true, None), Ok(RootRoute::Wsl("/home/u/p".into())));
        assert_eq!(route("", "WSL", true, None), Ok(RootRoute::Wsl("~".into())));
        assert_eq!(route("~/p", "wsl", true, None), Ok(RootRoute::Wsl("~/p".into())));
        assert!(route("relative/p", "wsl", true, None).is_err());
    }

    #[test]
    fn empty_root_on_windows_shell_uses_home_and_relative_is_rejected() {
        assert_eq!(route("", "pwsh", true, Some("C:\\Users\\u")), Ok(RootRoute::Host("C:\\Users\\u".into())));
        assert!(route("", "cmd", true, None).is_err());
        assert!(route("repos\\x", "pwsh", true, None).is_err());
        assert!(route("/home/u", "pwsh", true, None).is_err());
        assert!(route("\\\\?\\C:\\x", "pwsh", true, None).is_err());
    }

    #[test]
    fn unix_hosts_accept_absolute_paths_only() {
        assert_eq!(route("/Users/u/p", "", false, None), Ok(RootRoute::Host("/Users/u/p".into())));
        assert_eq!(route("", "", false, Some("/Users/u")), Ok(RootRoute::Host("/Users/u".into())));
        assert!(route("p", "", false, None).is_err());
        assert!(route("a\0b", "", false, None).is_err());
    }
}
