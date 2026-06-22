//! SSH engine (plan W1/W3/W4). Lands:
//!
//! - `handler` — russh `client::Handler::check_server_key` → the ported
//!   `hostkey` TOFU gate (+ fingerprint derivation).
//! - `auth` — the auth ladder: publickey / password / keyboard-interactive.
//! - `connection` — builds `client::Config` (keepalive), connects, runs auth,
//!   returns the authenticated `Handle`. Host-key mismatch fails the connect, and
//!   failures are tagged with a `reconnect::DisconnectCause`.
//! - `pool` (W3) — one connection per `(host, port, user)`, N channels: ONE owning
//!   task per russh `Handle`, channels opened via a bounded mpsc (≙ Swift
//!   `ConnectionPool`); dead-connection eviction on task exit.
//! - `reconnect` (W4) — the PURE `classify_disconnect` policy
//!   (Retryable / Permanent) driving the frontend's reconnect affordance.
//!
//! Post-v1: `signer` (russh `auth::Signer` for TPM keys).
//!
//! The dependency set (`russh` with the `ring` backend, plus `russh-sftp`)
//! validates the plan's central claim: pure-Rust, no OpenSSL/libssh2/NASM on
//! Windows MSVC.

pub mod auth;
pub mod connection;
pub mod handler;
pub mod pool;
pub mod reconnect;

#[cfg(test)]
mod test_fixture;

#[cfg(test)]
mod tests;
