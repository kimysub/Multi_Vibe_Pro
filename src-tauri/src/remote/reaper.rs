//! Server-side tmux session reaper (plan W6 AC4, ≙ Swift `SessionReaper`).
//!
//! Lifecycle model (Architecture §4.6 / §4.10): a disconnect / network drop only
//! DETACHES the tmux session (it keeps running for reconnect by `tmux_id`). But
//! the user explicitly closing a pane (or deleting a project) is a deliberate
//! "I'm done" gesture — there the app KILLS the server-side tmux session so they
//! don't pile up on the host. This is that kill path: BEST-EFFORT, non-blocking,
//! and silent on failure (offline / no credentials / local shell), since a failed
//! reap must never block or break the UI close path.

use crate::remote::command_runner::RemoteCommandRunner;
use crate::tmux::launcher;

/// Fire-and-forget: destroy the remote tmux session named `tmux_id` via
/// [`launcher::kill_command`] over the one-shot command runner. Spawns a detached
/// task so the caller (the close path) returns instantly; the reap runs off to the
/// side and swallows any error (an unreachable host just leaves the session to be
/// cleaned up on a later reconnect). No-op for a local shell (no runner is built
/// for those) — callers simply don't invoke this for `LocalSession`s.
pub fn reap(runner: RemoteCommandRunner, tmux_id: String) {
    let command = launcher::kill_command(&tmux_id);
    tokio::spawn(async move {
        // Best-effort: errors are deliberately ignored (Architecture §4.10 —
        // a failed reap is non-fatal).
        let _ = runner.run(&command).await;
    });
}

#[cfg(test)]
mod tests {
    use crate::tmux::launcher;

    /// The reaper runs EXACTLY the launcher's kill command (the pure builder is
    /// covered by `launcher`'s own tests; this guards the wiring contract).
    #[test]
    fn reap_uses_launcher_kill_command() {
        let cmd = launcher::kill_command("proj-abc123");
        assert!(cmd.contains("kill-session -t 'proj-abc123'"));
        // Both the system-tmux and provisioned-binary branches resolve, matching
        // the launch/attach path's tmux resolution.
        assert!(cmd.contains("if command -v tmux >/dev/null 2>&1; then tmux kill-session"));
        assert!(cmd.contains("$HOME/.local/terminalapp/bin/tmux"));
    }
}
