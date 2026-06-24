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

/// Args for `git -C <cwd> -c color.ui=false --no-pager diff [--cached] [-- <path>]`.
/// `color.ui=false` strips ANSI so the diff is plain text; `staged` switches to the
/// index-vs-HEAD diff (`--cached`, lazygit's staged view); an optional `path`
/// scopes the diff to one file (passed as a separate argv element after `--`, so
/// it is never re-split or shell-expanded).
pub fn git_diff_args(cwd: &str, path: Option<&str>, staged: bool) -> Vec<String> {
    let mut args = vec![
        "-C".into(),
        cwd.into(),
        "-c".into(),
        "color.ui=false".into(),
        "--no-pager".into(),
        "diff".into(),
    ];
    if staged {
        args.push("--cached".into());
    }
    if let Some(p) = path {
        args.push("--".into());
        args.push(p.into());
    }
    args
}

// ── Mutating + listing git builders for the lazygit panel ────────────────────
// All keep the `git -C <cwd> …` form (no shell `cd`) so the same argv runs as a
// bare process (local), through `wsl.exe --`, or — re-quoted — in a remote shell.
// User-supplied values (path, branch, message, …) are SEPARATE argv elements, so
// for the native/WSL adapters there is no shell and thus no injection surface;
// the SSH mirror (`remote::git`) re-quotes them for its shell string.

/// TAB-separated `git branch` line format: `<HEAD>\t<name>\t<upstream>\t<track>`.
/// A TAB is forbidden inside a git refname, so it is a safe field separator; the
/// `%(HEAD)` field is `*` for the current branch (else a space). `track,nobracket`
/// yields e.g. `ahead 1, behind 2` (or empty) for the ahead/behind parse.
pub const BRANCH_FORMAT: &str =
    "%(HEAD)\t%(refname:short)\t%(upstream:short)\t%(upstream:track,nobracket)";

/// `%x1f`-separated `git log` line format: `<full>\x1f<short>\x1f<author>\x1f<reldate>\x1f<subject>`.
/// git emits the literal 0x1f (unit separator) for `%x1f`; it cannot appear in a
/// one-line `%s` subject / author, so it is an unambiguous field separator.
pub const LOG_FORMAT: &str = "%H%x1f%h%x1f%an%x1f%ar%x1f%s";

/// `git -C <cwd> add (-- <path> | -A)` — stage one path, or everything when `None`.
pub fn git_add_args(cwd: &str, path: Option<&str>) -> Vec<String> {
    let mut a = vec!["-C".into(), cwd.into(), "add".into()];
    match path {
        Some(p) => {
            a.push("--".into());
            a.push(p.into());
        }
        None => a.push("-A".into()),
    }
    a
}

/// `git -C <cwd> reset -q HEAD [-- <path>]` — unstage one path, or everything.
/// `reset HEAD` (not `restore --staged`) is used for universal git compatibility.
pub fn git_reset_args(cwd: &str, path: Option<&str>) -> Vec<String> {
    let mut a = vec![
        "-C".into(),
        cwd.into(),
        "reset".into(),
        "-q".into(),
        "HEAD".into(),
    ];
    if let Some(p) = path {
        a.push("--".into());
        a.push(p.into());
    }
    a
}

/// `git -C <cwd> checkout -- <path>` — discard worktree changes to a tracked file.
pub fn git_checkout_path_args(cwd: &str, path: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "checkout".into(),
        "--".into(),
        path.into(),
    ]
}

/// `git -C <cwd> clean -fd -- <path>` — remove an untracked file/dir (discard).
pub fn git_clean_args(cwd: &str, path: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "clean".into(),
        "-fd".into(),
        "--".into(),
        path.into(),
    ]
}

/// `git -C <cwd> commit -m <message>`.
pub fn git_commit_args(cwd: &str, message: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "commit".into(),
        "-m".into(),
        message.into(),
    ]
}

/// `git -C <cwd> branch --list --format=<BRANCH_FORMAT>` — local branches, one per line.
pub fn git_branch_list_args(cwd: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "branch".into(),
        "--list".into(),
        format!("--format={BRANCH_FORMAT}"),
    ]
}

/// `git -C <cwd> checkout <branch>` — switch to an existing branch.
pub fn git_checkout_args(cwd: &str, branch: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "checkout".into(),
        branch.into(),
    ]
}

/// `git -C <cwd> checkout -b <name>` — create + switch to a new branch.
pub fn git_create_branch_args(cwd: &str, name: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "checkout".into(),
        "-b".into(),
        name.into(),
    ]
}

/// `git -C <cwd> --no-pager stash list`.
pub fn git_stash_list_args(cwd: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "--no-pager".into(),
        "stash".into(),
        "list".into(),
    ]
}

/// `git -C <cwd> stash push [-m <message>]` — stash all changes.
pub fn git_stash_push_args(cwd: &str, message: Option<&str>) -> Vec<String> {
    let mut a = vec!["-C".into(), cwd.into(), "stash".into(), "push".into()];
    if let Some(m) = message {
        a.push("-m".into());
        a.push(m.into());
    }
    a
}

/// `git -C <cwd> stash <op> stash@{<index>}` for `op` ∈ {apply, pop, drop}.
pub fn git_stash_op_args(cwd: &str, op: &str, index: usize) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "stash".into(),
        op.into(),
        format!("stash@{{{index}}}"),
    ]
}

/// `git -C <cwd> --no-pager log -n <limit> --pretty=format:<LOG_FORMAT>`.
pub fn git_log_args(cwd: &str, limit: usize) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "--no-pager".into(),
        "log".into(),
        "-n".into(),
        limit.to_string(),
        format!("--pretty=format:{LOG_FORMAT}"),
    ]
}

/// `git -C <cwd> -c color.ui=false --no-pager show <rev>` — a commit/stash diff.
pub fn git_show_args(cwd: &str, rev: &str) -> Vec<String> {
    vec![
        "-C".into(),
        cwd.into(),
        "-c".into(),
        "color.ui=false".into(),
        "--no-pager".into(),
        "show".into(),
        rev.into(),
    ]
}

/// `git -C <cwd> push`.
pub fn git_push_args(cwd: &str) -> Vec<String> {
    vec!["-C".into(), cwd.into(), "push".into()]
}

/// `git -C <cwd> pull`.
pub fn git_pull_args(cwd: &str) -> Vec<String> {
    vec!["-C".into(), cwd.into(), "pull".into()]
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
        let whole = git_diff_args("/repo", None, false);
        assert!(whole.iter().any(|a| a == "diff"));
        assert!(!whole.iter().any(|a| a == "--"));
        assert!(!whole.iter().any(|a| a == "--cached"));

        let scoped = git_diff_args("/repo", Some("src/main.rs"), false);
        let tail = &scoped[scoped.len() - 2..];
        assert_eq!(tail, ["--", "src/main.rs"]);
        // color is disabled for plain-text parsing.
        assert!(scoped.iter().any(|a| a == "color.ui=false"));
    }

    #[test]
    fn git_diff_args_staged_adds_cached_before_pathspec() {
        let staged = git_diff_args("/repo", Some("a.txt"), true);
        // --cached precedes the `-- <path>` pathspec.
        let cached = staged.iter().position(|a| a == "--cached").unwrap();
        let dashes = staged.iter().position(|a| a == "--").unwrap();
        assert!(cached < dashes);
        assert_eq!(&staged[staged.len() - 2..], ["--", "a.txt"]);
    }

    #[test]
    fn stage_unstage_paths_are_separate_argv_after_dashes() {
        // A path with a leading dash / spaces stays ONE argv element after `--`,
        // so it can never be read as a git flag or be word-split (no shell).
        let add = git_add_args("/r", Some("--evil flag.txt"));
        assert_eq!(&add[add.len() - 2..], ["--", "--evil flag.txt"]);
        assert_eq!(git_add_args("/r", None).last().unwrap(), "-A");

        let reset = git_reset_args("/r", Some("a b.txt"));
        assert_eq!(&reset[..5], ["-C", "/r", "reset", "-q", "HEAD"]);
        assert_eq!(&reset[reset.len() - 2..], ["--", "a b.txt"]);
        assert!(!git_reset_args("/r", None).iter().any(|a| a == "--"));
    }

    #[test]
    fn discard_builders_use_checkout_and_clean() {
        assert_eq!(
            git_checkout_path_args("/r", "src/x.rs"),
            vec!["-C", "/r", "checkout", "--", "src/x.rs"]
        );
        assert_eq!(
            git_clean_args("/r", "junk.tmp"),
            vec!["-C", "/r", "clean", "-fd", "--", "junk.tmp"]
        );
    }

    #[test]
    fn commit_message_is_a_single_argv_element() {
        // A message with spaces / shell metachars stays one argv element (no shell).
        let c = git_commit_args("/r", "feat: do a thing; rm -rf ~");
        assert_eq!(&c[2..4], ["commit", "-m"]);
        assert_eq!(c[4], "feat: do a thing; rm -rf ~");
    }

    #[test]
    fn branch_and_log_formats_use_safe_separators() {
        let bl = git_branch_list_args("/r");
        assert_eq!(&bl[2..4], ["branch", "--list"]);
        let fmt = bl.last().unwrap();
        assert!(fmt.starts_with("--format="));
        assert!(fmt.contains('\t')); // TAB is forbidden in refnames → safe sep
        assert!(fmt.contains("%(refname:short)"));

        let lg = git_log_args("/r", 50);
        assert_eq!(&lg[2..6], ["--no-pager", "log", "-n", "50"]);
        assert!(lg.last().unwrap().contains("%x1f")); // unit-separated fields
    }

    #[test]
    fn checkout_create_branch_and_show_pass_refs_verbatim() {
        assert_eq!(
            git_checkout_args("/r", "feature/x"),
            vec!["-C", "/r", "checkout", "feature/x"]
        );
        assert_eq!(
            git_create_branch_args("/r", "feature/y"),
            vec!["-C", "/r", "checkout", "-b", "feature/y"]
        );
        assert_eq!(git_show_args("/r", "stash@{0}").last().unwrap(), "stash@{0}");
        assert!(git_show_args("/r", "abc123").iter().any(|a| a == "color.ui=false"));
    }

    #[test]
    fn stash_builders_index_the_stack() {
        assert_eq!(
            git_stash_list_args("/r"),
            vec!["-C", "/r", "--no-pager", "stash", "list"]
        );
        assert_eq!(
            git_stash_push_args("/r", Some("wip")),
            vec!["-C", "/r", "stash", "push", "-m", "wip"]
        );
        assert!(!git_stash_push_args("/r", None).iter().any(|a| a == "-m"));
        assert_eq!(
            git_stash_op_args("/r", "pop", 2),
            vec!["-C", "/r", "stash", "pop", "stash@{2}"]
        );
    }

    #[test]
    fn push_pull_are_bare_dash_c_subcommands() {
        assert_eq!(git_push_args("/r"), vec!["-C", "/r", "push"]);
        assert_eq!(git_pull_args("/r"), vec!["-C", "/r", "pull"]);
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
