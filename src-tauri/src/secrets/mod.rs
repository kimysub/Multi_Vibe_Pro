//! OS credential-vault wrapper (≙ Swift `PasswordStore` / `KeyStore` secret
//! half) — **W1 stub.**
//!
//! v1 will store small secrets (SSH passwords, software key scalars) in the OS
//! vault via the `keyring` crate (Windows Credential Manager / macOS Keychain),
//! and route large imported keys (> the CredMan ~2.5 KB blob limit) to a
//! DPAPI-encrypted file (plan Risk #7). The `keyring` dependency + its
//! per-target feature flags are added in W1, alongside the russh auth ladder
//! that consumes these secrets — see `.omc/plans/windows-port-plan.md` (W1).

/// The service name secrets will be filed under in the OS vault.
pub const SERVICE: &str = "com.youngkim.multivibepro";

/// Placeholder seam so callers can be written against `secrets::SecretStore`
/// before W1 wires the real backend.
pub struct SecretStore;
