//! One-shot remote operations for the W6 tmux provisioner (≙ Swift
//! `RemoteCommandRunner` / `RemoteFileTransfer` / `SessionReaper`):
//!   - exec a command over a throwaway russh channel and collect output to EOF;
//!   - SFTP-upload the SHA-256-pinned static tmux binary (`russh-sftp`) when the
//!     remote lacks tmux, re-hashing on the remote before use (dual-hash gate);
//!   - `tmux kill-session` on explicit pane close.
//!
//! Implementation lands in W6. The static binary assets + manifest are reused
//! verbatim from the Mac repo (`Resources/TmuxBinaries/`).
