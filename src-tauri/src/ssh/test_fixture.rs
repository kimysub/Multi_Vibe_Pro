//! A hermetic in-process russh SERVER for W1 tests (modeled on the russh
//! `echoserver.rs` example). No external sshd, no network beyond loopback, an
//! ephemeral port.
//!
//! It authorizes ONE known public key and ONE password (and answers the same
//! password over keyboard-interactive), accepts pty/shell/exec, and echoes data
//! back so a test can assert a marker round-trips through the client session's
//! event sink. For `exec`, it writes the command bytes back (so an `echo MARKER`
//! launch command produces `MARKER` on the channel) and sends a clean exit.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use russh::keys::ssh_key::{self, LineEnding};
use russh::keys::{Algorithm, PrivateKey, PublicKey};
use russh::server::{self, Auth, Handler, Msg, RunningServerHandle, Server as _, Session};
use russh::MethodKind;
use russh::{Channel, ChannelId, MethodSet};
use tokio::net::TcpListener;

/// What the fixture server will accept.
#[derive(Clone)]
pub struct Authorized {
    /// The single public key authorized for publickey auth (SSH wire bytes).
    pub public_key_bytes: Vec<u8>,
    pub username: String,
    pub password: String,
    /// When true the `password` method is always rejected, forcing the client's
    /// password→keyboard-interactive fallback (the `password` is still accepted
    /// over keyboard-interactive). Lets a test exercise the KI rung directly.
    pub reject_password: bool,
    pub exec_status: Option<u32>,
}

/// A running test server: its bound port, its host key (so tests can craft a
/// matching/mismatching key for the TOFU cases), a shutdown handle, and a counter
/// of accepted TCP connections (one `new_client` call per connection) so a test
/// can assert the W3 connection pool collapses N panes onto ONE connection.
pub struct RunningFixture {
    pub port: u16,
    pub host_key: PrivateKey,
    handle: RunningServerHandle,
    connection_count: Arc<AtomicUsize>,
}

impl RunningFixture {
    /// Generates a fresh ed25519 PEM authorized client key — convenience for the
    /// publickey-auth happy path.
    pub fn new_authorized_client_key() -> (PrivateKey, Vec<u8>) {
        let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
        let pub_bytes = key.public_key().to_bytes().unwrap();
        (key, pub_bytes)
    }

    /// Serialize the server's host key to OpenSSH PEM (for crafting a matching
    /// PublicKey in TOFU assertions, though tests usually use the fingerprint).
    pub fn host_public_key(&self) -> PublicKey {
        self.host_key.public_key().clone()
    }

    pub async fn shutdown(self) {
        // `server::Handle::shutdown` is synchronous (signals the accept loop).
        self.handle.shutdown("test over".into());
    }

    /// Number of TCP connections the server has accepted (≙ the Swift
    /// `liveConnectionCount`). Two panes sharing one pooled russh `Handle` show
    /// `1` here (plan W3 AC2).
    pub fn connection_count(&self) -> usize {
        self.connection_count.load(Ordering::SeqCst)
    }
}

/// Binds 127.0.0.1:0, serves on a background task with the given host key, and
/// returns the bound port + a shutdown handle. Passing the host key in lets a
/// test reuse the SAME key across "reconnect" or vary it for the mismatch case.
pub async fn start_with_host_key(host_key: PrivateKey, authorized: Authorized) -> RunningFixture {
    let mut methods = MethodSet::empty();
    methods.push(MethodKind::PublicKey);
    methods.push(MethodKind::Password);
    methods.push(MethodKind::KeyboardInteractive);

    let config = server::Config {
        auth_rejection_time: std::time::Duration::from_millis(1),
        auth_rejection_time_initial: Some(std::time::Duration::from_millis(0)),
        keys: vec![host_key.clone()],
        methods,
        ..Default::default()
    };
    let config = Arc::new(config);

    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();

    // `run_on_socket`'s future borrows both `&mut server` and `&listener`, so
    // they must live for the task's lifetime. Move both INTO the task, run there,
    // and hand the shutdown handle back over a oneshot.
    let authorized = Arc::new(authorized);
    let connection_count = Arc::new(AtomicUsize::new(0));
    let server_count = connection_count.clone();
    let (handle_tx, handle_rx) = tokio::sync::oneshot::channel::<RunningServerHandle>();
    tokio::spawn(async move {
        let mut server = FixtureServer {
            authorized,
            connection_count: server_count,
        };
        let running = server.run_on_socket(config, &listener);
        let _ = handle_tx.send(running.handle());
        let _ = running.await;
        // Keep `listener` alive until the server future ends.
        drop(listener);
    });
    let handle = handle_rx.await.expect("fixture server started");

    RunningFixture {
        port,
        host_key,
        handle,
        connection_count,
    }
}

/// Generates a fresh ed25519 host key and starts the fixture.
pub async fn start(authorized: Authorized) -> RunningFixture {
    let host_key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    start_with_host_key(host_key, authorized).await
}

#[derive(Clone)]
struct FixtureServer {
    authorized: Arc<Authorized>,
    connection_count: Arc<AtomicUsize>,
}

impl server::Server for FixtureServer {
    type Handler = FixtureHandler;
    fn new_client(&mut self, _: Option<std::net::SocketAddr>) -> FixtureHandler {
        // One `new_client` per accepted TCP connection — the pool-sharing counter.
        self.connection_count.fetch_add(1, Ordering::SeqCst);
        FixtureHandler {
            authorized: self.authorized.clone(),
        }
    }
}

struct FixtureHandler {
    authorized: Arc<Authorized>,
}

impl Handler for FixtureHandler {
    type Error = russh::Error;

    async fn auth_publickey(
        &mut self,
        user: &str,
        public_key: &PublicKey,
    ) -> Result<Auth, Self::Error> {
        let presented = public_key.to_bytes().unwrap_or_default();
        if user == self.authorized.username && presented == self.authorized.public_key_bytes {
            Ok(Auth::Accept)
        } else {
            Ok(Auth::reject())
        }
    }

    async fn auth_password(&mut self, user: &str, password: &str) -> Result<Auth, Self::Error> {
        if self.authorized.reject_password {
            return Ok(Auth::reject());
        }
        if user == self.authorized.username && password == self.authorized.password {
            Ok(Auth::Accept)
        } else {
            Ok(Auth::reject())
        }
    }

    async fn auth_keyboard_interactive<'a>(
        &'a mut self,
        user: &str,
        _submethods: &str,
        response: Option<server::Response<'a>>,
    ) -> Result<Auth, Self::Error> {
        // First call (no response yet) → prompt once for the password.
        let Some(mut response) = response else {
            return Ok(Auth::Partial {
                name: "".into(),
                instructions: "".into(),
                prompts: std::borrow::Cow::Owned(vec![("Password: ".into(), false)]),
            });
        };
        // Subsequent call carries the user's answer(s). `Response` iterates
        // `Bytes` directly (the wire's "responses" array).
        let answer = response
            .next()
            .map(|b| String::from_utf8_lossy(&b).into_owned())
            .unwrap_or_default();
        if user == self.authorized.username && answer == self.authorized.password {
            Ok(Auth::Accept)
        } else {
            Ok(Auth::reject())
        }
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<Msg>,
        _session: &mut Session,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }

    async fn pty_request(
        &mut self,
        channel: ChannelId,
        _term: &str,
        _col_width: u32,
        _row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _modes: &[(russh::Pty, u32)],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    // A real shell exits when its stdin closes, which is what makes the server
    // send CHANNEL_CLOSE back. russh 0.61 drops the channel from its encrypted
    // state BEFORE calling `channel_close`, so replying from there is a silent
    // no-op — the reply has to come from the EOF that precedes it.
    async fn channel_eof(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let _ = session.close(channel);
        Ok(())
    }

    async fn exec_request(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        // Echo the command back as its "output" so a launch command like
        // `echo MARKER` surfaces MARKER on the client channel, then exit cleanly.
        if let Some(status) = self.authorized.exec_status.filter(|status| *status != 0) {
            session.exit_status_request(channel, status)?;
        }
        session.data(channel, bytes::Bytes::copy_from_slice(data))?;
        session.data(channel, bytes::Bytes::from_static(b"\n"))?;
        session.eof(channel)?;
        if self.authorized.exec_status == Some(0) {
            session.exit_status_request(channel, 0)?;
        }
        session.close(channel)?;
        Ok(())
    }

    async fn window_change_request(
        &mut self,
        channel: ChannelId,
        _col_width: u32,
        _row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        session.channel_success(channel)?;
        Ok(())
    }

    async fn data(
        &mut self,
        channel: ChannelId,
        data: &[u8],
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        // Echo whatever the client sends straight back (interactive-shell case).
        session.data(channel, bytes::Bytes::copy_from_slice(data))?;
        Ok(())
    }
}

/// Helper: a fresh ed25519 PEM for a "wrong key" auth-failure assertion.
pub fn random_ed25519_pem() -> String {
    let key = PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap();
    key.to_openssh(LineEnding::LF).unwrap().to_string()
}

/// Keep the `ssh_key` re-export path referenced so a future tightening of
/// imports doesn't silently break it.
#[allow(dead_code)]
pub fn _assert_ssh_key_path() -> ssh_key::Algorithm {
    ssh_key::Algorithm::Ed25519
}
