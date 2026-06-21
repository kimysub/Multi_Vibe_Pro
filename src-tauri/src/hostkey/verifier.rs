//! Decision half of the host-key security gate (ported from the Swift
//! `HostKeyVerifier`).
//!
//! Trust-On-First-Use with HARD change-blocking. Holds the target `host:port`
//! plus the last [`Outcome`], and decides against a [`KnownHostsStore`]:
//!   * `Unknown`  -> record the key + ACCEPT (true)        -- first use (TOFU)
//!   * `Match`    -> ACCEPT (true)                         -- already trusted
//!   * `Mismatch` -> REJECT (false), record NOTHING        -- potential MITM
//!
//! A terminal that silently accepts a CHANGED host key is dangerous, so a
//! mismatch is a hard block: the verifier returns `false` and records nothing,
//! leaving the trusted entry intact. The entry is persisted ONLY on accept
//! (first use), satisfying "persist only after consent".
//!
//! Thread-safety note: the Swift original guarded its `_outcome` with an
//! `NSLock`. This port simplifies to single-owner `&mut self` (verifying through
//! `verify(&mut self, ...)`), so no lock is needed.

use super::known_hosts::{KnownHostCheck, KnownHostsStore};

/// What the verifier decided for the presented host key.
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// No prior entry -- the key was recorded and accepted (TOFU first use).
    FirstUse {
        key_type: String,
        fingerprint: String,
    },
    /// The presented key matched the stored trusted key -- accepted.
    Matched {
        key_type: String,
        fingerprint: String,
    },
    /// The presented key DIFFERED from the stored trusted key -- REJECTED.
    /// Both fingerprints are surfaced for an MITM warning.
    Mismatch {
        key_type: String,
        presented_fingerprint: String,
        stored_fingerprint: String,
    },
}

/// Drives Trust-On-First-Use host-key verification for one `host:port`, backed
/// by a persistent [`KnownHostsStore`]. Build one per connection, call
/// [`HostKeyVerifier::verify`] with the presented key, then read
/// [`HostKeyVerifier::outcome`] to decide what to surface in the UI.
pub struct HostKeyVerifier {
    host: String,
    port: u16,
    outcome: Option<Outcome>,
}

impl HostKeyVerifier {
    pub fn new(host: String, port: u16) -> Self {
        Self {
            host,
            port,
            outcome: None,
        }
    }

    /// Implements TOFU against `store`: `Unknown` -> record + accept; `Match` ->
    /// accept; `Mismatch` -> reject (records nothing). Returns `true` on accept
    /// (first-use or matched) and `false` on the hard reject. The recorded entry
    /// is persisted only on the first-use accept.
    pub fn verify(
        &mut self,
        store: &mut KnownHostsStore,
        key_type: &str,
        fingerprint: &str,
    ) -> bool {
        match store.check(&self.host, self.port, key_type, fingerprint) {
            KnownHostCheck::Unknown => {
                // TOFU: persist ONLY now (post-implicit-consent) and accept.
                store.record(&self.host, self.port, key_type, fingerprint);
                self.outcome = Some(Outcome::FirstUse {
                    key_type: key_type.to_string(),
                    fingerprint: fingerprint.to_string(),
                });
                true
            }
            KnownHostCheck::Match => {
                self.outcome = Some(Outcome::Matched {
                    key_type: key_type.to_string(),
                    fingerprint: fingerprint.to_string(),
                });
                true
            }
            KnownHostCheck::Mismatch(stored) => {
                // Hard change-block: reject, persist NOTHING, surface both
                // fingerprints for the MITM warning.
                self.outcome = Some(Outcome::Mismatch {
                    key_type: key_type.to_string(),
                    presented_fingerprint: fingerprint.to_string(),
                    stored_fingerprint: stored.sha256_fingerprint_base64,
                });
                false
            }
        }
    }

    /// The decision made the last time [`verify`](Self::verify) ran, or `None`
    /// if it has not run yet.
    pub fn outcome(&self) -> Option<&Outcome> {
        self.outcome.as_ref()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    fn unique_temp_path() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        std::env::temp_dir().join(format!("hostkey_verifier_test_{pid}_{n}.json"))
    }

    struct TempStore {
        path: PathBuf,
    }

    impl TempStore {
        fn new() -> Self {
            let path = unique_temp_path();
            let _ = fs::remove_file(&path);
            Self { path }
        }
        fn store(&self) -> KnownHostsStore {
            KnownHostsStore::new(self.path.clone())
        }
    }

    impl Drop for TempStore {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.path);
        }
    }

    #[test]
    fn first_use_records_accepts_and_persists() {
        let tmp = TempStore::new();
        let mut store = tmp.store();
        let mut verifier = HostKeyVerifier::new("host.example".to_string(), 22);

        let accepted = verifier.verify(&mut store, "ssh-ed25519", "FP_AAA");
        assert!(accepted);
        assert_eq!(
            verifier.outcome(),
            Some(&Outcome::FirstUse {
                key_type: "ssh-ed25519".to_string(),
                fingerprint: "FP_AAA".to_string(),
            })
        );

        // A fresh store from the SAME path now reports Match -> persistence works.
        let reloaded = tmp.store();
        assert!(reloaded.check("host.example", 22, "ssh-ed25519", "FP_AAA") == KnownHostCheck::Match);
    }

    #[test]
    fn second_verify_with_same_key_is_matched() {
        let tmp = TempStore::new();
        let mut store = tmp.store();
        let mut verifier = HostKeyVerifier::new("host.example".to_string(), 22);

        verifier.verify(&mut store, "ssh-ed25519", "FP_AAA");
        // Capture disk state after the first-use record.
        let after_first = fs::read_to_string(&tmp.path).expect("file exists");

        let accepted = verifier.verify(&mut store, "ssh-ed25519", "FP_AAA");
        assert!(accepted);
        assert_eq!(
            verifier.outcome(),
            Some(&Outcome::Matched {
                key_type: "ssh-ed25519".to_string(),
                fingerprint: "FP_AAA".to_string(),
            })
        );

        // No change on disk for a match.
        let after_second = fs::read_to_string(&tmp.path).expect("file exists");
        assert_eq!(after_first, after_second);
    }

    #[test]
    fn mismatch_rejects_records_nothing_and_surfaces_both_fingerprints() {
        let tmp = TempStore::new();
        let mut store = tmp.store();

        // Trust the original key first.
        let mut first = HostKeyVerifier::new("host.example".to_string(), 22);
        first.verify(&mut store, "ssh-ed25519", "FP_AAA");
        let after_trust = fs::read_to_string(&tmp.path).expect("file exists");

        // A different key is presented for the same host:port.
        let mut second = HostKeyVerifier::new("host.example".to_string(), 22);
        let accepted = second.verify(&mut store, "ssh-ed25519", "FP_BBB");
        assert!(!accepted);
        assert_eq!(
            second.outcome(),
            Some(&Outcome::Mismatch {
                key_type: "ssh-ed25519".to_string(),
                presented_fingerprint: "FP_BBB".to_string(),
                stored_fingerprint: "FP_AAA".to_string(),
            })
        );

        // Stored entry unchanged: records nothing on mismatch.
        let stored = store.lookup("host.example", 22).expect("entry present");
        assert_eq!(stored.sha256_fingerprint_base64, "FP_AAA");
        let after_mismatch = fs::read_to_string(&tmp.path).expect("file exists");
        assert_eq!(after_trust, after_mismatch);
    }

    #[test]
    fn different_port_is_unknown_first_use() {
        let tmp = TempStore::new();
        let mut store = tmp.store();

        let mut v22 = HostKeyVerifier::new("host.example".to_string(), 22);
        v22.verify(&mut store, "ssh-ed25519", "FP_AAA");

        // Same host, different port -> Unknown -> recorded as a fresh first use.
        let mut v2222 = HostKeyVerifier::new("host.example".to_string(), 2222);
        let accepted = v2222.verify(&mut store, "ssh-ed25519", "FP_OTHER");
        assert!(accepted);
        assert_eq!(
            v2222.outcome(),
            Some(&Outcome::FirstUse {
                key_type: "ssh-ed25519".to_string(),
                fingerprint: "FP_OTHER".to_string(),
            })
        );
    }

    #[test]
    fn host_case_insensitive_across_verifiers() {
        let tmp = TempStore::new();
        let mut store = tmp.store();

        let mut upper = HostKeyVerifier::new("Example.Com".to_string(), 22);
        upper.verify(&mut store, "ssh-ed25519", "FP_AAA");

        // A verifier built with a differently-cased host hits the same entry.
        let mut lower = HostKeyVerifier::new("example.com".to_string(), 22);
        let accepted = lower.verify(&mut store, "ssh-ed25519", "FP_AAA");
        assert!(accepted);
        assert_eq!(
            lower.outcome(),
            Some(&Outcome::Matched {
                key_type: "ssh-ed25519".to_string(),
                fingerprint: "FP_AAA".to_string(),
            })
        );
    }

    #[test]
    fn outcome_is_none_before_verify() {
        let verifier = HostKeyVerifier::new("host.example".to_string(), 22);
        assert!(verifier.outcome().is_none());
    }
}
