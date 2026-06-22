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
use crate::hostkey::known_hosts::KnownHostsStore;

/// How the user authenticates. Mirrors what the frontend will send (plan W1).
#[derive(Debug, Clone)]
pub enum AuthParams {
    Password(String),
    /// A software private key, already parsed/decrypted (see [`crate::secrets`]).
    Key(Arc<PrivateKey>),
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

    // A host-key mismatch makes `check_server_key` return false, which surfaces
    // here as a connect error — the HARD-reject path. Name known_hosts.json so a
    // legitimate re-key has a documented recovery (plan W1 AC2).
    let mut handle = client::connect(config, (host, port), handler)
        .await
        .map_err(|e| {
            anyhow::anyhow!(
                "SSH connect to {host}:{port} failed: {e}. If the host key changed \
                 legitimately, remove its entry from known_hosts.json and retry."
            )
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
        anyhow::bail!("SSH authentication failed for {username}@{host}:{port}");
    }

    Ok(handle)
}
