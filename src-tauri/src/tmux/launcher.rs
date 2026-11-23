//! Pure tmux command-builders ported from the Swift `SessionLauncher`
//! (`TerminalApp/Core/SSH/SessionLauncher.swift`) and the tmux-id helpers from
//! `SessionConfig` (`makeTmuxId` / `tmuxNameSlug` / `randomSuffix`).
//!
//! Turns a stable `tmux_id` + a persistence preference into the launch command
//! for an interactive shell. When persistence is on AND tmux is available, the
//! session is wrapped in a TRANSPARENT `tmux new-session -A -s <tmux_id>`
//! (create-or-attach) backend: disconnect detaches (the tmux server keeps the
//! session + its running coding agent), reconnect with the SAME id re-attaches.
//! The app owns the identity (the stable id); tmux is an invisible substrate.
//!
//! Honesty rule: if tmux is NOT available the launcher reports
//! `persistence_available == false` and falls back to a plain shell
//! (`launch_command == None`) — never a silent false persistence claim.
//!
//! This module is PURE: it produces plain value snapshots only.

// rand 0.10 moved the sampling helpers (`random_range`, …) to `RngExt`.
use rand::RngExt;

/// The provisioned tmux binary path on the remote, installed by the (Swift)
/// `TmuxProvisioner` under `TmuxProvisioner.defaultRemoteDir` == `.local/terminalapp/bin`.
const PROVISIONED_TMUX: &str = "$HOME/.local/terminalapp/bin/tmux";

/// The result of planning a session launch: the command to hand to the shell
/// opener and an HONEST persistence verdict.
#[derive(PartialEq, Clone, Debug)]
pub struct SessionLaunchPlan {
    /// Command for the shell opener. `None` means the plain interactive shell
    /// (ephemeral — no server-side persistence).
    pub launch_command: Option<String>,
    /// True only when the launch is actually wrapped in the tmux persistence
    /// backend. False for an ephemeral/fallback launch (no false claims).
    pub persistence_available: bool,
}

/// Whether the launcher should ASSUME tmux is present on the remote when no
/// explicit probe result is supplied. The remote command itself still guards on
/// tmux at runtime (so a wrong assumption degrades gracefully to a plain shell
/// on the box), but the reported verdict is only trustworthy when the caller
/// passes a real probe result via `tmux_available`.
pub const ASSUMES_TMUX_BY_DEFAULT: bool = true;

/// Builds the launch plan for a session.
///
/// - `tmux_id`: the stable app-owned session id, used verbatim as the tmux
///   session name.
/// - `persistent`: caller's preference for a persistent (tmux-backed) session.
/// - `root_directory`: project working directory (`""` for none).
/// - `tmux_available`: honest knowledge of remote tmux presence. `None` means
///   "unknown" → falls back to `ASSUMES_TMUX_BY_DEFAULT`. Pass `Some(false)` to
///   force the ephemeral fallback and an honest `persistence_available == false`.
pub fn plan(
    tmux_id: &str,
    persistent: bool,
    root_directory: &str,
    tmux_available: Option<bool>,
) -> SessionLaunchPlan {
    let tmux_present = tmux_available.unwrap_or(ASSUMES_TMUX_BY_DEFAULT);
    if !(persistent && tmux_present) {
        // Ephemeral, or persistence requested but tmux is known-absent: plain
        // shell + an honest "not persistent" verdict. Honor the project's
        // working directory when one is set; otherwise keep the bare-shell path.
        let cd = cd_prefix(root_directory);
        let command = if cd.is_empty() {
            None
        } else {
            Some(cd + "exec \"${SHELL:-/bin/sh}\" -l")
        };
        return SessionLaunchPlan {
            launch_command: command,
            persistence_available: false,
        };
    }
    SessionLaunchPlan {
        launch_command: Some(persistent_command(tmux_id, root_directory)),
        persistence_available: true,
    }
}

/// The transparent persistence command: create-or-attach the tmux session,
/// having tmux REPLACE the shell (`exec`) so closing the channel detaches
/// (leaving the server + session alive) instead of killing it. Runtime fallback
/// chain: system tmux on PATH → the PROVISIONED binary → a plain login shell.
pub fn persistent_command(tmux_id: &str, root_directory: &str) -> String {
    let id = shell_single_quoted(tmux_id);
    let provisioned = PROVISIONED_TMUX;
    // UTF-8: a tmux server started under a non-UTF-8 locale renders multibyte
    // input (e.g. Korean) as "_" placeholders. Export whatever UTF-8 locale the
    // remote provides, and pass `tmux -u` to force UTF-8 even when none is
    // detectable. Belt-and-suspenders.
    let utf8_prefix = "U=$(locale -a 2>/dev/null | grep -iE 'utf-?8' | head -n 1); \
[ -n \"$U\" ] && export LANG=\"$U\" LC_ALL=\"$U\"; ";
    // WORKING DIR: cd into the project's root before exec so a NEW tmux session
    // (or the fallback shell) starts there. `-A` attach leaves an existing
    // session's directory untouched.
    let cd = cd_prefix(root_directory);
    // MOUSE: enable tmux mouse mode so a forwarded scroll-wheel event scrolls
    // tmux's copy-mode history. `\;` reaches tmux as a literal command separator.
    let mouse_on = " \\; set -g mouse on";
    // WINDOW SIZE: `window-size largest` sizes the window to the LARGEST attached
    // client so neither client exceeds the window (multi-client geometry hedge).
    let window_size = " \\; set -g window-size largest";
    let opts = format!("{}{}", mouse_on, window_size);
    format!(
        "{utf8}{cd}if command -v tmux >/dev/null 2>&1; then \
exec tmux -u new-session -A -s {id}{opts}; \
elif [ -x \"{provisioned}\" ]; then \
exec \"{provisioned}\" -u new-session -A -s {id}{opts}; \
else exec \"${{SHELL:-/bin/sh}}\" -l; fi",
        utf8 = utf8_prefix,
        cd = cd,
        id = id,
        opts = opts,
        provisioned = provisioned,
    )
}

/// One-shot command that DESTROYS the tmux session named `tmux_id` on the remote
/// — the explicit-close/delete counterpart to `persistent_command`'s create-or-
/// attach. Mirrors the same tmux resolution as the launch (system tmux → the
/// provisioned binary).
///
/// The exit status reports the OUTCOME, not the kill call: it is 0 when the
/// session no longer exists afterwards (killed now, already gone, or no tmux
/// server running) and non-zero only when the session survives the kill. The
/// reaper checks the exit status, so `tmux kill-session`'s own "can't find
/// session" exit 1 must not leak through — otherwise closing a pane whose shell
/// already exited (or retrying a reap that already succeeded) fails forever.
/// A host with no tmux at all has nothing to reap and also exits 0.
pub fn kill_command(tmux_id: &str) -> String {
    let id = shell_single_quoted(tmux_id);
    let provisioned = PROVISIONED_TMUX;
    format!(
        "if command -v tmux >/dev/null 2>&1; then T=tmux; \
elif [ -x \"{provisioned}\" ]; then T=\"{provisioned}\"; \
else exit 0; fi; \
\"$T\" kill-session -t {id} 2>/dev/null; \
! \"$T\" has-session -t {id} 2>/dev/null",
        id = id,
        provisioned = provisioned,
    )
}

/// One-shot DIAGNOSTIC command that snapshots the remote tmux server's view of
/// the session named `tmux_id` (client sizes via `list-clients`, window/session
/// size + attached count via `display-message`, the `window-size` policy +
/// version). Same system-tmux → provisioned-binary resolution as the launch/kill
/// paths; `NO_TMUX` when neither is present.
pub fn size_probe_command(tmux_id: &str) -> String {
    let id = shell_single_quoted(tmux_id);
    let provisioned = PROVISIONED_TMUX;
    format!(
        "if command -v tmux >/dev/null 2>&1; then T=tmux; \
elif [ -x \"{provisioned}\" ]; then T=\"{provisioned}\"; \
else echo NO_TMUX; exit 0; fi; \
\"$T\" list-clients -t {id} \
-F 'CLIENT #{{client_name}} #{{client_width}}x#{{client_height}} act=#{{client_activity}}' 2>/dev/null; \
\"$T\" display-message -p -t {id} \
'WINDOW #{{window_width}}x#{{window_height}} SESSION #{{session_width}}x#{{session_height}} ATTACHED #{{session_attached}}' 2>/dev/null; \
echo \"POLICY=$(\"$T\" show-options -gv window-size 2>/dev/null)\"; \
echo \"TMUXV=$(\"$T\" -V 2>/dev/null)\"",
        provisioned = provisioned,
        id = id,
    )
}

/// `cd "<dir>" 2>/dev/null; ` for a non-empty working directory (empty → "").
/// A leading `~`/`~/` expands to $HOME; the remainder is double-quoted so spaces
/// are safe. A failed cd is swallowed so a missing/stale dir falls back to $HOME
/// rather than aborting the whole launch.
pub fn cd_prefix(root_directory: &str) -> String {
    let dir = root_directory.trim_matches(|c: char| c == ' ' || c == '\t');
    if dir.is_empty() {
        return String::new();
    }
    format!("cd {} 2>/dev/null; ", shell_cd_quoted(dir))
}

/// A tmux-safe slug from a project name. tmux session names must not contain `.`
/// or `:` (target-spec separators) and choke on whitespace / shell
/// metacharacters, so every run of non-(letter/digit) collapses to a single `-`.
/// Unicode letters/digits are KEPT (a Korean name survives under `tmux -u`); case
/// is preserved. Capped to 24 chars and trimmed of edge dashes; an otherwise-empty
/// result (e.g. a punctuation-only name) falls back to "session".
pub fn tmux_name_slug(name: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in name.chars() {
        // `is_alphanumeric` keeps Unicode letters/digits (e.g. Hangul), matching
        // Swift's `Character.isLetter || Character.isNumber`.
        if ch.is_alphanumeric() {
            out.push(ch);
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let capped: String = out.chars().take(24).collect();
    let slug = capped.trim_matches('-');
    if slug.is_empty() {
        "session".to_string()
    } else {
        slug.to_string()
    }
}

/// Builds a STABLE, human-readable tmux id for a NEW session: a slug of the
/// project name + a short random suffix (e.g. "my-project-k3f9x2").
pub fn make_tmux_id(project_name: &str) -> String {
    format!("{}-{}", tmux_name_slug(project_name), random_suffix(6))
}

/// A short lowercase-alphanumeric uniqueness suffix for a tmux id.
fn random_suffix(length: usize) -> String {
    const ALPHABET: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::rng();
    (0..length)
        .map(|_| {
            let idx = rng.random_range(0..ALPHABET.len());
            ALPHABET[idx] as char
        })
        .collect()
}

/// Double-quotes a directory for `cd`, expanding only a leading `~`/`~/` to
/// $HOME and otherwise treating the path literally (metacharacters escaped).
fn shell_cd_quoted(dir: &str) -> String {
    if dir == "~" {
        return "\"$HOME\"".to_string();
    }
    let mut prefix = "";
    let mut rest = dir;
    if let Some(stripped) = dir.strip_prefix("~/") {
        prefix = "$HOME/";
        rest = stripped;
    }
    let escaped = rest
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('$', "\\$")
        .replace('`', "\\`");
    format!("\"{}{}\"", prefix, escaped)
}

/// Single-quotes a value for safe inclusion in a POSIX shell command.
fn shell_single_quoted(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The byte-exact expected output of `persistent_command("demo-abc123", "")`,
    /// derived character-for-character from the Swift `persistentCommand`.
    const EXPECTED_PERSISTENT_DEMO: &str = "U=$(locale -a 2>/dev/null | grep -iE 'utf-?8' | head -n 1); [ -n \"$U\" ] && export LANG=\"$U\" LC_ALL=\"$U\"; if command -v tmux >/dev/null 2>&1; then exec tmux -u new-session -A -s 'demo-abc123' \\; set -g mouse on \\; set -g window-size largest; elif [ -x \"$HOME/.local/terminalapp/bin/tmux\" ]; then exec \"$HOME/.local/terminalapp/bin/tmux\" -u new-session -A -s 'demo-abc123' \\; set -g mouse on \\; set -g window-size largest; else exec \"${SHELL:-/bin/sh}\" -l; fi";

    #[test]
    fn persistent_command_exact_empty_root() {
        assert_eq!(
            persistent_command("demo-abc123", ""),
            EXPECTED_PERSISTENT_DEMO
        );
    }

    #[test]
    fn persistent_command_with_root_has_cd_prefix() {
        let cmd = persistent_command("demo-abc123", "~/proj");
        // The cd prefix sits BETWEEN the utf8 prefix and the `if command -v tmux`.
        assert!(cmd.contains(
            "head -n 1); [ -n \"$U\" ] && export LANG=\"$U\" LC_ALL=\"$U\"; cd \"$HOME/proj\" 2>/dev/null; if command -v tmux"
        ));
        assert!(cmd.contains("cd \"$HOME/proj\" 2>/dev/null; "));
    }

    #[test]
    fn kill_command_single_quotes_safely() {
        let cmd = kill_command("x'y");
        // The `'` is escaped via the `'\''` POSIX idiom.
        assert!(cmd.contains("kill-session -t 'x'\\''y' 2>/dev/null; "));
        assert!(cmd.contains("has-session -t 'x'\\''y' 2>/dev/null"));
        // Both the system and provisioned branches are present.
        assert!(cmd.contains("if command -v tmux >/dev/null 2>&1; then T=tmux; "));
        assert!(cmd.contains(
            "elif [ -x \"$HOME/.local/terminalapp/bin/tmux\" ]; then T=\"$HOME/.local/terminalapp/bin/tmux\"; "
        ));
    }

    /// Runs `kill_command` under a real `sh` with a fake `tmux` on PATH whose
    /// sessions live as files in `dir`. Returns the command's exit code.
    #[cfg(unix)]
    fn run_kill_with_fake_tmux(sessions: &[&str], kill_works: bool, target: &str) -> i32 {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("fake-tmux-{}", uuid::Uuid::new_v4()));
        let bin = dir.join("bin");
        let state = dir.join("sessions");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::create_dir_all(&state).unwrap();
        for session in sessions {
            std::fs::write(state.join(session), "").unwrap();
        }
        let kill = if kill_works { "rm \"$S/$3\" 2>/dev/null || { echo \"can't find session: $3\" >&2; exit 1; }" } else { "exit 1" };
        let script = format!(
            "#!/bin/sh\nS='{}'\ncase \"$1\" in\n kill-session) {kill} ;;\n has-session) [ -e \"$S/$3\" ] || exit 1 ;;\nesac\nexit 0\n",
            state.display()
        );
        let tmux = bin.join("tmux");
        std::fs::write(&tmux, script).unwrap();
        std::fs::set_permissions(&tmux, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!("{}:/usr/bin:/bin", bin.display());
        let status = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(kill_command(target))
            .env("PATH", path)
            .env("HOME", &dir)
            .status()
            .unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        status.code().unwrap_or(-1)
    }

    #[cfg(unix)]
    #[test]
    fn kill_command_succeeds_when_it_kills_the_session() {
        assert_eq!(run_kill_with_fake_tmux(&["pane-1", "other"], true, "pane-1"), 0);
    }

    #[cfg(unix)]
    #[test]
    fn kill_command_is_idempotent_when_the_session_is_already_gone() {
        // `tmux kill-session` itself exits 1 here; the reap must still succeed.
        assert_eq!(run_kill_with_fake_tmux(&["other"], true, "pane-1"), 0);
        assert_eq!(run_kill_with_fake_tmux(&[], true, "pane-1"), 0);
    }

    #[cfg(unix)]
    #[test]
    fn kill_command_fails_when_the_session_survives() {
        assert_ne!(run_kill_with_fake_tmux(&["pane-1"], false, "pane-1"), 0);
    }

    #[cfg(unix)]
    #[test]
    fn kill_command_succeeds_without_any_tmux() {
        let dir = std::env::temp_dir().join(format!("no-tmux-{}", uuid::Uuid::new_v4()));
        let status = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(kill_command("pane-1"))
            .env("PATH", "/nonexistent")
            .env("HOME", &dir)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(0));
    }

    #[test]
    fn size_probe_command_has_all_markers() {
        let cmd = size_probe_command("demo-abc123");
        assert!(cmd.contains("list-clients -t 'demo-abc123'"));
        assert!(cmd.contains("display-message -p -t 'demo-abc123'"));
        assert!(cmd.contains("POLICY="));
        assert!(cmd.contains("TMUXV="));
        assert!(cmd.contains("else echo NO_TMUX; exit 0; fi; "));
    }

    #[test]
    fn plan_ephemeral_empty_root_is_none() {
        let p = plan("demo-abc123", false, "", None);
        assert_eq!(p.launch_command, None);
        assert!(!p.persistence_available);
    }

    #[test]
    fn plan_persistent_but_tmux_absent_is_ephemeral() {
        let p = plan("demo-abc123", true, "", Some(false));
        assert_eq!(p.launch_command, None);
        assert!(!p.persistence_available);
    }

    #[test]
    fn plan_persistent_unknown_uses_default_assumption() {
        // tmux_available == None → falls back to ASSUMES_TMUX_BY_DEFAULT (true).
        assert!(ASSUMES_TMUX_BY_DEFAULT);
        let p = plan("demo-abc123", true, "", None);
        assert_eq!(
            p.launch_command,
            Some(persistent_command("demo-abc123", ""))
        );
        assert!(p.persistence_available);
    }

    #[test]
    fn plan_ephemeral_with_root_has_shell_exec() {
        let p = plan("demo-abc123", false, "~/x", None);
        assert_eq!(
            p.launch_command,
            Some("cd \"$HOME/x\" 2>/dev/null; exec \"${SHELL:-/bin/sh}\" -l".to_string())
        );
        assert!(!p.persistence_available);
    }

    #[test]
    fn tmux_name_slug_variants() {
        assert_eq!(tmux_name_slug("My.Project:1"), "My-Project-1");
        assert_eq!(tmux_name_slug("  !!  "), "session");
        // A 40-char name caps to <= 24 chars.
        let forty = "a".repeat(40);
        let slug = tmux_name_slug(&forty);
        assert_eq!(slug.chars().count(), 24);
        // A Korean name keeps the Hangul.
        assert_eq!(tmux_name_slug("프로젝트"), "프로젝트");
        // Trailing punctuation is trimmed.
        assert_eq!(tmux_name_slug("hello!!!"), "hello");
    }

    #[test]
    fn make_tmux_id_shape() {
        let id = make_tmux_id("My.Project:1");
        let prefix = "My-Project-1-";
        assert!(id.starts_with(prefix), "id was {id}");
        let suffix = &id[prefix.len()..];
        assert_eq!(suffix.chars().count(), 6);
        assert!(suffix
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
        // Two calls differ (suffix randomness).
        let id2 = make_tmux_id("My.Project:1");
        assert_ne!(id, id2);
    }

    #[test]
    fn cd_prefix_cases() {
        assert_eq!(cd_prefix(""), "");
        assert_eq!(cd_prefix("   "), "");
        assert_eq!(cd_prefix("~"), "cd \"$HOME\" 2>/dev/null; ");
        assert_eq!(cd_prefix("~/x"), "cd \"$HOME/x\" 2>/dev/null; ");
        // Metacharacters in a literal path are escaped.
        assert_eq!(
            cd_prefix("/a$b`c\"d\\e"),
            "cd \"/a\\$b\\`c\\\"d\\\\e\" 2>/dev/null; "
        );
    }
}
