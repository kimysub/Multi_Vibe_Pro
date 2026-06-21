//! Persistent half of the host-key security gate (ported from the Swift
//! `KnownHostsStore`).
//!
//! A file-backed store mapping `host:port` -> the accepted host key's
//! `{ key_type, sha256_fingerprint_base64 }`. Comparison is fingerprint-based --
//! exactly how a human verifies a host key -- which keeps the gate simple and
//! sufficient for Trust-On-First-Use + hard change-blocking.
//!
//! Persistence: a single JSON file at a caller-supplied path. The store ONLY
//! persists when a key is explicitly recorded (`record`) or removed (`remove`);
//! `check`/`lookup` never mutate, so a changed key never silently overwrites a
//! trusted entry.
//!
//! Thread-safety note: the Swift original guarded its mutable state with an
//! `NSLock`. This Rust port is intended for single-owner / single-threaded use
//! (the `&mut self` mutators enforce that at the type level), so no lock is
//! needed -- callers wrap it in their own synchronization if they share it.

use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// A single trusted host-key record: the key type and its SHA-256 fingerprint
/// (base64), keyed by `host:port` in the store.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct KnownHostEntry {
    pub key_type: String,
    /// SHA-256 of the raw host-key blob, base64-encoded.
    pub sha256_fingerprint_base64: String,
}

/// The result of comparing a presented host key against the store.
#[derive(Clone, Debug, PartialEq)]
pub enum KnownHostCheck {
    /// No entry for this `host:port` -- first use (TOFU should record + accept).
    Unknown,
    /// The stored fingerprint matches the presented one -- accept.
    Match,
    /// An entry exists but the fingerprint differs -- a potential MITM. The
    /// stored (trusted) entry is surfaced so the UI can show both fingerprints.
    Mismatch(KnownHostEntry),
}

/// A persistent, file-backed map of `host:port` -> trusted [`KnownHostEntry`].
///
/// Backed by a JSON file at the path supplied to [`KnownHostsStore::new`]. The
/// internal map is a [`BTreeMap`] so the persisted JSON has sorted keys
/// (matching the Swift `.sortedKeys` output formatting).
pub struct KnownHostsStore {
    file_path: PathBuf,
    entries: BTreeMap<String, KnownHostEntry>,
}

impl KnownHostsStore {
    /// Opens (or creates) a store backed by `file_path`. A missing or unreadable
    /// file starts an empty store (first run).
    pub fn new(file_path: PathBuf) -> Self {
        let entries = Self::load(&file_path);
        Self { file_path, entries }
    }

    // MARK: - Lookup / check

    /// Returns the trusted entry for `host:port`, or `None` if none is recorded.
    pub fn lookup(&self, host: &str, port: u16) -> Option<KnownHostEntry> {
        self.entries.get(&Self::key(host, port)).cloned()
    }

    /// Compares a presented host key against the store WITHOUT mutating it.
    /// `Unknown` -> first use; `Match` -> trusted; `Mismatch(stored)` -> the
    /// presented fingerprint differs from the trusted one (potential MITM).
    pub fn check(&self, host: &str, port: u16, _key_type: &str, fingerprint: &str) -> KnownHostCheck {
        match self.lookup(host, port) {
            None => KnownHostCheck::Unknown,
            Some(stored) => {
                if stored.sha256_fingerprint_base64 == fingerprint {
                    KnownHostCheck::Match
                } else {
                    KnownHostCheck::Mismatch(stored)
                }
            }
        }
    }

    // MARK: - Mutation (each persists immediately)

    /// Records (or overwrites) the trusted entry for `host:port` and persists.
    /// Callers MUST only invoke this after a key has been accepted (TOFU consent
    /// or an explicit override) -- never on a bare mismatch.
    pub fn record(&mut self, host: &str, port: u16, key_type: &str, fingerprint: &str) -> KnownHostEntry {
        let entry = KnownHostEntry {
            key_type: key_type.to_string(),
            sha256_fingerprint_base64: fingerprint.to_string(),
        };
        self.entries.insert(Self::key(host, port), entry.clone());
        self.persist();
        entry
    }

    /// Removes any entry for `host:port` and persists. No-op if absent.
    pub fn remove(&mut self, host: &str, port: u16) {
        self.entries.remove(&Self::key(host, port));
        self.persist();
    }

    // MARK: - Persistence helpers

    /// Composite key. Host is lowercased so `Example.com` and `example.com`
    /// resolve to the same trusted entry.
    fn key(host: &str, port: u16) -> String {
        format!("{}:{}", host.to_lowercase(), port)
    }

    fn load(path: &PathBuf) -> BTreeMap<String, KnownHostEntry> {
        let data = match fs::read(path) {
            Ok(data) => data,
            Err(_) => return BTreeMap::new(),
        };
        serde_json::from_slice(&data).unwrap_or_default()
    }

    /// Writes the whole file atomically: pretty + sorted JSON to a temp sibling,
    /// then renames into place (rename is atomic on the same filesystem). The
    /// parent directory is created if needed. Failures are swallowed, mirroring
    /// the Swift `try?` semantics of the original.
    fn persist(&self) {
        if let Some(parent) = self.file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = match serde_json::to_vec_pretty(&self.entries) {
            Ok(json) => json,
            Err(_) => return,
        };
        let tmp_path = self.file_path.with_extension("json.tmp");
        if fs::write(&tmp_path, &json).is_ok() {
            let _ = fs::rename(&tmp_path, &self.file_path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    // Each test gets a unique temp path so they don't collide.
    fn unique_temp_path() -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        std::env::temp_dir().join(format!("known_hosts_test_{pid}_{n}.json"))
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
    fn record_persists_and_reloads_as_match() {
        let tmp = TempStore::new();
        {
            let mut store = tmp.store();
            store.record("host.example", 22, "ssh-ed25519", "FP_AAA");
        }
        // Fresh store loaded from the SAME path must see the recorded entry.
        let reloaded = tmp.store();
        assert_eq!(
            reloaded.check("host.example", 22, "ssh-ed25519", "FP_AAA"),
            KnownHostCheck::Match
        );
        let entry = reloaded.lookup("host.example", 22).expect("entry present");
        assert_eq!(entry.key_type, "ssh-ed25519");
        assert_eq!(entry.sha256_fingerprint_base64, "FP_AAA");
    }

    #[test]
    fn check_unknown_for_missing_host() {
        let tmp = TempStore::new();
        let store = tmp.store();
        assert_eq!(
            store.check("nope.example", 22, "ssh-rsa", "FP_X"),
            KnownHostCheck::Unknown
        );
    }

    #[test]
    fn check_mismatch_surfaces_stored_entry_without_mutating() {
        let tmp = TempStore::new();
        let mut store = tmp.store();
        store.record("host.example", 22, "ssh-ed25519", "FP_AAA");

        let result = store.check("host.example", 22, "ssh-ed25519", "FP_BBB");
        match result {
            KnownHostCheck::Mismatch(stored) => {
                assert_eq!(stored.sha256_fingerprint_base64, "FP_AAA");
            }
            _ => panic!("expected mismatch"),
        }
        // check() must not have changed anything.
        let entry = store.lookup("host.example", 22).expect("entry present");
        assert_eq!(entry.sha256_fingerprint_base64, "FP_AAA");
    }

    #[test]
    fn host_lookup_is_case_insensitive() {
        let tmp = TempStore::new();
        let mut store = tmp.store();
        store.record("Example.Com", 22, "ssh-ed25519", "FP_AAA");
        assert_eq!(
            store.check("example.com", 22, "ssh-ed25519", "FP_AAA"),
            KnownHostCheck::Match
        );
        assert!(store.lookup("EXAMPLE.COM", 22).is_some());
    }

    #[test]
    fn different_port_is_a_different_entry() {
        let tmp = TempStore::new();
        let mut store = tmp.store();
        store.record("host.example", 22, "ssh-ed25519", "FP_AAA");
        assert_eq!(
            store.check("host.example", 2222, "ssh-ed25519", "FP_AAA"),
            KnownHostCheck::Unknown
        );
    }

    #[test]
    fn remove_deletes_and_persists() {
        let tmp = TempStore::new();
        {
            let mut store = tmp.store();
            store.record("host.example", 22, "ssh-ed25519", "FP_AAA");
            store.remove("host.example", 22);
            assert_eq!(
                store.check("host.example", 22, "ssh-ed25519", "FP_AAA"),
                KnownHostCheck::Unknown
            );
        }
        // Persisted removal must survive a reload.
        let reloaded = tmp.store();
        assert_eq!(
            reloaded.check("host.example", 22, "ssh-ed25519", "FP_AAA"),
            KnownHostCheck::Unknown
        );
    }

    #[test]
    fn persisted_json_is_valid_and_reloadable() {
        let tmp = TempStore::new();
        {
            let mut store = tmp.store();
            store.record("b.example", 22, "ssh-rsa", "FP_B");
            store.record("a.example", 22, "ssh-ed25519", "FP_A");
        }
        // Raw file is valid JSON.
        let raw = fs::read_to_string(&tmp.path).expect("file readable");
        let parsed: BTreeMap<String, KnownHostEntry> =
            serde_json::from_str(&raw).expect("valid JSON");
        assert_eq!(parsed.len(), 2);
        assert!(parsed.contains_key("a.example:22"));
        assert!(parsed.contains_key("b.example:22"));

        // And re-loadable into a fresh store.
        let reloaded = tmp.store();
        assert_eq!(
            reloaded.check("a.example", 22, "ssh-ed25519", "FP_A"),
            KnownHostCheck::Match
        );
        assert_eq!(
            reloaded.check("b.example", 22, "ssh-rsa", "FP_B"),
            KnownHostCheck::Match
        );
    }
}
