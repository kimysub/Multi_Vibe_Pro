//! W1 end-to-end SSH tests against the in-process fixture server. Hermetic:
//! ephemeral loopback port, a temp `KnownHostsStore`, no external sshd.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::keys::ssh_key::LineEnding;
use russh::keys::{Algorithm, PrivateKey};
use tokio::sync::mpsc;

use super::connection::{self, AuthParams};
use super::handler::host_key_fingerprint;
use super::pool::ConnectionPool;
use super::reconnect::{classify_disconnect, DisconnectCause, Retryable};
use super::test_fixture::{self, Authorized, RunningFixture};
use crate::hostkey::known_hosts::{KnownHostCheck, KnownHostsStore};
use crate::session::ssh_session::{SshConfig, SshSession};
use crate::session::{Session, SessionEvent};
use crate::tmux::launcher;

const USER: &str = "tester";
const PASSWORD: &str = "s3cr3t-pass";

#[path = "close_tests.rs"]
mod close_tests;

#[path = "../remote/sftp_transfer_tests.rs"]
mod sftp_transfer_tests;

// --- temp store plumbing (mirrors the hostkey unit tests) ---

fn unique_temp_path() -> std::path::PathBuf {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    std::env::temp_dir().join(format!("ssh_w1_test_{pid}_{n}.json"))
}

struct TempStore {
    path: std::path::PathBuf,
}
impl TempStore {
    fn new() -> Self {
        let path = unique_temp_path();
        let _ = std::fs::remove_file(&path);
        Self { path }
    }
    fn shared(&self) -> Arc<Mutex<KnownHostsStore>> {
        Arc::new(Mutex::new(KnownHostsStore::new(self.path.clone())))
    }
}
impl Drop for TempStore {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Builds an `Authorized` whose publickey is `key`.
fn authorized_for(key: &PrivateKey) -> Authorized {
    Authorized {
        public_key_bytes: key.public_key().to_bytes().unwrap(),
        username: USER.to_string(),
        password: PASSWORD.to_string(),
        reject_password: false,
        exec_status: Some(0),
        sftp_root: None,
    }
}

/// Generates an authorized client key + its OpenSSH PEM.
fn client_key_and_pem() -> (PrivateKey, String) {
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let pem = key.to_openssh(LineEnding::LF).unwrap().to_string();
    (key, pem)
}

// =====================================================================
// TOFU
// =====================================================================

#[tokio::test]
async fn tofu_first_connect_records_fingerprint_and_accepts() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let store = tmp.shared();

    let handle = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(client_key)),
        store.clone(),
    )
    .await
    .expect("first connect should accept unknown host key (TOFU)");
    drop(handle);

    // The store recorded the server's fingerprint.
    let (kt, fp) = host_key_fingerprint(&fixture.host_public_key()).unwrap();
    let recorded = {
        let s = store.lock().unwrap();
        s.check("127.0.0.1", fixture.port, &kt, &fp)
    };
    assert_eq!(recorded, KnownHostCheck::Match, "fingerprint must be recorded");

    fixture.shutdown().await;
}

#[tokio::test]
async fn tofu_same_key_reconnect_accepts_silently() {
    let (client_key, _) = client_key_and_pem();
    let host_key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let tmp = TempStore::new();
    let store = tmp.shared();

    // First connect (records).
    let f1 = test_fixture::start_with_host_key(host_key.clone(), authorized_for(&client_key)).await;
    connection::connect(
        "127.0.0.1",
        f1.port,
        USER,
        AuthParams::Key(Arc::new(client_key.clone())),
        store.clone(),
    )
    .await
    .expect("first connect");
    f1.shutdown().await;

    // Second server with the SAME host key, possibly on a new port — but the
    // TOFU key is host:port-scoped, so reuse the same port semantics by binding
    // a fresh listener and asserting against the recorded fingerprint directly.
    let f2 = test_fixture::start_with_host_key(host_key.clone(), authorized_for(&client_key)).await;
    // Pre-seed the store entry for f2's port using the SAME host key fingerprint
    // to model a same-key reconnect to the same logical host.
    let (kt, fp) = host_key_fingerprint(&host_key.public_key().clone()).unwrap();
    {
        let mut s = store.lock().unwrap();
        s.record("127.0.0.1", f2.port, &kt, &fp);
    }
    let handle = connection::connect(
        "127.0.0.1",
        f2.port,
        USER,
        AuthParams::Key(Arc::new(client_key)),
        store.clone(),
    )
    .await
    .expect("reconnect with the same host key must accept");
    drop(handle);
    f2.shutdown().await;
}

#[tokio::test]
async fn tofu_changed_host_key_hard_rejects() {
    let (client_key, _) = client_key_and_pem();
    let tmp = TempStore::new();
    let store = tmp.shared();

    let fixture = test_fixture::start(authorized_for(&client_key)).await;

    // Pre-seed a DIFFERENT trusted key for this host:port (simulating a prior
    // trust of another key) — the live server key will then mismatch.
    let other_host_key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let (kt, fp) = host_key_fingerprint(&other_host_key.public_key().clone()).unwrap();
    {
        let mut s = store.lock().unwrap();
        s.record("127.0.0.1", fixture.port, &kt, &fp);
    }
    let before = std::fs::read_to_string(&tmp.path).unwrap();

    let result = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(client_key)),
        store.clone(),
    )
    .await;

    assert!(result.is_err(), "a changed host key must HARD-reject the connect");
    // Records nothing on mismatch: the stored entry is unchanged.
    let after = std::fs::read_to_string(&tmp.path).unwrap();
    assert_eq!(before, after, "mismatch must record nothing");

    fixture.shutdown().await;
}

// =====================================================================
// Auth ladder
// =====================================================================

#[tokio::test]
async fn auth_authorized_publickey_succeeds() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();

    let handle = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(client_key)),
        tmp.shared(),
    )
    .await;
    assert!(handle.is_ok(), "authorized publickey must succeed");
    fixture.shutdown().await;
}

#[tokio::test]
async fn auth_unauthorized_publickey_fails_cleanly() {
    let (authorized_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&authorized_key)).await;
    let tmp = TempStore::new();

    // A different key the server does NOT authorize.
    let stranger = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let result = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(stranger)),
        tmp.shared(),
    )
    .await;
    assert!(result.is_err(), "unauthorized key must fail (no panic)");
    fixture.shutdown().await;
}

#[tokio::test]
async fn auth_correct_password_succeeds() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();

    let handle = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Password(PASSWORD.to_string()),
        tmp.shared(),
    )
    .await;
    assert!(handle.is_ok(), "correct password must succeed");
    fixture.shutdown().await;
}

#[tokio::test]
async fn auth_keyboard_interactive_completes_multi_round() {
    let (client_key, _) = client_key_and_pem();
    // Server rejects the `password` method outright, so the client's
    // password→keyboard-interactive fallback must drive the KI start/respond
    // loop (the fixture prompts once, then accepts the correct answer).
    let mut authorized = authorized_for(&client_key);
    authorized.reject_password = true;
    let fixture = test_fixture::start(authorized).await;
    let tmp = TempStore::new();

    let handle = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Password(PASSWORD.to_string()),
        tmp.shared(),
    )
    .await;
    assert!(
        handle.is_ok(),
        "keyboard-interactive must complete the multi-round prompt loop"
    );
    fixture.shutdown().await;
}

#[tokio::test]
async fn auth_wrong_password_fails_cleanly() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();

    let result = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Password("wrong-password".to_string()),
        tmp.shared(),
    )
    .await;
    assert!(result.is_err(), "wrong password must fail (no panic)");
    fixture.shutdown().await;
}

// =====================================================================
// Session: exec/echo, resize, close
// =====================================================================

#[tokio::test]
async fn session_exec_marker_round_trips_through_event_sink() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let config = SshConfig {
        host: "127.0.0.1".to_string(),
        port: fixture.port,
        username: USER.to_string(),
        auth: AuthParams::Key(Arc::new(client_key)),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        // The fixture echoes the exec command back as output, so the marker
        // arrives on the channel.
        launch_command: Some("MVP_SSH_MARKER_OK".to_string()),
    };

    let pool = ConnectionPool::new();
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), move |ev| {
        if let SessionEvent::Output(b64) = ev {
            use base64::Engine;
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
    })
    .await
    .expect("spawn ssh session");

    let mut seen = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(500), rx.recv()).await {
            seen.push_str(&chunk);
            if seen.contains("MVP_SSH_MARKER_OK") {
                break;
            }
        }
    }

    session.close().await.expect("close ssh session");
    fixture.shutdown().await;
    assert!(
        seen.contains("MVP_SSH_MARKER_OK"),
        "expected marker through the SSH event sink, got: {seen:?}"
    );
}

#[tokio::test]
async fn session_interactive_echo_resize_and_close() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let config = SshConfig {
        host: "127.0.0.1".to_string(),
        port: fixture.port,
        username: USER.to_string(),
        auth: AuthParams::Key(Arc::new(client_key)),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None, // interactive shell: the fixture echoes data back
    };

    let pool = ConnectionPool::new();
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), move |ev| {
        if let SessionEvent::Output(b64) = ev {
            use base64::Engine;
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
    })
    .await
    .expect("spawn interactive ssh session");

    // resize() must succeed (routes a window_change through the owning task).
    session.resize(120, 40).await.expect("resize ok");

    // write() a marker; the fixture echoes it back through the sink.
    session.write(b"ECHO_ME_42\n").await.expect("write ok");

    let mut seen = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(500), rx.recv()).await {
            seen.push_str(&chunk);
            if seen.contains("ECHO_ME_42") {
                break;
            }
        }
    }
    assert!(
        seen.contains("ECHO_ME_42"),
        "expected echoed write through the SSH event sink, got: {seen:?}"
    );

    // close() tears the session down cleanly (idempotent).
    session.close().await.expect("first close succeeds");
    session.close().await.expect("second close is idempotent");
    fixture.shutdown().await;
}

// =====================================================================
// W3 — connection pool: one connection per (host,port,user), N channels
// =====================================================================

/// Drains decoded `Output` events into an mpsc channel so a test can wait for a
/// marker through the SSH event sink.
fn decoding_sink(
    tx: mpsc::UnboundedSender<String>,
) -> impl Fn(SessionEvent) + Send + 'static {
    move |ev| {
        if let SessionEvent::Output(b64) = ev {
            use base64::Engine;
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
    }
}

/// Waits up to 10s for `needle` to appear across the sink's accumulated output.
async fn await_marker(rx: &mut mpsc::UnboundedReceiver<String>, needle: &str) -> String {
    let mut seen = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(500), rx.recv()).await {
            seen.push_str(&chunk);
            if seen.contains(needle) {
                break;
            }
        }
    }
    seen
}

#[tokio::test]
async fn pool_two_panes_share_one_connection() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let key = Arc::new(client_key);

    // Open two session channels on the same (host,port,user) through the pool.
    let ch1 = pool
        .open_pane(
            "127.0.0.1",
            fixture.port,
            USER,
            AuthParams::Key(key.clone()),
            tmp.shared(),
        )
        .await
        .expect("first pane opens");
    let ch2 = pool
        .open_pane(
            "127.0.0.1",
            fixture.port,
            USER,
            AuthParams::Key(key.clone()),
            tmp.shared(),
        )
        .await
        .expect("second pane reuses the connection");

    // ONE handshake/auth → ONE accepted TCP connection (≙ liveConnectionCount).
    assert_eq!(
        fixture.connection_count(),
        1,
        "two panes to the same host must share ONE connection"
    );
    assert_eq!(pool.entry_count(), 1, "pool holds a single pooled connection");

    drop(ch1);
    drop(ch2);
    fixture.shutdown().await;
}

#[tokio::test]
async fn pool_closing_one_pane_leaves_sibling_alive() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let key = Arc::new(client_key);

    // Sibling A: an interactive shell we will keep open and echo through.
    let (tx_a, mut rx_a) = mpsc::unbounded_channel::<String>();
    let cfg_a = SshConfig {
        host: "127.0.0.1".into(),
        port: fixture.port,
        username: USER.into(),
        auth: AuthParams::Key(key.clone()),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None,
    };
    let session_a = SshSession::spawn_with_sink(cfg_a, &pool, tmp.shared(), decoding_sink(tx_a))
        .await
        .expect("sibling A spawns");

    // Sibling B: another pane on the SAME connection, closed immediately.
    let cfg_b = SshConfig {
        host: "127.0.0.1".into(),
        port: fixture.port,
        username: USER.into(),
        auth: AuthParams::Key(key.clone()),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None,
    };
    let session_b = SshSession::spawn_with_sink(cfg_b, &pool, tmp.shared(), |_| {})
        .await
        .expect("sibling B spawns");

    assert_eq!(fixture.connection_count(), 1, "both panes share one connection");

    // Close B; A must remain usable (the connection is NOT torn down).
    session_b.close().await.expect("close sibling B");

    session_a.write(b"STILL_ALIVE_7\n").await.expect("write to A");
    let seen = await_marker(&mut rx_a, "STILL_ALIVE_7").await;
    assert!(
        seen.contains("STILL_ALIVE_7"),
        "sibling A must survive B's close, got: {seen:?}"
    );

    session_a.close().await.expect("close sibling A");
    fixture.shutdown().await;
}

#[tokio::test]
async fn pool_evicts_dead_connection_so_next_open_reconnects() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let key = Arc::new(client_key);

    let ch = pool
        .open_pane(
            "127.0.0.1",
            fixture.port,
            USER,
            AuthParams::Key(key.clone()),
            tmp.shared(),
        )
        .await
        .expect("initial connect");
    assert!(pool.has_live("127.0.0.1", fixture.port, USER));

    // Kill the transport: shutting down the server closes the russh Handle, so
    // the owning task exits and self-evicts the pool entry.
    drop(ch);
    let port = fixture.port;
    fixture.shutdown().await;

    // Wait (bounded) for the owning task to observe the closed handle and evict.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while pool.has_live("127.0.0.1", port, USER)
        && tokio::time::Instant::now() < deadline
    {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(
        !pool.has_live("127.0.0.1", port, USER),
        "a dead connection must be evicted so the next open reconnects fresh"
    );
}

// =====================================================================
// W4 — reconnect classifier: connect-failure causes map correctly
// =====================================================================

#[tokio::test]
async fn connect_auth_rejection_is_classified_permanent() {
    let (authorized_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&authorized_key)).await;
    let tmp = TempStore::new();

    // A wrong key the server rejects → tagged AuthRejected → Permanent.
    let stranger = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let result = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(stranger)),
        tmp.shared(),
    )
    .await;
    let err = match result {
        Err(e) => e,
        Ok(_) => panic!("unauthorized key must fail"),
    };

    assert_eq!(connection::cause_of(&err), DisconnectCause::AuthRejected);
    assert_eq!(
        classify_disconnect(connection::cause_of(&err)),
        Retryable::Permanent,
        "auth rejection must NOT offer auto-reconnect"
    );
    fixture.shutdown().await;
}

#[tokio::test]
async fn connect_host_key_mismatch_is_classified_permanent() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let store = tmp.shared();

    // Pre-seed a DIFFERENT trusted key for this host:port → the live key mismatches.
    let other = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let (kt, fp) = host_key_fingerprint(&other.public_key().clone()).unwrap();
    {
        let mut s = store.lock().unwrap();
        s.record("127.0.0.1", fixture.port, &kt, &fp);
    }

    let result = connection::connect(
        "127.0.0.1",
        fixture.port,
        USER,
        AuthParams::Key(Arc::new(client_key)),
        store.clone(),
    )
    .await;
    let err = match result {
        Err(e) => e,
        Ok(_) => panic!("host-key mismatch must HARD-reject"),
    };

    assert_eq!(connection::cause_of(&err), DisconnectCause::HostKeyMismatch);
    assert_eq!(
        classify_disconnect(connection::cause_of(&err)),
        Retryable::Permanent,
        "a host-key mismatch (potential MITM) must NEVER auto-retry"
    );
    fixture.shutdown().await;
}

#[tokio::test]
async fn connect_to_dead_port_is_classified_retryable() {
    let tmp = TempStore::new();
    // Bind+immediately drop a listener to get a port that is (almost certainly)
    // not accepting → a transport-level connect failure, not an auth/host-key "no".
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let dead_port = listener.local_addr().unwrap().port();
    drop(listener);

    let stranger = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    let result = connection::connect(
        "127.0.0.1",
        dead_port,
        USER,
        AuthParams::Key(Arc::new(stranger)),
        tmp.shared(),
    )
    .await;
    let err = match result {
        Err(e) => e,
        Ok(_) => panic!("connecting to a dead port must fail"),
    };

    assert_eq!(connection::cause_of(&err), DisconnectCause::TransportDrop);
    assert_eq!(
        classify_disconnect(connection::cause_of(&err)),
        Retryable::Retryable,
        "a transport drop should offer a reconnect affordance"
    );
}

// =====================================================================
// W5 — transparent tmux persistence wire-in
// =====================================================================

#[tokio::test]
async fn persistent_session_sends_expected_tmux_command_for_fixed_id() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();

    const FIXED_ID: &str = "demo-abc123";
    const CWD: &str = "~/persistent project";
    // The fixture echoes the exec command back, so the persistent launch command
    // sent over the wire arrives on the channel verbatim.
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let config = SshConfig {
        host: "127.0.0.1".into(),
        port: fixture.port,
        username: USER.into(),
        auth: AuthParams::Key(Arc::new(client_key)),
        cols: 80,
        rows: 24,
        root_directory: CWD.into(),
        persistent: true,
        tmux_id: Some(FIXED_ID.to_string()),
        launch_command: None, // persistence planning must build the tmux wrapper
    };
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), decoding_sink(tx))
        .await
        .expect("persistent session spawns");

    let expected = launcher::persistent_command(FIXED_ID, CWD);
    let seen = await_marker(&mut rx, &expected).await;
    assert!(
        seen.contains(&expected),
        "the server must receive the exact persistent_command for the fixed id.\n\
         expected substring: {expected:?}\n got: {seen:?}"
    );

    session.close().await.expect("close ssh session");
    fixture.shutdown().await;
}

#[tokio::test]
async fn plain_sessions_with_cwd_share_connection_and_keep_independent_io() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let key = Arc::new(client_key);
    let mut panes = Vec::new();

    // Both panes have a configured cwd. An exec would echo its launch command
    // and close in this fixture; a shell stays open and echoes only our input.
    for cwd in [r"C:\Users\tester\project", "~/second project"] {
        let (tx, rx) = mpsc::unbounded_channel::<String>();
        let config = SshConfig {
            host: "127.0.0.1".into(),
            port: fixture.port,
            username: USER.into(),
            auth: AuthParams::Key(key.clone()),
            cols: 80,
            rows: 24,
            root_directory: cwd.into(),
            persistent: false,
            tmux_id: Some("unused-in-shell-mode".into()),
            launch_command: None,
        };
        let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), decoding_sink(tx))
            .await
            .expect("plain pane spawns with a configured cwd");
        panes.push((session, rx));
    }

    assert_eq!(
        fixture.connection_count(),
        1,
        "panes must reuse one connection"
    );
    for ((session, rx), marker) in panes.iter_mut().zip(["FIRST_PANE\n", "SECOND_PANE\n"]) {
        session.resize(132, 43).await.expect("resize plain pane");
        session
            .write(marker.as_bytes())
            .await
            .expect("write to plain pane");
        assert_eq!(
            await_marker(rx, marker).await,
            marker,
            "shell must echo only input"
        );
    }

    panes[0].0.close().await.expect("close first plain pane");
    let (sibling, rx) = &mut panes[1];
    sibling.resize(90, 30).await.expect("resize surviving pane");
    sibling
        .write(b"SIBLING_ALIVE\n")
        .await
        .expect("write after sibling close");
    assert_eq!(await_marker(rx, "SIBLING_ALIVE\n").await, "SIBLING_ALIVE\n");
    sibling.close().await.expect("close surviving plain pane");
    fixture.shutdown().await;
}

#[tokio::test]
async fn explicit_launch_command_overrides_both_modes_with_cwd() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let key = Arc::new(client_key);

    for persistent in [false, true] {
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        let config = SshConfig {
            host: "127.0.0.1".into(),
            port: fixture.port,
            username: USER.into(),
            auth: AuthParams::Key(key.clone()),
            cols: 80,
            rows: 24,
            root_directory: "~/configured cwd".into(),
            persistent,
            tmux_id: Some("unused-by-override".into()),
            launch_command: Some("EXPLICIT_OVERRIDE".into()),
        };

        let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), decoding_sink(tx))
            .await
            .expect("explicit exec spawns");

        assert_eq!(
            await_marker(&mut rx, "EXPLICIT_OVERRIDE\n").await,
            "EXPLICIT_OVERRIDE\n"
        );
        session.close().await.expect("close explicit launch session");
    }
    fixture.shutdown().await;
}

#[tokio::test]
async fn plain_session_sends_no_tmux_wrapper() {
    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();

    // Plain (non-persistent) path with no working dir: a `request_shell`, NOT an
    // exec. The fixture echoes interactive `data` but never an exec command, so a
    // write round-trips while no tmux wrapper ever appears.
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let config = SshConfig {
        host: "127.0.0.1".into(),
        port: fixture.port,
        username: USER.into(),
        auth: AuthParams::Key(Arc::new(client_key)),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None,
    };
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), decoding_sink(tx))
        .await
        .expect("plain session spawns");

    session.write(b"PLAIN_OK_9\n").await.expect("write");
    let seen = await_marker(&mut rx, "PLAIN_OK_9").await;
    assert!(seen.contains("PLAIN_OK_9"), "plain shell must echo, got: {seen:?}");
    assert!(
        !seen.contains("new-session"),
        "the plain path must send NO tmux wrapper, got: {seen:?}"
    );

    session.close().await.expect("close ssh session");
    fixture.shutdown().await;
}

/// Keep `RunningFixture::new_authorized_client_key` / `random_ed25519_pem`
/// referenced so the fixture's public helpers don't warn as unused.
#[test]
fn fixture_helpers_are_referenced() {
    let (_k, bytes) = RunningFixture::new_authorized_client_key();
    assert!(!bytes.is_empty());
    assert!(test_fixture::random_ed25519_pem().contains("OPENSSH PRIVATE KEY"));
}

// =====================================================================
// Output coalescing — a vim/tmux full-screen redraw arrives as a flood of
// tiny Data packets; drive() must merge them into few Output events
// =====================================================================

#[tokio::test]
async fn session_output_flood_is_coalesced_and_intact() {
    use std::sync::atomic::AtomicUsize;

    let (client_key, _) = client_key_and_pem();
    let fixture = test_fixture::start(authorized_for(&client_key)).await;
    let tmp = TempStore::new();
    let pool = ConnectionPool::new();

    // Count raw Output EVENTS separately from their concatenated bytes: the
    // defect was one IPC event PER SSH packet (webview flood), so the event
    // COUNT is the regression signal, byte integrity the correctness one.
    let events = Arc::new(AtomicUsize::new(0));
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let events_in_sink = events.clone();
    let config = SshConfig {
        host: "127.0.0.1".into(),
        port: fixture.port,
        username: USER.into(),
        auth: AuthParams::Key(Arc::new(client_key)),
        cols: 80,
        rows: 24,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None, // interactive: the fixture echoes each packet back
    };
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), move |ev| {
        if let SessionEvent::Output(b64) = ev {
            events_in_sink.fetch_add(1, Ordering::Relaxed);
            use base64::Engine;
            if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64) {
                let _ = tx.send(String::from_utf8_lossy(&bytes).into_owned());
            }
        }
    })
    .await
    .expect("spawn interactive ssh session");

    // 200 tiny writes → 200 echoed Data packets: the shape of a redraw flood.
    const N: usize = 200;
    for i in 0..N {
        session
            .write(format!("M{i:04};").as_bytes())
            .await
            .expect("write");
    }

    // Wait for the LAST marker, accumulating everything.
    let last = format!("M{:04};", N - 1);
    let mut seen = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    while tokio::time::Instant::now() < deadline {
        if let Ok(Some(chunk)) = tokio::time::timeout(Duration::from_millis(500), rx.recv()).await {
            seen.push_str(&chunk);
            if seen.contains(&last) {
                break;
            }
        }
    }

    // (a) Integrity: every marker arrived, in order.
    let mut pos = 0usize;
    for i in 0..N {
        let marker = format!("M{i:04};");
        match seen[pos..].find(&marker) {
            Some(off) => pos += off + marker.len(),
            None => panic!("marker {marker} missing or out of order; got: {seen:?}"),
        }
    }

    // (b) Coalescing: pre-fix this was exactly N events (one per packet). The
    // bound is deliberately generous (loopback bursts coalesce far harder)
    // so scheduler jitter can't flake it — halving alone proves batching.
    let count = events.load(Ordering::Relaxed);
    assert!(
        count < N / 2,
        "expected coalesced output events (< {}), got {count} — the per-packet \
         IPC flood is back",
        N / 2
    );

    session.close().await.expect("close ssh session");
    fixture.shutdown().await;
}

// =====================================================================
// REAL-sshd diagnosis harness (ignored by default; needs a loopback sshd)
// =====================================================================

/// End-to-end input-path proof against a REAL sshd + REAL vim, exercising the
/// EXACT production spawn shape (request_pty "xterm-256color" + empty modes,
/// request_shell, no tmux, resize after spawn). Typing reaches raw-mode vim iff
/// the saved file round-trips. Setup (any box with sshd + /usr/bin/vim):
///   D=$(mktemp -d); ssh-keygen -q -t ed25519 -f $D/host_key -N ""
///   ssh-keygen -q -t ed25519 -f $D/client_key -N ""
///   cp $D/client_key.pub $D/authorized_keys && chmod 600 $D/authorized_keys
///   printf '%s\n' "Port 42731" "ListenAddress 127.0.0.1" "HostKey $D/host_key" \
///     "PidFile $D/sshd.pid" "AuthorizedKeysFile $D/authorized_keys" \
///     "StrictModes no" "UsePAM no" "PasswordAuthentication no" > $D/sshd_config
///   /usr/sbin/sshd -f $D/sshd_config -E $D/sshd.log
///   MVP_SSHD_PORT=42731 MVP_SSHD_USER=$USER MVP_SSHD_KEY=$D/client_key \
///     cargo test --lib real_sshd_vim_input_round_trips -- --ignored
#[tokio::test]
#[ignore]
async fn real_sshd_vim_input_round_trips() {
    let port: u16 = std::env::var("MVP_SSHD_PORT")
        .expect("MVP_SSHD_PORT")
        .parse()
        .expect("port number");
    let user = std::env::var("MVP_SSHD_USER").expect("MVP_SSHD_USER");
    let pem = std::fs::read_to_string(std::env::var("MVP_SSHD_KEY").expect("MVP_SSHD_KEY"))
        .expect("read client key");
    let key = crate::secrets::key_store::import_openssh_private_key(&pem, None).expect("parse key");

    let tmp = TempStore::new();
    let pool = ConnectionPool::new();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let marker_file = format!("/tmp/mvp_vim_input_test_{}.txt", std::process::id());

    // EXACT production shape (sidebar sends no persistent/tmux_id/launch_command).
    let config = SshConfig {
        host: "127.0.0.1".into(),
        port,
        username: user,
        auth: AuthParams::Key(key),
        cols: 120,
        rows: 30,
        root_directory: String::new(),
        persistent: false,
        tmux_id: None,
        launch_command: None,
    };
    let session = SshSession::spawn_with_sink(config, &pool, tmp.shared(), decoding_sink(tx))
        .await
        .expect("spawn against real sshd");

    // Mirror the frontend's authoritative post-spawn resize.
    session.resize(120, 30).await.expect("resize");
    tokio::time::sleep(Duration::from_millis(800)).await; // let the login shell settle

    // Real vim, clean profile, writing a real file.
    session
        .write(format!("/usr/bin/vim -u NONE -N {marker_file}\n").as_bytes())
        .await
        .expect("launch vim");
    let drew = await_marker(&mut rx, "~").await; // vim's empty-buffer tildes
    assert!(drew.contains('~'), "vim never drew its alt-screen UI: {drew:?}");
    tokio::time::sleep(Duration::from_millis(400)).await;

    // The user gesture under test: insert-mode typing, ESC, :wq.
    session.write(b"iHELLO_FROM_MVP_123").await.expect("type");
    tokio::time::sleep(Duration::from_millis(300)).await;
    session.write(b"\x1b").await.expect("ESC");
    tokio::time::sleep(Duration::from_millis(300)).await;
    session.write(b":wq\r").await.expect(":wq");
    tokio::time::sleep(Duration::from_millis(600)).await;

    // Back at the shell: bracket the file contents with COMPUTED markers — the
    // shell echoes the typed command verbatim, so any literal marker would match
    // the echo before the real output arrives (the first version of this test
    // failed exactly that way while vim had in fact saved the file).
    session
        .write(format!("echo \"RE\"\"SULT[$(cat {marker_file})]$((1300+37))\"\n").as_bytes())
        .await
        .expect("cat");
    let seen = await_marker(&mut rx, "]1337").await;

    session
        .write(format!("rm -f {marker_file}\n").as_bytes())
        .await
        .ok();
    session.close().await.expect("close ssh session");

    assert!(
        seen.contains("RESULT[HELLO_FROM_MVP_123]1337"),
        "typed input did NOT reach vim through the production SSH path; got: {seen:?}"
    );
}
