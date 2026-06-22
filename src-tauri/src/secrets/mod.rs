//! OS credential-vault wrapper (≙ Swift `PasswordStore` / `KeyStore` secret
//! half) — **W1 stub.**
//!
//! W1 delivered key IMPORT (`key_store`). OS-vault PERSISTENCE is still
//! DEFERRED: a later milestone will store small secrets (SSH passwords, software
//! key scalars) in the OS vault via the `keyring` crate (Windows Credential
//! Manager / macOS Keychain), and route large imported keys (> the CredMan
//! ~2.5 KB blob limit) to a DPAPI-encrypted file (plan Risk #7). The `keyring`
//! dependency + its per-target feature flags are not wired yet (keyring 4's
//! platform features are version-sensitive) — see `.omc/plans/windows-port-plan.md`.

/// Software SSH key import (W1): parse/decrypt an OpenSSH private key into the
/// russh-native type for publickey auth. OS-vault persistence stays deferred.
pub mod key_store;

/// The service name secrets will be filed under in the OS vault.
pub const SERVICE: &str = "com.youngkim.multivibepro";

/// Placeholder seam so callers can be written against `secrets::SecretStore`
/// before a later milestone wires the real OS-vault backend.
pub struct SecretStore;
