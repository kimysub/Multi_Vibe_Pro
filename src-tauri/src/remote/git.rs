//! PURE git command-string builders for the W9 file viewer (≙ the Swift
//! `GitParsers.diffCommand` / `showHeadCommand` shapes). No SSH, no IO — these
//! produce the exact shell strings that [`command_runner`](super::command_runner)
//! execs over a throwaway pooled channel, so the load-bearing bits (cwd quoting,
//! the PAGER-DEFEAT `--no-pager`, the output size cap) are unit-tested directly.
//!
//! PAGER-DEFEAT INVARIANT (carried over from the Mac app): `RemoteCommandRunner`
//! execs over a PTY, so a bare `git diff` / `git status` would launch git's pager
//! (`less`) and hang until the runner's watchdog fires, garbling output. Every
//! builder here passes `git --no-pager` AND pipes through `head -c <cap>` (a pipe
//! makes stdout non-tty, a second pager belt) so git always writes plain bytes.

/// Output size cap (bytes) piped through `head -c`, matching the Swift viewer's
/// 200 KB cap. Guards the runner against an enormous diff/status flooding the IPC
/// channel and the frontend.
pub const OUTPUT_CAP_BYTES: usize = 200_000;

/// `cd <cwd> && LANG=C git --no-pager status --porcelain=v2 --branch | head -c <cap>`.
/// Stable, parseable porcelain v2 with the branch header; `LANG=C` keeps git's
/// output locale-independent for the parser. `--no-pager` + the `head` pipe are
/// the pager-defeat (see module docs). `2>&1` folds stderr in so a "not a git
/// repository" error surfaces in the returned string instead of being lost.
pub fn status_command(cwd: &str) -> String {
    format!(
        "cd {cwd} 2>&1 && LANG=C git --no-pager status --porcelain=v2 --branch 2>&1 | head -c {cap}",
        cwd = shell_single_quoted(cwd),
        cap = OUTPUT_CAP_BYTES,
    )
}

/// `cd <cwd> && LANG=C git -c color.ui=false --no-pager diff [--cached] [-- <path>] | head -c <cap>`.
/// `color.ui=false` strips ANSI escapes so the diff is plain text; `staged` selects
/// the index-vs-HEAD diff (`--cached`); the optional `path` (quoted here) scopes the
/// diff to one file. Pager-defeat as in [`status_command`].
pub fn diff_command(cwd: &str, path: Option<&str>, staged: bool) -> String {
    let cached = if staged { " --cached" } else { "" };
    let pathspec = match path {
        Some(p) => format!(" -- {}", shell_single_quoted(p)),
        None => String::new(),
    };
    format!(
        "cd {cwd} 2>&1 && LANG=C git -c color.ui=false --no-pager diff{cached}{pathspec} 2>&1 | head -c {cap}",
        cwd = shell_single_quoted(cwd),
        cap = OUTPUT_CAP_BYTES,
    )
}

// ── Mutating + listing git commands for the lazygit panel (SSH arm) ───────────
// Each mirrors the matching `fsops::git_*_args` argv builder as a remote shell
// string: `cd <cwd> && LANG=C git … 2>&1 | head -c <cap>`. EVERY user-supplied
// value (path, branch, message, …) is single-quoted via `shell_single_quoted`, so
// a value containing quotes, `;`, `$`, backticks, or `&&` stays one literal
// argument and can never break out into a second command. `cwd` is always quoted.

/// Builds `cd <cwd> 2>&1 && LANG=C git <tail> 2>&1 | head -c <cap>`. `tail` is the
/// already-assembled (and where needed, already-quoted) git argument string.
fn git_in(cwd: &str, tail: &str) -> String {
    format!(
        "cd {cwd} 2>&1 && LANG=C git {tail} 2>&1 | head -c {cap}",
        cwd = shell_single_quoted(cwd),
        cap = OUTPUT_CAP_BYTES,
    )
}

/// TAB-separated branch line format (see `fsops::BRANCH_FORMAT`). A TAB is illegal
/// in a refname, so it is a safe field separator; embedded literally in the quotes.
const BRANCH_FORMAT: &str =
    "%(HEAD)\t%(refname:short)\t%(upstream:short)\t%(upstream:track,nobracket)";

/// `%x1f`-separated log line format (see `fsops::LOG_FORMAT`); git emits the 0x1f.
const LOG_FORMAT: &str = "%H%x1f%h%x1f%an%x1f%ar%x1f%s";

/// `git add (-- <path> | -A)` — stage one path, or everything when `None`.
pub fn stage_command(cwd: &str, path: Option<&str>) -> String {
    let spec = match path {
        Some(p) => format!("-- {}", shell_single_quoted(p)),
        None => "-A".to_string(),
    };
    git_in(cwd, &format!("add {spec}"))
}

/// `git reset -q HEAD [-- <path>]` — unstage one path, or everything.
pub fn unstage_command(cwd: &str, path: Option<&str>) -> String {
    let spec = match path {
        Some(p) => format!(" -- {}", shell_single_quoted(p)),
        None => String::new(),
    };
    git_in(cwd, &format!("reset -q HEAD{spec}"))
}

/// `git checkout -- <path>` — discard worktree changes to a tracked file.
pub fn checkout_path_command(cwd: &str, path: &str) -> String {
    git_in(cwd, &format!("checkout -- {}", shell_single_quoted(path)))
}

/// `git clean -fd -- <path>` — remove an untracked file/dir (discard).
pub fn clean_command(cwd: &str, path: &str) -> String {
    git_in(cwd, &format!("clean -fd -- {}", shell_single_quoted(path)))
}

/// `git commit -m <message>`.
pub fn commit_command(cwd: &str, message: &str) -> String {
    git_in(cwd, &format!("commit -m {}", shell_single_quoted(message)))
}

/// `git branch --list --format=<BRANCH_FORMAT>`.
pub fn branch_list_command(cwd: &str) -> String {
    git_in(
        cwd,
        &format!("branch --list --format={}", shell_single_quoted(BRANCH_FORMAT)),
    )
}

/// `git checkout <branch>` — switch branch.
pub fn checkout_command(cwd: &str, branch: &str) -> String {
    git_in(cwd, &format!("checkout {}", shell_single_quoted(branch)))
}

/// `git checkout -b <name>` — create + switch.
pub fn create_branch_command(cwd: &str, name: &str) -> String {
    git_in(cwd, &format!("checkout -b {}", shell_single_quoted(name)))
}

/// `git --no-pager stash list`.
pub fn stash_list_command(cwd: &str) -> String {
    git_in(cwd, "--no-pager stash list")
}

/// `git stash push [-m <message>]`.
pub fn stash_push_command(cwd: &str, message: Option<&str>) -> String {
    let tail = match message {
        Some(m) => format!("stash push -m {}", shell_single_quoted(m)),
        None => "stash push".to_string(),
    };
    git_in(cwd, &tail)
}

/// `git stash <op> stash@{<index>}` for `op` ∈ {apply, pop, drop} (op is a fixed
/// internal literal, never user input; the index is a number).
pub fn stash_op_command(cwd: &str, op: &str, index: usize) -> String {
    git_in(cwd, &format!("stash {op} 'stash@{{{index}}}'"))
}

/// `git --no-pager log -n <limit> --pretty=format:<LOG_FORMAT>`.
pub fn log_command(cwd: &str, limit: usize) -> String {
    git_in(
        cwd,
        &format!(
            "--no-pager log -n {limit} --pretty=format:{}",
            shell_single_quoted(LOG_FORMAT)
        ),
    )
}

/// `git -c color.ui=false --no-pager show <rev>` — a commit/stash diff.
pub fn show_command(cwd: &str, rev: &str) -> String {
    git_in(
        cwd,
        &format!(
            "-c color.ui=false --no-pager show {}",
            shell_single_quoted(rev)
        ),
    )
}

/// `git push`.
pub fn push_command(cwd: &str) -> String {
    git_in(cwd, "push")
}

/// `git pull`.
pub fn pull_command(cwd: &str) -> String {
    git_in(cwd, "pull")
}

/// Single-quotes a value for safe inclusion in a POSIX shell command (a `'` is
/// closed, escaped, and reopened: `'\''`). Identical to the tmux launcher's
/// quoting so a cwd/path with spaces, `$`, backticks, or quotes can't break out
/// of the command or trigger expansion.
fn shell_single_quoted(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_command_uses_porcelain_v2_branch_and_no_pager() {
        let cmd = status_command("~/work/repo");
        assert!(cmd.starts_with("cd '~/work/repo' 2>&1 && "));
        assert!(cmd.contains("git --no-pager status --porcelain=v2 --branch"));
        // Pager-defeat: --no-pager AND the head pipe must both be present.
        assert!(cmd.contains("--no-pager"));
        assert!(cmd.ends_with(&format!("| head -c {}", OUTPUT_CAP_BYTES)));
        assert!(cmd.contains("LANG=C"));
    }

    #[test]
    fn diff_command_without_path_diffs_the_whole_tree() {
        let cmd = diff_command("/srv/app", None, false);
        assert!(cmd.starts_with("cd '/srv/app' 2>&1 && "));
        assert!(cmd.contains("git -c color.ui=false --no-pager diff 2>&1"));
        // No pathspec when `path` is None.
        assert!(!cmd.contains(" -- "));
        assert!(!cmd.contains("--cached"));
        assert!(cmd.ends_with(&format!("| head -c {}", OUTPUT_CAP_BYTES)));
    }

    #[test]
    fn diff_command_with_path_scopes_to_one_file() {
        let cmd = diff_command("/srv/app", Some("src/main.rs"), false);
        assert!(cmd.contains("--no-pager diff -- 'src/main.rs' 2>&1"));
    }

    #[test]
    fn diff_command_staged_inserts_cached_before_pathspec() {
        let cmd = diff_command("/srv/app", Some("a.txt"), true);
        assert!(cmd.contains("--no-pager diff --cached -- 'a.txt' 2>&1"));
    }

    #[test]
    fn cwd_and_path_are_single_quoted_against_injection() {
        // A cwd containing a quote and a `; rm -rf` payload must be neutralized:
        // the `'` is escaped via '\'' and the whole thing stays one argument.
        let cmd = status_command("a'b; rm -rf ~");
        assert!(cmd.starts_with("cd 'a'\\''b; rm -rf ~' 2>&1 && "));
        // The injected `rm` lives INSIDE the quotes, so it's a literal cwd, not a
        // second command.
        assert!(!cmd.contains("&& rm -rf"));

        let diff = diff_command("/repo", Some("weird'name.txt"), false);
        assert!(diff.contains(" -- 'weird'\\''name.txt' 2>&1"));
    }

    #[test]
    fn mutating_commands_single_quote_every_user_value() {
        // The whole injection surface of the write path: a malicious branch name,
        // commit message, or path must stay one literal argument inside the quotes.
        let payload = "x'; rm -rf ~ #";
        let quoted = "'x'\\''; rm -rf ~ #'";

        let c = commit_command("/r", payload);
        assert!(c.contains(&format!("commit -m {quoted}")), "{c}");

        assert!(checkout_command("/r", payload).contains(&format!("checkout {quoted}")));
        assert!(create_branch_command("/r", payload).contains(&format!("checkout -b {quoted}")));
        assert!(stage_command("/r", Some(payload)).contains(&format!("add -- {quoted}")));
        assert!(unstage_command("/r", Some(payload)).contains(&format!("reset -q HEAD -- {quoted}")));
        assert!(checkout_path_command("/r", payload).contains(&format!("checkout -- {quoted}")));
        assert!(clean_command("/r", payload).contains(&format!("clean -fd -- {quoted}")));
        assert!(stash_push_command("/r", Some(payload)).contains(&format!("stash push -m {quoted}")));
        assert!(show_command("/r", payload).contains(&format!("show {quoted}")));
    }

    #[test]
    fn stage_all_and_unstage_all_have_no_pathspec() {
        assert!(stage_command("/r", None).contains("git add -A 2>&1"));
        let un = unstage_command("/r", None);
        assert!(un.contains("git reset -q HEAD 2>&1"));
        assert!(!un.contains(" -- "));
    }

    #[test]
    fn branch_log_stash_listings_are_well_formed() {
        let bl = branch_list_command("/r");
        assert!(bl.contains("branch --list --format="));
        assert!(bl.contains('\t')); // TAB separator embedded literally in the quotes
        let lg = log_command("/r", 100);
        assert!(lg.contains("--no-pager log -n 100 --pretty=format:"));
        assert!(lg.contains("%x1f"));
        assert!(stash_list_command("/r").contains("--no-pager stash list"));
        assert!(stash_op_command("/r", "pop", 3).contains("stash pop 'stash@{3}'"));
        assert!(stash_push_command("/r", None).contains("git stash push 2>&1"));
    }

    #[test]
    fn push_pull_ride_the_shared_cd_wrapper() {
        let push = push_command("/r");
        assert!(push.starts_with("cd '/r' 2>&1 && LANG=C git push 2>&1"));
        assert!(pull_command("/r").contains("git pull 2>&1"));
    }

    #[test]
    fn pager_defeat_invariant_holds_for_read_builders() {
        // git over a PTY must never launch less. Both --no-pager and a head pipe
        // guarantee that for the read commands.
        for cmd in [
            status_command("/x"),
            diff_command("/x", None, false),
            log_command("/x", 10),
            show_command("/x", "HEAD"),
        ] {
            assert!(cmd.contains("--no-pager"), "missing --no-pager: {cmd}");
            assert!(cmd.contains("| head -c"), "missing head cap: {cmd}");
        }
    }
}
