//! Software SSH key import (plan W1 deliverable #5, ≙ Swift `KeyStore` import
//! half — software keys only in v1; TPM/Secure-Enclave is post-v1).
//!
//! Parses an OpenSSH-format private key (`-----BEGIN OPENSSH PRIVATE KEY-----`)
//! into the russh-native [`PrivateKey`], decrypting it with a passphrase when the
//! PEM is encrypted. The result is exactly what [`super::super::ssh::auth`] feeds
//! into `authenticate_publickey`, so importing a user's existing `id_ed25519`
//! (or `id_rsa`) is the real "how users actually auth" path.
//!
//! This module owns parsing only; OS-vault persistence (keyring / DPAPI) is
//! deferred per the `secrets` module note and `Cargo.toml`.

use std::sync::Arc;

use russh::keys::PrivateKey;

/// Imports an OpenSSH private key from PEM text. If the key is passphrase-
/// encrypted, `passphrase` must be `Some(..)`; an unencrypted key ignores it.
///
/// Returns an `Arc<PrivateKey>` ready for `authenticate_publickey`.
pub fn import_openssh_private_key(
    pem: &str,
    passphrase: Option<&str>,
) -> anyhow::Result<Arc<PrivateKey>> {
    let key = PrivateKey::from_openssh(pem)
        .map_err(|e| anyhow::anyhow!("parse OpenSSH private key: {e}"))?;

    let key = if key.is_encrypted() {
        let pass = passphrase
            .ok_or_else(|| anyhow::anyhow!("private key is encrypted but no passphrase was given"))?;
        key.decrypt(pass)
            .map_err(|e| anyhow::anyhow!("decrypt OpenSSH private key: {e}"))?
    } else {
        key
    };

    Ok(Arc::new(key))
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::ssh_key::LineEnding;
    use russh::keys::{Algorithm, PrivateKey, PrivateKeyWithHashAlg};

    /// Generates an ed25519 key, serializes it to OpenSSH PEM, re-imports it, and
    /// confirms the round-trip preserves the public key — i.e. the imported key
    /// is the same one and usable for publickey auth.
    #[test]
    fn imports_unencrypted_ed25519_and_is_auth_usable() {
        let generated =
            PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).expect("generate ed25519");
        let pem = generated
            .to_openssh(LineEnding::LF)
            .expect("serialize to openssh pem");

        let imported = import_openssh_private_key(pem.as_str(), None).expect("import key");

        // Same key material.
        assert_eq!(
            imported.public_key().to_bytes().unwrap(),
            generated.public_key().to_bytes().unwrap()
        );
        assert_eq!(imported.algorithm(), Algorithm::Ed25519);

        // It can be wrapped exactly as `authenticate_publickey` requires (the
        // type that proves it is auth-usable).
        let _with_hash = PrivateKeyWithHashAlg::new(imported, None);
    }

    /// Round-trips through a passphrase-encrypted PEM: encrypt, then import with
    /// the passphrase.
    #[test]
    fn imports_passphrase_encrypted_ed25519() {
        let generated =
            PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).expect("generate ed25519");
        let encrypted = generated
            .encrypt(&mut rand::rng(), "hunter2")
            .expect("encrypt key");
        let pem = encrypted
            .to_openssh(LineEnding::LF)
            .expect("serialize encrypted pem");

        // Wrong/absent passphrase fails cleanly (no panic).
        assert!(import_openssh_private_key(pem.as_str(), None).is_err());
        assert!(import_openssh_private_key(pem.as_str(), Some("wrong")).is_err());

        // Correct passphrase decrypts to the original key.
        let imported =
            import_openssh_private_key(pem.as_str(), Some("hunter2")).expect("decrypt+import");
        assert_eq!(
            imported.public_key().to_bytes().unwrap(),
            generated.public_key().to_bytes().unwrap()
        );
    }
}
