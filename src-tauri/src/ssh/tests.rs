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
use super::test_fixture::{self, Authorized, RunningFixture};
use crate::hostkey::known_hosts::{KnownHostCheck, KnownHostsStore};
use crate::session::ssh_session::{SshConfig, SshSession};
use crate::session::{Session, SessionEvent};

const USER: &str = "tester";
const PASSWORD: &str = "s3cr3t-pass";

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
        // The fixture echoes the exec command back as output, so the marker
        // arrives on the channel.
        launch_command: Some("MVP_SSH_MARKER_OK".to_string()),
    };

    let session = SshSession::spawn_with_sink(config, tmp.shared(), move |ev| {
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

    session.close().await;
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
        launch_command: None, // interactive shell: the fixture echoes data back
    };

    let session = SshSession::spawn_with_sink(config, tmp.shared(), move |ev| {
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
    session.close().await;
    session.close().await;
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
