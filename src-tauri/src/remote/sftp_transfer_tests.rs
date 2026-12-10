//! End-to-end transfer tests: the real `SftpClient`/`run_transfer` against the
//! in-process russh fixture running a filesystem-backed SFTP server. Included
//! from `ssh/tests.rs` so it shares that module's fixture plumbing.

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;

use super::*;
use crate::remote::sftp_transfer::{
    self, ConflictPolicy, Direction, SftpClient, TransferEvent, TransferRequest, TransferStatus,
    CHUNK_BYTES,
};

struct Dirs {
    base: PathBuf,
}

impl Dirs {
    fn new(tag: &str) -> Self {
        static N: AtomicU64 = AtomicU64::new(0);
        let n = N.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!("mvp_sftp_{tag}_{}_{n}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("local")).unwrap();
        std::fs::create_dir_all(base.join("server")).unwrap();
        Self { base }
    }
    fn local(&self) -> PathBuf {
        self.base.join("local")
    }
    /// The server's real path for a remote absolute path (names escaped the
    /// way the fixture stores them, so `\\` and `:` work on Windows too).
    fn server(&self, remote: &str) -> PathBuf {
        test_fixture::sftp_disk_path(&self.base.join("server"), remote)
    }
}

impl Drop for Dirs {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.base);
    }
}

async fn sftp_fixture(dirs: &Dirs) -> (RunningFixture, TempStore, SftpClient) {
    let (key, _) = client_key_and_pem();
    let mut authorized = authorized_for(&key);
    authorized.sftp_root = Some(dirs.base.join("server"));
    let fixture = test_fixture::start(authorized).await;
    let store = TempStore::new();
    let client = SftpClient::open(
        &ConnectionPool::new(),
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(key)),
        store.shared(),
    )
    .await
    .expect("sftp client opens against the fixture");
    (fixture, store, client)
}

fn pattern(len: usize, seed: u8) -> Vec<u8> {
    (0..len).map(|i| (i as u8).wrapping_mul(31).wrapping_add(seed)).collect()
}

fn write(path: &Path, data: &[u8]) {
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, data).unwrap();
}

async fn run(
    client: &SftpClient,
    request: TransferRequest,
    cancel: &AtomicBool,
) -> (TransferStatus, Vec<TransferEvent>) {
    let mut events = Vec::new();
    let mut emit = |e: TransferEvent| events.push(e);
    let status = sftp_transfer::run_transfer(client, request, cancel, &mut emit).await;
    (status, events)
}

fn finished(events: &[TransferEvent]) -> (TransferStatus, u64, u64, u64, Option<String>) {
    match events.last() {
        Some(TransferEvent::Finished { status, bytes_done, files_done, skipped, error }) => {
            (*status, *bytes_done, *files_done, *skipped, error.clone())
        }
        other => panic!("last event must be Finished, got {other:?}"),
    }
}


#[tokio::test]
async fn home_is_resolved_and_listing_is_sorted_without_dot_entries() {
    let dirs = Dirs::new("list");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    assert_eq!(client.home(), test_fixture::SFTP_HOME);
    write(&dirs.server("/home/zeta.txt"), b"12345");
    write(&dirs.server("/home/Alpha/x"), b"");
    write(&dirs.server("/home/beta.md"), b"");

    let (path, entries) = client.list("~").await.unwrap();
    assert_eq!(path, "/home");
    let shown: Vec<_> = entries.iter().map(|e| (e.name.as_str(), e.is_dir, e.size)).collect();
    assert_eq!(
        shown,
        vec![("Alpha", true, None), ("beta.md", false, Some(0)), ("zeta.txt", false, Some(5))]
    );
    let (sub, _) = client.list("Alpha/..").await.unwrap();
    assert_eq!(sub, "/home", "relative paths resolve against home and are canonical");

    let made = client.mkdir("/home", "fresh").await.unwrap();
    assert_eq!(made, "/home/fresh");
    assert!(dirs.server("/home/fresh").is_dir());
    assert!(client.mkdir("/home", "../escape").await.is_err());

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn upload_then_download_round_trips_nested_folders_byte_for_byte() {
    let dirs = Dirs::new("roundtrip");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    let big = pattern(CHUNK_BYTES * 3 + 1234, 3);
    write(&dirs.local().join("proj/big.bin"), &big);
    write(&dirs.local().join("proj/docs/한글 노트.txt"), "안녕 SFTP".as_bytes());
    write(&dirs.local().join("proj/docs/empty"), b"");
    write(&dirs.local().join("single.txt"), b"single");
    let never = AtomicBool::new(false);

    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Upload,
            sources: vec![
                dirs.local().join("proj").to_string_lossy().into_owned(),
                dirs.local().join("single.txt").to_string_lossy().into_owned(),
            ],
            dest_dir: "~".into(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    assert_eq!(status, TransferStatus::Done, "{events:?}");
    let total = big.len() as u64 + "안녕 SFTP".len() as u64 + 6;
    assert_eq!(
        events.first(),
        Some(&TransferEvent::Started { total_bytes: total, total_files: 4 })
    );
    assert_eq!(finished(&events), (TransferStatus::Done, total, 4, 0, None));
    assert_eq!(std::fs::read(dirs.server("/home/proj/big.bin")).unwrap(), big);
    assert_eq!(
        std::fs::read(dirs.server("/home/proj/docs/한글 노트.txt")).unwrap(),
        "안녕 SFTP".as_bytes()
    );
    assert_eq!(std::fs::read(dirs.server("/home/proj/docs/empty")).unwrap(), b"");
    assert_eq!(std::fs::read(dirs.server("/home/single.txt")).unwrap(), b"single");
    // Progress is monotonic and the bytes add up.
    let mut last = 0;
    for e in &events {
        if let TransferEvent::Progress { bytes_done, .. } = e {
            assert!(*bytes_done >= last);
            last = *bytes_done;
        }
    }
    assert_eq!(last, total);

    let back = dirs.base.join("back");
    std::fs::create_dir_all(&back).unwrap();
    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Download,
            sources: vec!["/home/proj".into()],
            dest_dir: back.to_string_lossy().into_owned(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    assert_eq!(status, TransferStatus::Done, "{events:?}");
    assert_eq!(std::fs::read(back.join("proj/big.bin")).unwrap(), big);
    assert_eq!(
        std::fs::read(back.join("proj/docs/한글 노트.txt")).unwrap(),
        "안녕 SFTP".as_bytes()
    );
    assert!(back.join("proj/docs/empty").is_file());

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn skip_keeps_existing_files_and_overwrite_replaces_them() {
    let dirs = Dirs::new("conflict");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    write(&dirs.server("/home/a.txt"), b"remote-old");
    write(&dirs.server("/home/b.txt"), b"remote-b");
    let dest = dirs.local();
    write(&dest.join("a.txt"), b"local-old");
    let never = AtomicBool::new(false);
    let request = |conflict| TransferRequest {
        direction: Direction::Download,
        sources: vec!["/home/a.txt".into(), "/home/b.txt".into()],
        dest_dir: dest.to_string_lossy().into_owned(),
        conflict,
    };

    let (status, events) = run(&client, request(ConflictPolicy::Skip), &never).await;
    assert_eq!(status, TransferStatus::Done);
    let (_, bytes, files, skipped, _) = finished(&events);
    assert_eq!((files, skipped), (1, 1));
    assert_eq!(bytes, 18, "skipped bytes still count so progress reaches 100%");
    assert_eq!(std::fs::read(dest.join("a.txt")).unwrap(), b"local-old");
    assert_eq!(std::fs::read(dest.join("b.txt")).unwrap(), b"remote-b");

    let (status, events) = run(&client, request(ConflictPolicy::Overwrite), &never).await;
    assert_eq!(status, TransferStatus::Done);
    assert_eq!(finished(&events).2, 2);
    assert_eq!(std::fs::read(dest.join("a.txt")).unwrap(), b"remote-old");

    // Upload direction honours Skip too.
    write(&dirs.local().join("b.txt"), b"local-new");
    let (_, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Upload,
            sources: vec![dirs.local().join("b.txt").to_string_lossy().into_owned()],
            dest_dir: "/home".into(),
            conflict: ConflictPolicy::Skip,
        },
        &never,
    )
    .await;
    assert_eq!(finished(&events).3, 1);
    assert_eq!(std::fs::read(dirs.server("/home/b.txt")).unwrap(), b"remote-b");

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn cancel_stops_at_a_chunk_boundary_and_removes_the_partial_file() {
    let dirs = Dirs::new("cancel");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    let big = pattern(CHUNK_BYTES * 8, 9);
    write(&dirs.local().join("big.bin"), &big);
    write(&dirs.server("/home/remote.bin"), &big);

    for direction in [Direction::Upload, Direction::Download] {
        let cancel = AtomicBool::new(false);
        let mut events = Vec::new();
        let (sources, dest_dir) = match direction {
            Direction::Upload => (vec![dirs.local().join("big.bin").to_string_lossy().into_owned()], "/home".to_string()),
            Direction::Download => (vec!["/home/remote.bin".to_string()], dirs.local().to_string_lossy().into_owned()),
        };
        let mut emit = |e: TransferEvent| {
            // Raise the flag once the first chunk has gone through.
            if matches!(e, TransferEvent::Progress { bytes_done, .. } if bytes_done > 0) {
                cancel.store(true, Ordering::SeqCst);
            }
            events.push(e);
        };
        let status = sftp_transfer::run_transfer(
            &client,
            TransferRequest { direction, sources, dest_dir, conflict: ConflictPolicy::Overwrite },
            &cancel,
            &mut emit,
        )
        .await;
        assert_eq!(status, TransferStatus::Cancelled, "{direction:?}: {events:?}");
        let (_, bytes, files, _, error) = finished(&events);
        assert!(bytes < big.len() as u64, "{direction:?} stopped early");
        assert_eq!((files, error), (0, None));
        match direction {
            Direction::Upload => assert!(!dirs.server("/home/big.bin").exists(), "partial upload removed"),
            Direction::Download => assert!(!dirs.local().join("remote.bin").exists(), "partial download removed"),
        }
    }

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn hostile_remote_names_never_leave_the_destination_folder() {
    let dirs = Dirs::new("hostile");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    // A backslash is an ordinary character on the POSIX server but a separator
    // on Windows; the engine must refuse it on every OS.
    write(&dirs.server("/home/tree/ok.txt"), b"ok");
    write(&dirs.server("/home/tree/..\\evil.txt"), b"evil");
    write(&dirs.server("/home/tree/C:evil.txt"), b"evil");
    // Precondition: the server really serves both hostile names (on Windows
    // the fixture can only do so because it escapes them on disk). Without
    // this, a missing file would make "0 written outside" pass vacuously.
    let (_, listed) = client.list("/home/tree").await.unwrap();
    let mut names: Vec<_> = listed.iter().map(|e| e.name.clone()).collect();
    names.sort();
    assert_eq!(names, ["..\\evil.txt", "C:evil.txt", "ok.txt"]);
    let dest = dirs.local().join("dest");
    std::fs::create_dir_all(&dest).unwrap();
    let never = AtomicBool::new(false);

    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Download,
            sources: vec!["/home/tree".into()],
            dest_dir: dest.to_string_lossy().into_owned(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    assert_eq!(status, TransferStatus::Done);
    assert_eq!(finished(&events).3, 2, "both unsafe entries are skipped");
    assert_eq!(std::fs::read(dest.join("tree/ok.txt")).unwrap(), b"ok");
    let leaked: Vec<_> = std::fs::read_dir(&dest).unwrap().filter_map(Result::ok).map(|e| e.file_name()).collect();
    assert_eq!(leaked, vec![std::ffi::OsString::from("tree")]);
    assert!(!dirs.local().join("evil.txt").exists());

    // A source path whose last component is `..` is refused outright.
    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Download,
            sources: vec!["/home/tree/..".into()],
            dest_dir: dest.to_string_lossy().into_owned(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    assert_eq!(status, TransferStatus::Error);
    assert!(finished(&events).4.unwrap().contains("not a file or folder name"));

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn a_missing_source_ends_with_an_error_event() {
    let dirs = Dirs::new("missing");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    let never = AtomicBool::new(false);
    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Download,
            sources: vec!["/home/nope.txt".into()],
            dest_dir: dirs.local().to_string_lossy().into_owned(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    assert_eq!(status, TransferStatus::Error);
    assert_eq!(events.len(), 1, "no Started before the plan succeeds: {events:?}");
    assert!(finished(&events).4.unwrap().contains("/home/nope.txt"));

    client.close().await;
    fixture.shutdown().await;
}

#[cfg(unix)]
#[tokio::test]
async fn a_source_that_cannot_be_opened_never_deletes_the_existing_destination() {
    use std::os::unix::fs::PermissionsExt;
    let dirs = Dirs::new("untouched");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    write(&dirs.server("/home/keep.txt"), b"precious");
    let local = dirs.local().join("keep.txt");
    write(&local, b"new");
    std::fs::set_permissions(&local, std::fs::Permissions::from_mode(0o000)).unwrap();
    if std::fs::read(&local).is_ok() {
        // Running as root: permissions do not stop the read, nothing to test.
        client.close().await;
        fixture.shutdown().await;
        return;
    }
    let never = AtomicBool::new(false);
    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Upload,
            sources: vec![local.to_string_lossy().into_owned()],
            dest_dir: "/home".into(),
            conflict: ConflictPolicy::Overwrite,
        },
        &never,
    )
    .await;
    std::fs::set_permissions(&local, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(status, TransferStatus::Error, "{events:?}");
    assert_eq!(std::fs::read(dirs.server("/home/keep.txt")).unwrap(), b"precious");

    client.close().await;
    fixture.shutdown().await;
}

#[tokio::test]
async fn cancel_is_honoured_while_a_remote_tree_is_being_planned() {
    let dirs = Dirs::new("plancancel");
    let (fixture, _store, client) = sftp_fixture(&dirs).await;
    write(&dirs.server("/home/tree/a/b/c.txt"), b"c");
    let cancel = AtomicBool::new(true);
    let (status, events) = run(
        &client,
        TransferRequest {
            direction: Direction::Download,
            sources: vec!["/home/tree".into()],
            dest_dir: dirs.local().to_string_lossy().into_owned(),
            conflict: ConflictPolicy::Overwrite,
        },
        &cancel,
    )
    .await;
    assert_eq!(status, TransferStatus::Cancelled);
    assert_eq!(events.len(), 1, "stops before Started: {events:?}");
    assert!(!dirs.local().join("tree").exists());

    client.close().await;
    fixture.shutdown().await;
}
