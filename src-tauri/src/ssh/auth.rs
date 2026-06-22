//! The SSH authentication ladder (plan W1, ≙ Swift `performSSHAuthentication`).
//!
//! russh frames the wire signature itself (no Mac `rc=-19` double-wrap trap), so
//! this is a thin, typed wrapper over `Handle::authenticate_*`:
//!   * publickey — a software [`PrivateKey`] via `authenticate_publickey`
//!     (wrapped in `PrivateKeyWithHashAlg`, the RSA-hash selection point);
//!   * password  — `authenticate_password`;
//!   * keyboard-interactive — a minimal multi-round start/respond loop, echoing a
//!     single password into every prompt (covers the common 2FA-less PAM case).
//!
//! No method panics on rejection: a server "no" maps to `Ok(AuthOutcome::Failed)`,
//! and only a transport error bubbles up as `Err`.

use std::sync::Arc;

use russh::client::{Handle, KeyboardInteractiveAuthResponse};
use russh::keys::{PrivateKey, PrivateKeyWithHashAlg};

use super::handler::ClientHandler;

/// Typed result of one authentication attempt. `Succeeded`/`Failed` are both the
/// "happy path" (the transport is fine); `Err` is reserved for transport faults.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthOutcome {
    Succeeded,
    Failed,
}

impl AuthOutcome {
    pub fn succeeded(self) -> bool {
        matches!(self, AuthOutcome::Succeeded)
    }
}

/// publickey auth with a software key. `key` is shared (`Arc`) because russh's
/// `PrivateKeyWithHashAlg` takes ownership of an `Arc<PrivateKey>`.
pub async fn authenticate_publickey(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    key: Arc<PrivateKey>,
) -> anyhow::Result<AuthOutcome> {
    // For RSA, pick the strongest hash the server supports; ignored for ed25519.
    let hash_alg = handle.best_supported_rsa_hash().await?.flatten();
    let res = handle
        .authenticate_publickey(username, PrivateKeyWithHashAlg::new(key, hash_alg))
        .await?;
    Ok(if res.success() {
        AuthOutcome::Succeeded
    } else {
        AuthOutcome::Failed
    })
}

/// password auth.
pub async fn authenticate_password(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    password: &str,
) -> anyhow::Result<AuthOutcome> {
    let res = handle.authenticate_password(username, password).await?;
    Ok(if res.success() {
        AuthOutcome::Succeeded
    } else {
        AuthOutcome::Failed
    })
}

/// keyboard-interactive auth: drives the start/respond loop, answering every
/// prompt in each `InfoRequest` with `password`. Caps rounds to avoid an
/// infinite loop against a misbehaving server.
pub async fn authenticate_keyboard_interactive(
    handle: &mut Handle<ClientHandler>,
    username: &str,
    password: &str,
) -> anyhow::Result<AuthOutcome> {
    const MAX_ROUNDS: usize = 16;
    let mut response = handle
        .authenticate_keyboard_interactive_start(username, None)
        .await?;

    for _ in 0..MAX_ROUNDS {
        match response {
            KeyboardInteractiveAuthResponse::Success => return Ok(AuthOutcome::Succeeded),
            KeyboardInteractiveAuthResponse::Failure { .. } => return Ok(AuthOutcome::Failed),
            KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                // One response per prompt; the common case is a single password.
                let answers = prompts.iter().map(|_| password.to_string()).collect();
                response = handle
                    .authenticate_keyboard_interactive_respond(answers)
                    .await?;
            }
        }
    }
    // Too many rounds without a verdict: treat as a clean failure, not a panic.
    Ok(AuthOutcome::Failed)
}
