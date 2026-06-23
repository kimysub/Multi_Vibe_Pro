//! Cross-platform file + git operations for the Files & Git panel.
//!
//! The panel must work for the focused pane regardless of transport:
//!   - **local native** (PowerShell / pwsh / cmd) → [`local`] (`std::fs` +
//!     `std::process::Command`),
//!   - **WSL** (default distro) → [`wsl`] (`wsl.exe -- <prog> …`),
//!   - **SSH** (remote) → the existing `remote::{git,command_runner}` path,
//!     driven from `commands.rs`.
//!
//! This module owns the PURE, OS-independent decision layer the three runtimes
//! share — argv/command-string builders, the `ls -Ap1` parser, and the directory
//! ordering — so they are unit-tested directly (the live `Command`/`wsl.exe`/SSH
//! exec is the on-device gate, Architecture §4.12). The `git -C <cwd>` form is
//! used everywhere instead of a `cd … &&` shell prefix because it is the one
//! invocation that works as bare argv on Windows AND inside a POSIX shell.

pub mod local;
pub mod wsl;

use serde::Serialize;

/// One directory entry returned to the frontend Files browser. `size` is `None`
/// for the `ls`-backed listers (WSL/SSH); the native lister fills it in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct DirEntry {
    pub name: String,
    pub is_dir: bool,
    pub size: Option<u64>,
}

/// Output size cap (bytes) for a git/list command, matching the SSH viewer's
/// 200 KB cap (`remote::git::OUTPUT_CAP_BYTES`). Guards the IPC channel + frontend
/// against an enormous diff/status/listing.
pub const OUTPUT_CAP_BYTES: usize = 200_000;

/// Hard cap on a single file read (512 KB), matching `commands::READ_FILE_CAP_BYTES`.
pub const READ_FILE_CAP_BYTES: usize = 512 * 1024;

/// Args (after the `git` program) for `git -C <cwd> --no-pager status
/// --porcelain=v2 --branch`. `-C <cwd>` runs git as if launched from `cwd`
/// (and walks up to the repo root), so no shell `cd` is needed — the same argv
/// works as a bare process (local), through `wsl.exe --`, or in a remote shell.
/// `--no-pager` is the pager-defeat (git over a PTY would otherwise launch `less`).
pub fn git_status_args(cwd: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "--no-pager".into(),
        "status".into(),
        "--porcelain=v2".into(),
        "--branch".into(),
    ]
}

/// Args for `git -C <cwd> -c color.ui=false --no-pager diff [-- <path>]`.
/// `color.ui=false` strips ANSI so the diff is plain text; an optional `path`
/// scopes the diff to one file (passed as a separate argv element after `--`, so
/// it is never re-split or shell-expanded).
pub fn git_diff_args(cwd: &str, path: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "-C".into(),
        cwd.into(),
        "-c".into(),
        "color.ui=false".into(),
        "--no-pager".into(),
        "diff".into(),
    ];
    if let Some(p) = path {
        args.push("--".into());
        args.push(p.into());
    }
    args
}

/// Args (after the `ls` program) for a one-level, name-only listing: `ls -Ap1
/// --color=never [-- <dir>]`. `-A` lists dotfiles (but not `.`/`..`), `-p`
/// appends `/` to directory names (our type signal), `-1` forces one-per-line,
/// `--color=never` keeps the output free of ANSI. An empty `dir` lists the
/// process/login cwd (the WSL/SSH home), so the `-- <dir>` tail is omitted.
pub fn ls_argv(dir: &str) -> Vec<String> {
    let mut args = vec![
        "ls".into(),
        "-Ap1".into(),
        "--color=never".into(),
    ];
    if !dir.trim().is_empty() {
        args.push("--".into());
        args.push(dir.into());
    }
    args
}

/// SSH shell command for the same listing, with pager-irrelevant safety: stderr
/// folded in (`2>&1`, so "No such file" surfaces in the output) and `head -c`
/// capping. `dir` is single-quoted against injection; empty `dir` lists home.
pub fn ssh_ls_command(dir: &str, cap: usize) -> String {
    let target = if dir.trim().is_empty() {
        String::new()
    } else {
        format!(" -- {}", shell_single_quoted(dir))
    };
    format!("LANG=C ls -Ap1 --color=never{target} 2>&1 | head -c {cap}")
}

/// Single-quotes a value for safe inclusion in a POSIX shell command (a `'` is
/// closed, escaped, reopened: `'\''`). Identical to `remote::git`'s quoting.
pub fn shell_single_quoted(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// Parses `ls -Ap1` output into [`DirEntry`]s. A trailing `/` marks a directory
/// (from `-p`); any other trailing classifier (`* @ = | >` — present only if a
/// caller adds `-F`) is stripped and the entry is treated as a file. Blank lines
/// are skipped. `size` is always `None` (a names-only listing).
pub fn parse_ls_ap1(output: &str) -> Vec<DirEntry> {
    let mut out = Vec::new();
    for line in output.lines() {
        // Skip blank / whitespace-only lines, but classify the ORIGINAL line so a
        // (legal, rare) filename with a trailing space is not corrupted.
        if line.trim().is_empty() {
            continue;
        }
        if let Some(name) = line.strip_suffix('/') {
            if name.is_empty() {
                continue;
            }
            out.push(DirEntry {
                name: name.to_string(),
                is_dir: true,
                size: None,
            });
        } else {
            // Strip a non-dir classifier char if one slipped in (`-F` mode).
            let name = line.trim_end_matches(['*', '@', '=', '|', '>']);
            if name.is_empty() {
                continue;
            }
            out.push(DirEntry {
                name: name.to_string(),
                is_dir: false,
                size: None,
            });
        }
    }
    out
}

/// Stable display ordering: directories before files, each group sorted
/// case-insensitively by name (ties broken by the original case for determinism).
pub fn sort_entries(entries: &mut [DirEntry]) {
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir) // dirs (true) first
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
}

/// Truncates `bytes` to at most `cap` and returns a UTF-8-lossy string with `\r`
/// stripped — the shared tail of the local/wsl git+read capture paths (mirrors
/// `RemoteCommandRunner`'s CR-strip and the SSH read cap).
pub fn cap_lossy(bytes: &[u8], cap: usize) -> String {
    let end = bytes.len().min(cap);
    String::from_utf8_lossy(&bytes[..end]).replace('\r', "")
}

/// Suppresses the console window Windows would otherwise flash for a child
/// console program. The Tauri app runs in the GUI subsystem, so spawning a
/// console-subsystem child (`git.exe` / `wsl.exe`) makes Windows allocate a fresh
/// console for it — the user sees a window blink open/closed on EVERY Files/Git
/// action. The `CREATE_NO_WINDOW` (0x08000000) creation flag stops that. No-op off
/// Windows, where there is no such console-allocation behavior.
#[cfg(windows)]
pub fn suppress_console(cmd: &mut std::process::Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn suppress_console(_cmd: &mut std::process::Command) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_status_args_are_porcelain_v2_branch_with_no_pager_and_dash_c() {
        assert_eq!(
            git_status_args("/srv/app"),
            vec![
                "-C",
                "/srv/app",
                "--no-pager",
                "status",
                "--porcelain=v2",
                "--branch"
            ]
        );
    }

    #[test]
    fn git_diff_args_scope_to_a_path_only_when_given() {
        let whole = git_diff_args("/repo", None);
        assert!(whole.iter().any(|a| a == "diff"));
        assert!(!whole.iter().any(|a| a == "--"));

        let scoped = git_diff_args("/repo", Some("src/main.rs"));
        let tail = &scoped[scoped.len() - 2..];
        assert_eq!(tail, ["--", "src/main.rs"]);
        // color is disabled for plain-text parsing.
        assert!(scoped.iter().any(|a| a == "color.ui=false"));
    }

    #[test]
    fn ls_argv_appends_dir_only_when_non_empty() {
        assert_eq!(
            ls_argv("/home/me/proj"),
            vec!["ls", "-Ap1", "--color=never", "--", "/home/me/proj"]
        );
        assert_eq!(ls_argv("   "), vec!["ls", "-Ap1", "--color=never"]);
        assert_eq!(ls_argv(""), vec!["ls", "-Ap1", "--color=never"]);
    }

    #[test]
    fn ssh_ls_command_quotes_dir_folds_stderr_and_caps() {
        let cmd = ssh_ls_command("/srv/app", OUTPUT_CAP_BYTES);
        assert!(cmd.contains("ls -Ap1 --color=never -- '/srv/app'"));
        assert!(cmd.contains("2>&1"));
        assert!(cmd.ends_with(&format!("| head -c {OUTPUT_CAP_BYTES}")));

        // Empty dir → list home (no `-- <dir>` tail).
        let home = ssh_ls_command("", OUTPUT_CAP_BYTES);
        assert!(!home.contains(" -- "));
    }

    #[test]
    fn ssh_ls_command_neutralizes_injection() {
        let cmd = ssh_ls_command("a'b; rm -rf ~", OUTPUT_CAP_BYTES);
        assert!(cmd.contains("-- 'a'\\''b; rm -rf ~'"));
        assert!(!cmd.contains("&& rm -rf"));
    }

    #[test]
    fn parse_ls_ap1_classifies_dirs_and_files() {
        let out = parse_ls_ap1("src/\nREADME.md\n.gitignore\ntests/\n\nbuild.sh*\n");
        assert_eq!(
            out,
            vec![
                DirEntry { name: "src".into(), is_dir: true, size: None },
                DirEntry { name: "README.md".into(), is_dir: false, size: None },
                DirEntry { name: ".gitignore".into(), is_dir: false, size: None },
                DirEntry { name: "tests".into(), is_dir: true, size: None },
                DirEntry { name: "build.sh".into(), is_dir: false, size: None },
            ]
        );
    }

    #[test]
    fn parse_ls_ap1_skips_blank_and_whitespace_lines() {
        assert!(parse_ls_ap1("\n\n").is_empty());
        assert!(parse_ls_ap1("   \n\t\n").is_empty()); // whitespace-only lines too
        assert_eq!(parse_ls_ap1("\n").len(), 0);
    }

    #[test]
    fn sort_entries_dirs_first_then_case_insensitive_alpha() {
        let mut v = vec![
            DirEntry { name: "Zebra.txt".into(), is_dir: false, size: None },
            DirEntry { name: "src".into(), is_dir: true, size: None },
            DirEntry { name: "apple.txt".into(), is_dir: false, size: None },
            DirEntry { name: "Build".into(), is_dir: true, size: None },
        ];
        sort_entries(&mut v);
        let names: Vec<&str> = v.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, vec!["Build", "src", "apple.txt", "Zebra.txt"]);
    }

    #[test]
    fn cap_lossy_truncates_and_strips_cr() {
        assert_eq!(cap_lossy(b"line1\r\nline2\r\n", 1000), "line1\nline2\n");
        assert_eq!(cap_lossy(b"abcdef", 3), "abc");
    }
}
