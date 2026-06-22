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

/// `cd <cwd> && LANG=C git -c color.ui=false --no-pager diff [-- <path>] | head -c <cap>`.
/// `color.ui=false` strips ANSI escapes so the diff is plain text; the optional
/// `path` (already-unquoted, quoted here) scopes the diff to one file for the
/// viewer's Diff tab. Pager-defeat as in [`status_command`].
pub fn diff_command(cwd: &str, path: Option<&str>) -> String {
    let pathspec = match path {
        Some(p) => format!(" -- {}", shell_single_quoted(p)),
        None => String::new(),
    };
    format!(
        "cd {cwd} 2>&1 && LANG=C git -c color.ui=false --no-pager diff{pathspec} 2>&1 | head -c {cap}",
        cwd = shell_single_quoted(cwd),
        cap = OUTPUT_CAP_BYTES,
    )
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
        let cmd = diff_command("/srv/app", None);
        assert!(cmd.starts_with("cd '/srv/app' 2>&1 && "));
        assert!(cmd.contains("git -c color.ui=false --no-pager diff 2>&1"));
        // No pathspec when `path` is None.
        assert!(!cmd.contains(" -- "));
        assert!(cmd.ends_with(&format!("| head -c {}", OUTPUT_CAP_BYTES)));
    }

    #[test]
    fn diff_command_with_path_scopes_to_one_file() {
        let cmd = diff_command("/srv/app", Some("src/main.rs"));
        assert!(cmd.contains("--no-pager diff -- 'src/main.rs' 2>&1"));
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

        let diff = diff_command("/repo", Some("weird'name.txt"));
        assert!(diff.contains(" -- 'weird'\\''name.txt' 2>&1"));
    }

    #[test]
    fn pager_defeat_invariant_holds_for_both_builders() {
        // The whole reason these are pure-tested: git over a PTY must never launch
        // less. Both --no-pager and a head pipe guarantee that.
        for cmd in [status_command("/x"), diff_command("/x", None)] {
            assert!(cmd.contains("--no-pager"), "missing --no-pager: {cmd}");
            assert!(cmd.contains("| head -c"), "missing head cap: {cmd}");
        }
    }
}
