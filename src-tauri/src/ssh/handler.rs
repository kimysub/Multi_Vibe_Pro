//! russh `client::Handler` wired to the ported host-key TOFU gate (plan W1).
//!
//! `check_server_key` is russh's single hook for host-key trust. We compute the
//! server key's fingerprint, run it through [`HostKeyVerifier`] against a shared
//! [`KnownHostsStore`], and return the boolean russh uses to accept or HARD-fail
//! the handshake. A mismatch returns `false` → the connect future errors out
//! (potential MITM), and nothing is recorded (the verifier's invariant).
//!
//! Fingerprint derivation (must stay consistent across the codebase, plan W1):
//!   SHA-256 over the public key's SSH wire bytes (`PublicKey::to_bytes()`),
//!   base64-encoded with the STANDARD alphabet. The key type is the algorithm's
//!   SSH identifier (e.g. `ssh-ed25519`).

use std::sync::{Arc, Mutex};

use base64::Engine;
use russh::keys::ssh_key::PublicKey;
use sha2::{Digest, Sha256};

use crate::hostkey::known_hosts::KnownHostsStore;
use crate::hostkey::verifier::{HostKeyVerifier, Outcome};

/// Computes the TOFU fingerprint for a presented host key: base64(SHA-256(wire
/// bytes)). Returns `(key_type, fingerprint_base64)`.
pub fn host_key_fingerprint(key: &PublicKey) -> anyhow::Result<(String, String)> {
    let wire = key
        .to_bytes()
        .map_err(|e| anyhow::anyhow!("encode host key: {e}"))?;
    let digest = Sha256::digest(&wire);
    let fingerprint = base64::engine::general_purpose::STANDARD.encode(digest);
    let key_type = key.algorithm().as_str().to_string();
    Ok((key_type, fingerprint))
}

/// The russh client handler. Owns the per-connection [`HostKeyVerifier`] and a
/// shared handle to the [`KnownHostsStore`] (the store is wrapped in `Arc<Mutex>`
/// because the handler is owned by russh's connection task and the store may be
/// shared with the rest of the app).
pub struct ClientHandler {
    verifier: HostKeyVerifier,
    store: Arc<Mutex<KnownHostsStore>>,
    /// The outcome of the most recent `check_server_key` — surfaced for the UI
    /// banner / diagnostics after `connect` returns.
    pub last_outcome: Option<Outcome>,
}

impl ClientHandler {
    pub fn new(host: String, port: u16, store: Arc<Mutex<KnownHostsStore>>) -> Self {
        Self {
            verifier: HostKeyVerifier::new(host, port),
            store,
            last_outcome: None,
        }
    }
}

impl russh::client::Handler for ClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKey,
    ) -> Result<bool, Self::Error> {
        let (key_type, fingerprint) = match host_key_fingerprint(server_public_key) {
            Ok(pair) => pair,
            // A key we cannot even encode is not trustworthy: HARD reject.
            Err(_) => return Ok(false),
        };

        // Lock only for the verify/record step; the store's own mutators persist.
        let accepted = {
            let mut store = self
                .store
                .lock()
                .map_err(|_| russh::Error::Disconnect)?;
            self.verifier.verify(&mut store, &key_type, &fingerprint)
        };
        self.last_outcome = self.verifier.outcome().cloned();
        Ok(accepted)
    }
}
