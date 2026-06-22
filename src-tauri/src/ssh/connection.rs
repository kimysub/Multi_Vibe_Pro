//! Builds an authenticated russh connection (plan W1, ≙ Swift `SSHConnection`).
//!
//! `connect` wires the pieces: build a `client::Config` (with `keepalive_interval`
//! so a dropped TCP link surfaces as a `Closed{error}` rather than a wedged pane —
//! a net-new improvement over the Mac app), open the TCP connection with our
//! TOFU [`ClientHandler`], then run the requested rung of the auth ladder. A
//! host-key mismatch makes `client::connect` itself fail (the handler returned
//! `false`); auth rejection returns a typed error, never a panic.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, Handle};
use russh::keys::PrivateKey;

use super::auth::{self, AuthOutcome};
use super::handler::ClientHandler;
use super::reconnect::DisconnectCause;
use crate::hostkey::known_hosts::KnownHostsStore;

/// How the user authenticates. Mirrors what the frontend will send (plan W1).
#[derive(Debug, Clone)]
pub enum AuthParams {
    Password(String),
    /// A software private key, already parsed/decrypted (see [`crate::secrets`]).
    Key(Arc<PrivateKey>),
}

/// A connect/auth failure tagged with its [`DisconnectCause`] so the reconnect
/// classifier (plan W4) gets a structured cause instead of a parsed string. Wraps
/// a human message for the `Closed{error}` wire field. Callers that need the cause
/// downcast the `anyhow::Error` to this type via [`cause_of`].
#[derive(Debug)]
pub struct ConnectError {
    pub cause: DisconnectCause,
    pub message: String,
}

impl std::fmt::Display for ConnectError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for ConnectError {}

/// Recovers the [`DisconnectCause`] from an error produced by [`connect`]. A
/// tagged [`ConnectError`] yields its cause; anything else is treated as an
/// unexpected transport drop (retryable — the safe default for connect failures
/// that aren't a definitive auth/host-key "no").
pub fn cause_of(err: &anyhow::Error) -> DisconnectCause {
    err.downcast_ref::<ConnectError>()
        .map(|e| e.cause)
        .unwrap_or(DisconnectCause::TransportDrop)
}

/// Keepalive cadence: ping the peer every 15s so a silently-dropped link is
/// detected within a bounded window (plan W1 AC5 / risk #6).
const KEEPALIVE_SECS: u64 = 15;

/// Builds the russh client config. `inactivity_timeout` is intentionally `None`
/// (interactive shells idle for long stretches); liveness comes from keepalive.
pub fn client_config() -> client::Config {
    client::Config {
        keepalive_interval: Some(Duration::from_secs(KEEPALIVE_SECS)),
        ..Default::default()
    }
}

/// Connects to `host:port`, enforces TOFU host-key verification, authenticates
/// `username` with `auth`, and returns the live authenticated handle. The
/// `store` is shared so the TOFU decision persists to the same `known_hosts.json`
/// the rest of the app reads.
pub async fn connect(
    host: &str,
    port: u16,
    username: &str,
    auth: AuthParams,
    store: Arc<Mutex<KnownHostsStore>>,
) -> anyhow::Result<Handle<ClientHandler>> {
    let config = Arc::new(client_config());
    let handler = ClientHandler::new(host.to_string(), port, store);

    // A host-key mismatch makes `check_server_key` return false, which russh
    // surfaces as `Error::UnknownKey` — the HARD-reject path. Tag THAT as
    // `HostKeyMismatch` (Permanent: potential MITM, never auto-retry) and name
    // known_hosts.json so a legitimate re-key has a documented recovery (plan W1
    // AC2 / W4 AC4). Any OTHER connect error is a pre-auth transport failure
    // (TCP refused/reset, timeout) → `TransportDrop` (retryable).
    let mut handle = client::connect(config, (host, port), handler)
        .await
        .map_err(|e| {
            let is_host_key = matches!(e, russh::Error::UnknownKey);
            if is_host_key {
                anyhow::Error::new(ConnectError {
                    cause: DisconnectCause::HostKeyMismatch,
                    message: format!(
                        "SSH connect to {host}:{port} failed: host key verification \
                         failed (potential MITM). If the host key changed legitimately, \
                         remove its entry from known_hosts.json and retry."
                    ),
                })
            } else {
                anyhow::Error::new(ConnectError {
                    cause: DisconnectCause::TransportDrop,
                    message: format!("SSH connect to {host}:{port} failed: {e}."),
                })
            }
        })?;

    let outcome = match auth {
        AuthParams::Password(ref pw) => {
            // Try password first; fall back to keyboard-interactive (many PAM
            // setups present the password as a keyboard-interactive prompt).
            let res = auth::authenticate_password(&mut handle, username, pw).await?;
            if res.succeeded() {
                res
            } else {
                auth::authenticate_keyboard_interactive(&mut handle, username, pw).await?
            }
        }
        AuthParams::Key(key) => {
            auth::authenticate_publickey(&mut handle, username, key).await?
        }
    };

    if outcome != AuthOutcome::Succeeded {
        // The server rejected our credentials. Tagged `AuthRejected` so the W4
        // classifier marks it Permanent — re-trying the same credentials cannot
        // succeed (plan W4 AC4).
        return Err(anyhow::Error::new(ConnectError {
            cause: DisconnectCause::AuthRejected,
            message: format!("SSH authentication failed for {username}@{host}:{port}"),
        }));
    }

    Ok(handle)
}
