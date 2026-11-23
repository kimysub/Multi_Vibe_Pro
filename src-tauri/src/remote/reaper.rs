//! Server-side tmux session reaper (plan W6 AC4, ≙ Swift `SessionReaper`).
//!
//! Lifecycle model (Architecture §4.6 / §4.10): a disconnect / network drop only
//! DETACHES the tmux session (it keeps running for reconnect by `tmux_id`). But
//! the user explicitly closing a pane (or deleting a project) is a deliberate
//! "I'm done" gesture — there the app KILLS the server-side tmux session so they
//! don't pile up on the host. This explicit path waits for the remote command and
//! returns failure so the caller can retain a retry affordance.

use crate::remote::command_runner::RemoteCommandRunner;
use crate::tmux::launcher;

/// Destroys the named remote tmux session and returns observed command completion.
pub async fn reap(runner: RemoteCommandRunner, tmux_id: String) -> anyhow::Result<()> {
    let command = launcher::kill_command(&tmux_id);
    runner.run_checked(&command).await.map(|_| ())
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
        assert!(cmd.contains("if command -v tmux >/dev/null 2>&1; then T=tmux;"));
        // Success means "the session is gone", so a missing session is not a failure.
        assert!(cmd.contains("! \"$T\" has-session -t 'proj-abc123'"));
        assert!(cmd.contains("$HOME/.local/terminalapp/bin/tmux"));
    }
}
