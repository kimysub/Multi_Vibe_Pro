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
///
/// `cwd` is the optional working directory. Only WSL needs it here: `wsl.exe`
/// ignores the process cwd that `LocalSession` sets, so the dir must be passed
/// as `--cd <dir>` args (see [`wsl_cd_args`]). PowerShell/pwsh/cmd honour the
/// process cwd, so `cwd` is intentionally not threaded into their arms.
pub fn resolve_windows_shell(
    requested: Option<ShellKind>,
    present: impl Fn(&str) -> bool,
    comspec: Option<&str>,
    cwd: Option<&str>,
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
        Some(ShellKind::Wsl) => ShellChoice {
            program: "wsl.exe".to_string(),
            args: wsl_cd_args(cwd),
        },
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

/// `wsl.exe --cd <dir>` args for a non-empty dir; empty/whitespace → no args
/// (WSL starts in the Linux $HOME). The dir is ONE argv element (not a shell
/// line), so a dir with spaces/metacharacters is safe — no shell-injection
/// surface. `wsl.exe --cd` accepts both Linux and Windows paths; pass verbatim.
fn wsl_cd_args(cwd: Option<&str>) -> Vec<String> {
    match cwd {
        Some(dir) if !dir.trim().is_empty() => vec!["--cd".to_string(), dir.to_string()],
        _ => vec![],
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
        let choice = resolve_windows_shell(None, |e| e.starts_with("pwsh"), Some("C:\\cmd.exe"), None);
        assert_eq!(choice.program, "pwsh.exe");
        assert!(choice.args.is_empty());
    }

    #[test]
    fn falls_back_to_powershell_when_no_pwsh() {
        let present = |e: &str| e.starts_with("powershell");
        let choice = resolve_windows_shell(None, present, Some("C:\\cmd.exe"), None);
        assert_eq!(choice.program, "powershell.exe");
    }

    #[test]
    fn falls_back_to_comspec_when_no_powershell() {
        let choice = resolve_windows_shell(None, never, Some("C:\\Windows\\System32\\cmd.exe"), None);
        assert_eq!(choice.program, "C:\\Windows\\System32\\cmd.exe");
    }

    #[test]
    fn falls_back_to_cmd_exe_when_no_comspec() {
        let choice = resolve_windows_shell(None, never, None, None);
        assert_eq!(choice.program, "cmd.exe");
    }

    #[test]
    fn explicit_request_always_wins() {
        // pwsh is "present" but Cmd was explicitly requested.
        let always = |_: &str| true;
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Cmd), always, Some("X"), None).program,
            "X"
        );
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::PowerShell), always, None, None).program,
            "powershell.exe"
        );
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Pwsh), never, None, None).program,
            "pwsh.exe"
        );
    }

    #[test]
    fn wsl_only_when_requested() {
        // Auto-resolution never picks WSL even if wsl.exe is present.
        let only_wsl = |e: &str| e.starts_with("wsl");
        assert_eq!(resolve_windows_shell(None, only_wsl, None, None).program, "cmd.exe");
        // ...but an explicit request does.
        assert_eq!(
            resolve_windows_shell(Some(ShellKind::Wsl), never, None, None).program,
            "wsl.exe"
        );
    }

    #[test]
    fn wsl_with_cwd_emits_cd_arg() {
        // WSL ignores the process cwd, so a non-empty dir must be threaded in as
        // `--cd <dir>` args (the actual local-session WSL working-dir fix).
        let choice = resolve_windows_shell(
            Some(ShellKind::Wsl),
            never,
            None,
            Some("/home/me/proj"),
        );
        assert_eq!(choice.program, "wsl.exe");
        assert_eq!(choice.args, vec!["--cd".to_string(), "/home/me/proj".to_string()]);
    }

    #[test]
    fn wsl_without_cwd_has_no_args() {
        // None and empty-string both mean "no --cd" (WSL starts in Linux $HOME).
        let none = resolve_windows_shell(Some(ShellKind::Wsl), never, None, None);
        assert!(none.args.is_empty());
        let empty = resolve_windows_shell(Some(ShellKind::Wsl), never, None, Some(""));
        assert!(empty.args.is_empty());
    }

    #[test]
    fn wsl_cwd_arg_is_literal() {
        // The dir is passed verbatim as ONE argv element — a space in the path is
        // not split or quoted (CommandBuilder builds argv, not a shell line).
        let choice = resolve_windows_shell(
            Some(ShellKind::Wsl),
            never,
            None,
            Some("/home/me/my proj"),
        );
        assert_eq!(
            choice.args,
            vec!["--cd".to_string(), "/home/me/my proj".to_string()]
        );
    }

    #[test]
    fn non_wsl_ignores_cwd_arg() {
        // pwsh/powershell/cmd honour the process cwd; a cwd here must NOT become
        // shell args (only WSL needs `--cd`).
        let pwsh = resolve_windows_shell(Some(ShellKind::Pwsh), never, None, Some("/x"));
        assert!(pwsh.args.is_empty());
        let cmd = resolve_windows_shell(Some(ShellKind::Cmd), never, Some("X"), Some("/x"));
        assert!(cmd.args.is_empty());
    }

    #[test]
    fn pwsh_resolves_via_bare_name_alias() {
        // PATH lists `pwsh` without the `.exe` extension — the alias probe must
        // still resolve to pwsh.exe (not fall through to powershell/cmd).
        let only_bare_pwsh = |e: &str| e == "pwsh";
        assert_eq!(
            resolve_windows_shell(None, only_bare_pwsh, None, None).program,
            "pwsh.exe"
        );
    }

    #[test]
    fn powershell_resolves_via_bare_name_alias() {
        let only_bare_powershell = |e: &str| e == "powershell";
        assert_eq!(
            resolve_windows_shell(None, only_bare_powershell, None, None).program,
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
            resolve_windows_shell(parse_shell_kind(Some("pwsh")), never, None, None).program,
            "pwsh.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("powershell")), never, None, None).program,
            "powershell.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("wsl")), never, None, None).program,
            "wsl.exe"
        );
        assert_eq!(
            resolve_windows_shell(parse_shell_kind(Some("cmd")), never, Some("X"), None).program,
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
        let dir = std::env::temp_dir().join(format!("mvp-shell-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("mvp_fake_tool");
        std::fs::write(&exe, b"#!/bin/sh\n").unwrap();
        // A Windows temp dir starts with a drive letter, whose colon would
        // split the entry in half under the POSIX separator. Assemble the PATH
        // with the separator the lookup is actually told to use.
        let windows_sep = cfg!(windows);
        let sep = if windows_sep { ';' } else { ':' };
        let absent = if windows_sep { "Z:\\nonexistent-dir-xyz" } else { "/nonexistent-dir-xyz" };
        let path = format!("{absent}{sep}{}", dir.display());

        assert!(exe_in_path_string("mvp_fake_tool", Some(&path), windows_sep));
        assert!(!exe_in_path_string("definitely_absent_tool", Some(&path), windows_sep));
        assert!(!exe_in_path_string("mvp_fake_tool", None, windows_sep));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
