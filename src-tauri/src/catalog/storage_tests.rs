use super::*;

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!(
            "mvp-catalog-storage-{}-{}",
            std::process::id(),
            UNIQUE_FILE_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).expect("create test directory");
        Self(path)
    }

    fn catalog_path(&self) -> PathBuf {
        self.0.join("catalog.json")
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn failed_interrupted_restore_blocks_automatic_save_and_authorized_recovery_preserves_original() {
    // Given: valid original bytes left in the replacement backup with no primary catalog.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    let replacement_backup = replace_backup(&path);
    let original = br#"{"projects":[],"sidebar_width":321}"#;
    fs::write(&replacement_backup, original).expect("write interrupted replacement fixture");

    // When: startup restoration fails while the backup is transiently obstructed.
    let failed_load = load_with_restore(&path, |_, _| {
        Err(std::io::Error::new(
            ErrorKind::PermissionDenied,
            "injected restore obstruction",
        ))
    });

    // Then: recovery is required and a later ordinary save cannot consume the original.
    assert!(matches!(
        failed_load,
        CatalogLoadResult::RecoveryRequired {
            reason: CatalogLoadFailure::Unreadable,
            ..
        }
    ));
    assert!(save(&Catalog::default(), &path, false).is_err());
    assert!(!path.exists());
    assert_eq!(
        fs::read(&replacement_backup).expect("read unresolved original"),
        original
    );

    // When: the fault clears and stale in-memory recovery state is authorized to replace it.
    let report = save(&Catalog::default(), &path, true).expect("authorized recovery save");

    // Then: even valid recovered bytes are preserved exactly and their path is reported.
    let preserved = report
        .preserved_catalog_path
        .expect("authorized recovery reports preserved original");
    assert_eq!(
        fs::read(preserved).expect("read reported preserved original"),
        original
    );
}

#[test]
fn fresh_load_after_failed_restore_restores_valid_catalog_state() {
    // Given: a failed restore left valid original bytes in the replacement backup.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    let replacement_backup = replace_backup(&path);
    let original = br#"{"projects":[],"sidebar_width":321}"#;
    fs::write(&replacement_backup, original).expect("write interrupted replacement fixture");
    let failed_load = load_with_restore(&path, |_, _| {
        Err(std::io::Error::new(
            ErrorKind::PermissionDenied,
            "injected restore obstruction",
        ))
    });
    assert!(matches!(
        failed_load,
        CatalogLoadResult::RecoveryRequired { .. }
    ));

    // When: the obstruction clears and the application performs a fresh load.
    let CatalogLoadResult::Loaded { catalog } = load(&path) else {
        panic!("fresh load must restore the interrupted catalog");
    };

    // Then: the fresh state and exact original bytes are observed before any save.
    assert_eq!(catalog.sidebar_width, Some(321));
    assert_eq!(fs::read(&path).expect("read restored original"), original);
    assert!(!replacement_backup.exists());
}

#[test]
fn corrupt_catalog_is_preserved_until_deliberate_recovery_save() {
    // Given: a test-owned catalog containing malformed bytes.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    let original = b"{ definitely-not-json";
    fs::write(&path, original).expect("write corrupt fixture");
    assert!(matches!(
        load(&path),
        CatalogLoadResult::RecoveryRequired {
            reason: CatalogLoadFailure::Corrupt,
            ..
        }
    ));

    // When: an automatic save is attempted.
    let automatic = save(&Catalog::default(), &path, false);

    // Then: replacement is rejected and the original bytes remain exact.
    assert!(automatic.is_err());
    assert_eq!(fs::read(&path).expect("read original"), original);
}

#[test]
fn deliberate_recovery_preserves_corrupt_bytes_before_replacement() {
    // Given: a test-owned corrupt catalog.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    let original = b"{ definitely-not-json";
    fs::write(&path, original).expect("write corrupt fixture");

    // When: the caller explicitly confirms a recovery replacement.
    let report = save(&Catalog::default(), &path, true).expect("confirmed recovery save");

    // Then: the reported backup is exact and the replacement loads.
    let backup = report
        .preserved_catalog_path
        .expect("recovery reports preserved path");
    assert_eq!(fs::read(backup).expect("read preserved bytes"), original);
    assert!(matches!(load(&path), CatalogLoadResult::Loaded { .. }));
}

#[test]
fn recovery_after_transient_load_failure_preserves_valid_existing_bytes() {
    // Given: readable valid bytes that a transient native load failure did not return.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    let original = br#"{"projects":[],"sidebar_width":321}"#;
    fs::write(&path, original).expect("write valid fixture");

    // When: the user confirms replacement from the recovery-blocked frontend.
    let report = save(&Catalog::default(), &path, true).expect("confirmed recovery save");

    // Then: the valid original is preserved exactly before replacement.
    let backup = report
        .preserved_catalog_path
        .expect("recovery reports preserved path");
    assert_eq!(fs::read(backup).expect("read preserved bytes"), original);
}

#[test]
fn atomic_replacement_round_trips_latest_snapshot_without_temp_files() {
    // Given: a valid catalog saved in a test-owned directory.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    save(&Catalog::default(), &path, false).expect("initial save");
    let changed = Catalog {
        sidebar_width: Some(444),
        file_panel_width: Some(777),
        file_panel_visible: Some(true),
        ..Catalog::default()
    };

    // When: the latest snapshot replaces the first.
    save(&changed, &path, false).expect("replacement save");

    // Then: the latest values load and replacement artifacts are absent.
    let CatalogLoadResult::Loaded { catalog } = load(&path) else {
        panic!("replacement must load");
    };
    assert_eq!(catalog.sidebar_width, Some(444));
    assert_eq!(catalog.file_panel_width, Some(777));
    assert_eq!(catalog.file_panel_visible, Some(true));
    assert!(!replace_backup(&path).exists());
    assert_eq!(
        fs::read_dir(&directory.0)
            .expect("list test directory")
            .count(),
        1
    );
}

#[test]
fn unreadable_catalog_returns_recovery_metadata_instead_of_blank_data() {
    // Given: a directory where a catalog file is expected.
    let directory = TestDirectory::new();
    let path = directory.catalog_path();
    fs::create_dir(&path).expect("create unreadable catalog fixture");

    // When: the path is loaded.
    let result = load(&path);

    // Then: callers receive recovery metadata, never a blank loaded catalog.
    assert!(matches!(
        result,
        CatalogLoadResult::RecoveryRequired {
            reason: CatalogLoadFailure::Unreadable,
            ..
        }
    ));
}
