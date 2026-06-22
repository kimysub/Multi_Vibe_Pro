//! Transparent tmux persistence (plan W5/W6).
//!
//! `launcher` is the ported pure command-builder set (≙ Swift `SessionLauncher`
//! + `SessionConfig` tmux-id helpers) with byte-exact tests. The W6 provisioner
//! (SFTP-upload a SHA-256-pinned static tmux when the remote lacks it) lives in
//! `provisioner` (detect/upload/dual-hash/verify, ≙ Swift `TmuxProvisioner`) +
//! `binary_catalog` (the bundled binaries + pinned manifest, ≙ Swift
//! `TmuxBinaryCatalog`), driven over the one-shot ops in `crate::remote`.

pub mod binary_catalog;
pub mod launcher;
pub mod provisioner;
