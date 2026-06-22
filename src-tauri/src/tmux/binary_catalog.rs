//! Bundled static tmux binaries + pinned SHA-256 manifest (plan W6, ≙ Swift
//! `TmuxBinaryCatalog`).
//!
//! The provisioning payloads are self-built musl-static tmux binaries that ship
//! IN the app's `resources/tmux/` dir together with `tmux-manifest.json`, whose
//! per-binary SHA-256 was pinned at build time. [`payload`](TmuxBinaryCatalog::payload)
//! re-verifies the bundled bytes against the pin BEFORE they ever leave the device
//! (a corrupt bundle / git-lfs pointer checkout must never reach a user's server);
//! [`TmuxProvisioner`](crate::tmux::provisioner) then verifies the SAME pin again
//! on the remote after the upload (the dual-hash gate, Architecture §4.6 R11).
//!
//! Resource resolution: at runtime the resources dir comes from Tauri's resolved
//! resource path (see [`new`](TmuxBinaryCatalog::new)); tests construct the
//! catalog directly against the repo's `src-tauri/resources/tmux/`.

use std::path::{Path, PathBuf};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::tmux::provisioner::HostInfo;

/// One manifest entry: a per-platform bundled binary + its build-time SHA-256.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct Entry {
    /// `HostInfo::OS` rendered ("Linux" / "Darwin").
    pub os: String,
    /// `HostInfo::Arch` rendered ("x86_64" / "arm64").
    pub arch: String,
    /// File name within the resources dir (e.g. `tmux-linux-x86_64`).
    pub file: String,
    /// Build-time pin (lowercase hex).
    pub sha256: String,
}

/// The decoded `tmux-manifest.json`: the pinned tmux version + per-platform entries.
#[derive(Debug, Clone, Deserialize)]
pub struct Manifest {
    #[serde(rename = "tmuxVersion")]
    pub tmux_version: String,
    pub binaries: Vec<Entry>,
}

/// Catalog/integrity failures (distinct from transport errors): the bundle is
/// missing a file, or its bytes do not hash to the manifest pin.
#[derive(Debug, PartialEq, Eq)]
pub enum CatalogError {
    /// The manifest could not be read or decoded from the resources dir.
    ManifestUnavailable(String),
    /// The manifest lists a file the resources dir does not contain.
    MissingPayload { file: String },
    /// Bundled payload bytes do not hash to the manifest pin (corrupt bundle /
    /// git-lfs pointer checkout). Surfaced so a retry can't silently ship a bad
    /// binary.
    CorruptPayload {
        file: String,
        expected: String,
        actual: String,
    },
}

impl std::fmt::Display for CatalogError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            CatalogError::ManifestUnavailable(why) => {
                write!(f, "tmux manifest unavailable: {why}")
            }
            CatalogError::MissingPayload { file } => {
                write!(f, "bundled tmux payload missing: {file}")
            }
            CatalogError::CorruptPayload {
                file,
                expected,
                actual,
            } => write!(
                f,
                "bundled tmux payload {file} is corrupt: expected sha256 {expected}, got {actual}"
            ),
        }
    }
}

impl std::error::Error for CatalogError {}

/// The bundled-binary catalog. Holds the decoded manifest and the resources dir
/// the payload files live in.
pub struct TmuxBinaryCatalog {
    manifest: Manifest,
    resources_dir: PathBuf,
}

impl TmuxBinaryCatalog {
    /// Loads the manifest from `<resources_dir>/tmux-manifest.json`. Returns
    /// `ManifestUnavailable` (not a panic) when the bundle has no catalog —
    /// provisioning is then simply unavailable (honest degradation; the launcher's
    /// plain-shell fallback is unchanged).
    pub fn new(resources_dir: impl Into<PathBuf>) -> Result<Self, CatalogError> {
        let resources_dir = resources_dir.into();
        let manifest_path = resources_dir.join("tmux-manifest.json");
        let bytes = std::fs::read(&manifest_path)
            .map_err(|e| CatalogError::ManifestUnavailable(format!("{}: {e}", manifest_path.display())))?;
        let manifest: Manifest = serde_json::from_slice(&bytes)
            .map_err(|e| CatalogError::ManifestUnavailable(format!("decode: {e}")))?;
        Ok(Self {
            manifest,
            resources_dir,
        })
    }

    /// The pinned tmux version string (e.g. "3.5a").
    pub fn tmux_version(&self) -> &str {
        &self.manifest.tmux_version
    }

    /// All manifest entries (for the bundled-asset-integrity test).
    pub fn entries(&self) -> &[Entry] {
        &self.manifest.binaries
    }

    /// The manifest entry covering `host`, or `None` when the platform is not
    /// covered (e.g. Darwin — macOS hosts manage tmux themselves).
    pub fn entry_for(&self, host: &HostInfo) -> Option<&Entry> {
        self.manifest
            .binaries
            .iter()
            .find(|e| e.os == host.os.as_str() && e.arch == host.arch.as_str())
    }

    /// The pinned SHA-256 for `host`'s platform, or `None` when uncovered.
    pub fn pinned_sha256(&self, host: &HostInfo) -> Option<&str> {
        self.entry_for(host).map(|e| e.sha256.as_str())
    }

    /// Loads AND locally verifies the payload for `host`.
    ///   - `Ok(None)`  → platform not covered (caller keeps the honest "persistence
    ///                   unavailable" path).
    ///   - `Ok(Some)`  → `(bytes, pinned_sha256_lowercase)`, bytes verified.
    ///   - `Err(...)`  → catalog corruption (surface it — a retry can't fix a bad
    ///                   bundle).
    pub fn payload(&self, host: &HostInfo) -> Result<Option<(Vec<u8>, String)>, CatalogError> {
        let Some(entry) = self.entry_for(host) else {
            return Ok(None);
        };
        let path = self.resources_dir.join(&entry.file);
        let data = std::fs::read(&path).map_err(|_| CatalogError::MissingPayload {
            file: entry.file.clone(),
        })?;
        let pin = entry.sha256.to_lowercase();
        let actual = sha256_hex(&data);
        if actual != pin {
            return Err(CatalogError::CorruptPayload {
                file: entry.file.clone(),
                expected: pin,
                actual,
            });
        }
        Ok(Some((data, pin)))
    }

    /// PURE decision for the install affordance: offer ONLY when the probe
    /// HONESTLY reported tmux absent (`Some(false)`, not `None`/unknown) AND the
    /// catalog covers the detected platform (≙ Swift `shouldOfferInstall`).
    pub fn should_offer_install(tmux_present: Option<bool>, entry_available: bool) -> bool {
        tmux_present == Some(false) && entry_available
    }
}

/// Lowercase-hex SHA-256 of `data` — the digest both hash gates compare against
/// the build-time pin (shared with [`crate::tmux::provisioner`]).
pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    let mut s = String::with_capacity(digest.len() * 2);
    for byte in digest {
        s.push_str(&format!("{byte:02x}"));
    }
    s
}

/// The repo's bundled resources dir (`<crate>/resources/tmux`), resolved at
/// COMPILE time via `CARGO_MANIFEST_DIR`. Tests read the real bundled assets from
/// here; the runtime app resolves its copy via Tauri's resource path instead.
pub fn repo_resources_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("tmux")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tmux::provisioner::{Arch, Os};

    fn catalog() -> TmuxBinaryCatalog {
        TmuxBinaryCatalog::new(repo_resources_dir()).expect("manifest loads from repo resources")
    }

    /// THE asset-integrity test (plan W6): every bundled binary's ACTUAL SHA-256
    /// (computed here from the file bytes) matches its manifest pin. This proves
    /// the shipped bytes are exactly the pinned ones — the local half of the dual-
    /// hash gate, validated against the real files in `src-tauri/resources/tmux/`.
    #[test]
    fn bundled_binaries_match_manifest_pins() {
        let cat = catalog();
        assert!(
            !cat.entries().is_empty(),
            "manifest must list at least one binary"
        );
        for entry in cat.entries() {
            let path = repo_resources_dir().join(&entry.file);
            let bytes = std::fs::read(&path)
                .unwrap_or_else(|e| panic!("bundled binary {} unreadable: {e}", entry.file));
            let actual = sha256_hex(&bytes);
            assert_eq!(
                actual,
                entry.sha256.to_lowercase(),
                "bundled {} sha256 must match manifest pin",
                entry.file
            );
        }
    }

    #[test]
    fn manifest_pins_the_expected_version_and_platforms() {
        let cat = catalog();
        assert_eq!(cat.tmux_version(), "3.5a");
        // Both covered Linux platforms are present.
        let x86 = HostInfo {
            os: Os::Linux,
            arch: Arch::X86_64,
        };
        let arm = HostInfo {
            os: Os::Linux,
            arch: Arch::Arm64,
        };
        assert!(cat.entry_for(&x86).is_some(), "Linux x86_64 covered");
        assert!(cat.entry_for(&arm).is_some(), "Linux arm64 covered");
    }

    #[test]
    fn darwin_is_uncovered_so_payload_is_none() {
        let cat = catalog();
        let mac = HostInfo {
            os: Os::Darwin,
            arch: Arch::Arm64,
        };
        assert!(cat.entry_for(&mac).is_none());
        assert_eq!(cat.payload(&mac).unwrap(), None);
        assert_eq!(cat.pinned_sha256(&mac), None);
    }

    #[test]
    fn payload_loads_and_verifies_for_covered_platform() {
        let cat = catalog();
        let x86 = HostInfo {
            os: Os::Linux,
            arch: Arch::X86_64,
        };
        let (bytes, pin) = cat.payload(&x86).unwrap().expect("covered → payload");
        assert!(!bytes.is_empty());
        // The returned pin equals both the computed hash and the manifest pin.
        assert_eq!(pin, sha256_hex(&bytes));
        assert_eq!(Some(pin.as_str()), cat.pinned_sha256(&x86));
    }

    #[test]
    fn corrupt_payload_is_a_typed_error() {
        // A manifest whose pin deliberately mismatches the real file bytes → the
        // local gate must reject it (the corrupt-bundle / git-lfs-pointer case).
        let manifest = Manifest {
            tmux_version: "3.5a".into(),
            binaries: vec![Entry {
                os: "Linux".into(),
                arch: "x86_64".into(),
                file: "tmux-linux-x86_64".into(),
                sha256: "0".repeat(64),
            }],
        };
        let cat = TmuxBinaryCatalog {
            manifest,
            resources_dir: repo_resources_dir(),
        };
        let x86 = HostInfo {
            os: Os::Linux,
            arch: Arch::X86_64,
        };
        match cat.payload(&x86) {
            Err(CatalogError::CorruptPayload { file, .. }) => {
                assert_eq!(file, "tmux-linux-x86_64");
            }
            other => panic!("expected CorruptPayload, got {other:?}"),
        }
    }

    #[test]
    fn missing_payload_is_a_typed_error() {
        let manifest = Manifest {
            tmux_version: "3.5a".into(),
            binaries: vec![Entry {
                os: "Linux".into(),
                arch: "x86_64".into(),
                file: "tmux-does-not-exist".into(),
                sha256: "0".repeat(64),
            }],
        };
        let cat = TmuxBinaryCatalog {
            manifest,
            resources_dir: repo_resources_dir(),
        };
        let x86 = HostInfo {
            os: Os::Linux,
            arch: Arch::X86_64,
        };
        assert_eq!(
            cat.payload(&x86),
            Err(CatalogError::MissingPayload {
                file: "tmux-does-not-exist".into()
            })
        );
    }

    #[test]
    fn should_offer_install_only_on_honest_absent_and_covered() {
        assert!(TmuxBinaryCatalog::should_offer_install(Some(false), true));
        // Unknown probe → never offer (no false claim).
        assert!(!TmuxBinaryCatalog::should_offer_install(None, true));
        // Present → nothing to install.
        assert!(!TmuxBinaryCatalog::should_offer_install(Some(true), true));
        // Absent but uncovered platform → can't honestly offer.
        assert!(!TmuxBinaryCatalog::should_offer_install(Some(false), false));
    }
}
