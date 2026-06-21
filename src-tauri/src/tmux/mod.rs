//! Transparent tmux persistence (plan W5/W6).
//!
//! `launcher` is the ported pure command-builder set (≙ Swift `SessionLauncher`
//! + `SessionConfig` tmux-id helpers) with byte-exact tests. The W6 provisioner
//! (SFTP-upload a SHA-256-pinned static tmux when the remote lacks it) lives in
//! `crate::remote` + a future `provisioner` module.

pub mod launcher;
