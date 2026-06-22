//! W2: local Windows shell selection, ConPTY availability, and env policy —
//! PURE, OS-independent decision logic (unit-tested on any host).
//!
//! The LIVE ConPTY runtime (actual pwsh spawn, `ResizePseudoConsole` repaint
//! quirk, slave-then-master teardown) is an on-device/Windows manual gate per
//! the project's "runtime = on-device only" discipline (Architecture §4.12).
//! This module is only the decision layer those runtime paths consult.

/// Which local shell to launch on Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    /// PowerShell 7+ (`pwsh.exe`) — preferred when present.
    Pwsh,
    /// Windows PowerShell (`powershell.exe`) — always present on modern Windows.
    PowerShell,
    /// `%COMSPEC%` / `cmd.exe`.
    Cmd,
    /// `wsl.exe` — **opt-in only**, never the automatic default.
    Wsl,
}

/// Maps a frontend-supplied local shell tag to a [`ShellKind`]. The tags mirror
/// the catalog `Project::shell` field / spawn `shell` option:
/// `"powershell"`/`"pwsh"` → the two PowerShell flavours, `"wsl"` → WSL,
/// `"cmd"` → cmd. An unknown/absent tag yields `None`, meaning "use the host
/// default" (`default_shell`). Case-insensitive so the frontend needn't normalise.
pub fn parse_shell_kind(tag: Option<&str>) -> Option<ShellKind> {
    match tag?.trim().to_ascii_lowercase().as_str() {
        "pwsh" => Some(ShellKind::Pwsh),
        "powershell" => Some(ShellKind::PowerShell),
        "cmd" => Some(ShellKind::Cmd),
        "wsl" => Some(ShellKind::Wsl),
        _ => None,
    }
}

/// A resolved shell: the program to launch plus any leading args.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellChoice {
    pub program: String,
    pub args: Vec<String>,
}

/// Minimum Windows build that ships ConPTY (Windows 10 1809 / Server 2019).
pub const CONPTY_MIN_BUILD: u32 = 17763;

/// ConPTY (`CreatePseudoConsole`) exists only on Windows build >= 17763. There
/// is no `fork()` fallback on Windows, so an older build must fail honestly.
pub fn conpty_available(build: u32) -> bool {
    build >= CONPTY_MIN_BUILD
}

/// Env vars a Windows child shell needs to function — stripping them breaks the
/// shell (PowerShell without `SystemRoot` fails `0x8009001d`; `cmd` needs
/// `COMSPEC`). `LocalSession` passes the FULL parent env; this list documents
/// the policy and guards against a future strip-everything regression.
pub fn essential_windows_env_keys() -> &'static [&'static str] {
    &["SystemRoot", "COMSPEC", "PATH", "USERPROFILE", "TEMP"]
}

/// Resolves the Windows shell program. An explicit `requested` kind always wins;
/// otherwise prefer `pwsh.exe` -> `powershell.exe` -> `%COMSPEC%`/`cmd.exe`. WSL
/// is selected ONLY when explicitly requested.
///
/// `present(exe)` reports whether an executable is found on PATH (injected so
/// the decision is pure and unit-testable). `comspec` is `%COMSPEC%` if set.
pub fn resolve_windows_shell(
    requested: Option<ShellKind>,
    present: impl Fn(&str) -> bool,
    comspec: Option<&str>,
) -> ShellChoice {
    let cmd_choice = || ShellChoice {
        program: comspec.unwrap_or("cmd.exe").to_string(),
        args: vec![],
    };
    let bare = |program: &str| ShellChoice {
        program: program.to_string(),
        args: vec![],
    };
    match requested {
        Some(ShellKind::Pwsh) => bare("pwsh.exe"),
        Some(ShellKind::PowerShell) => bare("powershell.exe"),
        Some(ShellKind::Cmd) => cmd_choice(),
        Some(ShellKind::Wsl) => bare("wsl.exe"),
        None => {
            if present("pwsh.exe") || present("pwsh") {
                bare("pwsh.exe")
            } else if present("powershell.exe") || present("powershell") {
                bare("powershell.exe")
            } else {
                cmd_choice()
            }
        }
    }
}

/// Whether `name` is found on the process PATH (OS-agnostic; the runtime glue
/// for `resolve_windows_shell`'s `present`).
pub fn exe_on_path(name: &str) -> bool {
    exe_in_path_string(name, std::env::var("PATH").ok().as_deref(), cfg!(windows))
}

/// Pure core of `exe_on_path`: is `name` a file in any non-empty dir of `path`?
/// `windows_sep` picks `;` vs `:` as the PATH separator.
fn exe_in_path_string(name: &str, path: Option<&str>, windows_sep: bool) -> bool {
    let Some(path) = path else { return false };
    let sep = if windows_sep { ';' } else { ':' };
    path.split(sep)
        .filter(|dir| !dir.is_empty())
        .any(|dir| std::path::Path::new(dir).join(name).is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn never(_: &str) -> bool {
        false
    }

    #[test]
    fn prefers_pwsh_when_present() {
        let choice = resolve_windows_shell(None, |e| e.starts_with("pwsh"), Some("C:\\cmd.exe"));
        assert_eq!(choice.program, "pwsh.exe");
        assert!(choice.args.is_empty());
    }

    #[test]
    fn falls_back_to_powershell_when_no_pwsh() {
        let present = |e: &str| e.starts_with("powershell");
        let choice = resolve_windows_shell(None, present, Some("C:\\cmd.exe"));
        assert_eq!(choice.program, "powershell.exe");
    }

    #[test]
    fn falls_back_to_comspec_when_no_powershell() {
        let choice = resolve_windows_shell(None, never, Some("C:\\Windows\\System32\\cmd.exe"));
        assert_eq!(choice.program, "C:\\Windows\\System32\\cmd.exe");
    }

    #[test]
    fn falls_back_to_cmd_exe_when_no_comspec() {
        let choice = resolve_windows_shell(None, never, None);
        assert_eq!(choice.program, "cmd.exe");
    }

    #[test]
    fn explicit_request_always_wins() {
        // pwsh is "present" but Cmd was explicitly requested.
        let always = |_: &str| true;
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Cmd), always, Some("X")).program,
            "X"
        );
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::PowerShell), always, None).program,
            "powershell.exe"
        );
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Pwsh), never, None).program,
            "pwsh.exe"
        );
    }

    #[test]
    fn wsl_only_when_requested() {
        // Auto-resolution never picks WSL even if wsl.exe is present.
        let only_wsl = |e: &str| e.starts_with("wsl");
        assert_eq!(resolve_windows_shell(None, only_wsl, None).program, "cmd.exe");
        // ...but an explicit request does.
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Wsl), never, None).program,
            "wsl.exe"
        );
    }

    #[test]
    fn pwsh_resolves_via_bare_name_alias() {
        // PATH lists `pwsh` without the `.exe` extension — the alias probe must
        // still resolve to pwsh.exe (not fall through to powershell/cmd).
        let only_bare_pwsh = |e: &str| e == "pwsh";
        assert_eq!(
            resolve_windows_shell(None, only_bare_pwsh, None).program,
            "pwsh.exe"
        );
    }

    #[test]
    fn powershell_resolves_via_bare_name_alias() {
        let only_bare_powershell = |e: &str| e == "powershell";
        assert_eq!(
            resolve_windows_shell(None, only_bare_powershell, None).program,
            "powershell.exe"
        );
    }

    #[test]
    fn parse_shell_kind_maps_known_tags_case_insensitively() {
        assert_eq!(parse_shell_kind(Some("pwsh")), Some(ShellKind::Pwsh));
        assert_eq!(parse_shell_kind(Some("PowerShell")), Some(ShellKind::PowerShell));
        assert_eq!(parse_shell_kind(Some("  WSL  ")), Some(ShellKind::Wsl));
        assert_eq!(parse_shell_kind(Some("cmd")), Some(ShellKind::Cmd));
        // Unknown / empty / absent → None (caller falls back to default_shell).
        assert_eq!(parse_shell_kind(Some("bash")), None);
        assert_eq!(parse_shell_kind(Some("")), None);
        assert_eq!(parse_shell_kind(None), None);
    }

    #[test]
    fn requested_kind_resolves_to_named_program() {
        // The spawn path feeds parse_shell_kind's result into resolve_windows_shell;
        // confirm each named kind maps to its program (independent of host PATH).
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("pwsh")), never, None).program,
            "pwsh.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("powershell")), never, None).program,
            "powershell.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("wsl")), never, None).program,
            "wsl.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("cmd")), never, Some("X")).program,
            "X"
        );
    }

    #[test]
    fn conpty_gate_boundaries() {
        assert!(!conpty_available(17762)); // pre-1809
        assert!(conpty_available(17763)); // Windows 10 1809
        assert!(conpty_available(22631)); // Windows 11 23H2
        assert!(!conpty_available(10240)); // Windows 10 1507
    }

    #[test]
    fn essential_env_keys_include_systemroot_and_comspec() {
        let keys = essential_windows_env_keys();
        for required in ["SystemRoot", "COMSPEC", "PATH"] {
            assert!(keys.contains(&required), "missing essential env key {required}");
        }
    }

    #[test]
    fn exe_in_path_string_finds_and_misses() {
        // Create a fake executable in a temp dir and search a constructed PATH.
        let dir = std::env::temp_dir().join(format!("mvp-shell-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("mvp_fake_tool");
        std::fs::write(&exe, b"#!/bin/sh\n").unwrap();
        let path = format!("/nonexistent-dir-xyz:{}", dir.display());

        assert!(exe_in_path_string("mvp_fake_tool", Some(&path), false));
        assert!(!exe_in_path_string("definitely_absent_tool", Some(&path), false));
        assert!(!exe_in_path_string("mvp_fake_tool", None, false));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
