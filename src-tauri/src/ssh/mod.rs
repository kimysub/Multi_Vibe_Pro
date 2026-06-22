//! SSH engine (plan W1/W3). W1 lands:
//!
//! - `handler` — russh `client::Handler::check_server_key` → the ported
//!   `hostkey` TOFU gate (+ fingerprint derivation).
//! - `auth` — the auth ladder: publickey / password / keyboard-interactive.
//! - `connection` — builds `client::Config` (keepalive), connects, runs auth,
//!   returns the authenticated `Handle`. Host-key mismatch fails the connect.
//!
//! W3 will add `pool` (one connection per host:port:user, N channels — ≙ Swift
//! `ConnectionPool`) and `signer` (russh `auth::Signer` for TPM keys, post-v1).
//!
//! The dependency set (`russh` with the `ring` backend, plus `russh-sftp`)
//! validates the plan's central claim: pure-Rust, no OpenSSL/libssh2/NASM on
//! Windows MSVC.

pub mod auth;
pub mod connection;
pub mod handler;

#[cfg(test)]
mod test_fixture;

#[cfg(test)]
mod tests;
