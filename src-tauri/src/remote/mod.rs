//! One-shot remote operations for the W6 tmux provisioner (≙ Swift
//! `RemoteCommandRunner` / `RemoteFileTransfer` / `SessionReaper`):
//!   - [`command_runner`] — exec a command over a throwaway russh channel and
//!     collect output to EOF;
//!   - [`file_transfer`] — SFTP-upload bytes (e.g. the SHA-256-pinned static tmux
//!     binary) via `russh-sftp` over a russh channel, with an explicit mode;
//!   - [`reaper`] — `tmux kill-session` on explicit pane close (best-effort);
//!   - [`git`] — PURE git command-string builders (W9 file viewer): cwd quoting,
//!     `--no-pager` pager-defeat, and the size cap, run over `command_runner`.
//!
//! The static binary assets + manifest are reused verbatim from the Mac repo
//! (`Resources/TmuxBinaries/` → `src-tauri/resources/tmux/`).

pub mod command_runner;
pub mod file_transfer;
pub mod git;
pub mod reaper;
pub mod sftp_transfer;
