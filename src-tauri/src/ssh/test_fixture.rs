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
    /// When set, the server answers the `sftp` subsystem with a real
    /// filesystem-backed SFTP server rooted at this directory (see
    /// [`FsSftp`]). The SFTP home is `/home` (= `<root>/home`).
    pub sftp_root: Option<std::path::PathBuf>,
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
            open_channels: std::collections::HashMap::new(),
            sftp_channels: std::collections::HashSet::new(),
        }
    }
}

struct FixtureHandler {
    authorized: Arc<Authorized>,
    /// Channels kept only in SFTP mode, so `subsystem_request` can take the
    /// channel's byte stream. Other tests drop them as before.
    open_channels: std::collections::HashMap<ChannelId, Channel<Msg>>,
    /// Channels running SFTP: their bytes belong to the SFTP server, so the
    /// echo in `data` must not answer them.
    sftp_channels: std::collections::HashSet<ChannelId>,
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
        channel: Channel<Msg>,
        _session: &mut Session,
    ) -> Result<bool, Self::Error> {
        if self.authorized.sftp_root.is_some() {
            self.open_channels.insert(channel.id(), channel);
        }
        Ok(true)
    }

    async fn subsystem_request(
        &mut self,
        channel_id: ChannelId,
        name: &str,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        let root = self.authorized.sftp_root.clone();
        match (name, root, self.open_channels.remove(&channel_id)) {
            ("sftp", Some(root), Some(channel)) => {
                self.sftp_channels.insert(channel_id);
                session.channel_success(channel_id)?;
                russh_sftp::server::run(channel.into_stream(), FsSftp::new(root)).await;
            }
            _ => session.channel_failure(channel_id)?,
        }
        Ok(())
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
        if self.sftp_channels.contains(&channel) {
            return Ok(());
        }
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

// ---------------------------------------------------------------------------
// Filesystem-backed SFTP server (transfer tests)
// ---------------------------------------------------------------------------

use russh_sftp::protocol::{
    Attrs, Data, File as SftpFile, FileAttributes, Handle, Name, OpenFlags, Status, StatusCode,
    Version,
};

/// The SFTP home directory clients see (`realpath(".")`).
pub const SFTP_HOME: &str = "/home";

/// On-disk form of one remote name component. A POSIX server allows `\` and
/// `:` in a name, but on Windows they are a path separator and an NTFS
/// alternate-data-stream marker, so a fixture that stored them verbatim could
/// not hold such a name at all there. Escaping them (and `%`) keeps the
/// fixture's listing identical on every OS.
pub fn sftp_disk_name(name: &str) -> String {
    name.replace('%', "%25").replace('\\', "%5C").replace(':', "%3A")
}

/// Inverse of [`sftp_disk_name`].
pub fn sftp_remote_name(disk: &str) -> String {
    disk.replace("%3A", ":").replace("%5C", "\\").replace("%25", "%")
}

/// The real path under `root` for a virtual absolute path (components escaped).
pub fn sftp_disk_path(root: &std::path::Path, virtual_path: &str) -> std::path::PathBuf {
    let mut real = root.to_path_buf();
    for part in virtual_path.split('/').filter(|p| !p.is_empty()) {
        real.push(sftp_disk_name(part));
    }
    real
}

enum OpenHandle {
    File(std::fs::File),
    Dir(Option<Vec<SftpFile>>),
}

/// A minimal real SFTP server: virtual absolute paths map under `root`.
/// Enough of the protocol for the transfer engine (open/read/write/close,
/// opendir/readdir, stat/lstat, mkdir, remove, realpath).
pub struct FsSftp {
    root: std::path::PathBuf,
    handles: std::collections::HashMap<String, OpenHandle>,
    next: u64,
}

impl FsSftp {
    pub fn new(root: std::path::PathBuf) -> Self {
        let _ = std::fs::create_dir_all(root.join(SFTP_HOME.trim_start_matches('/')));
        Self {
            root,
            handles: std::collections::HashMap::new(),
            next: 0,
        }
    }

    /// Normalizes a client path against the home directory (`.`/`..` folded).
    fn virtual_path(path: &str) -> String {
        let joined = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("{SFTP_HOME}/{path}")
        };
        let mut parts: Vec<&str> = Vec::new();
        for part in joined.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                p => parts.push(p),
            }
        }
        format!("/{}", parts.join("/"))
    }

    fn real(&self, path: &str) -> std::path::PathBuf {
        sftp_disk_path(&self.root, &Self::virtual_path(path))
    }

    fn attrs(meta: &std::fs::Metadata) -> FileAttributes {
        let mut attrs = FileAttributes::default();
        attrs.size = Some(meta.len());
        attrs.permissions = Some(if meta.is_dir() { 0o040755 } else { 0o100644 });
        attrs
    }

    fn handle(&mut self, h: OpenHandle) -> String {
        self.next += 1;
        let id = format!("h{}", self.next);
        self.handles.insert(id.clone(), h);
        id
    }

    fn ok(id: u32) -> Status {
        Status {
            id,
            status_code: StatusCode::Ok,
            error_message: "Ok".into(),
            language_tag: "en-US".into(),
        }
    }
}

fn io_status(e: std::io::Error) -> StatusCode {
    match e.kind() {
        std::io::ErrorKind::NotFound => StatusCode::NoSuchFile,
        std::io::ErrorKind::PermissionDenied => StatusCode::PermissionDenied,
        _ => StatusCode::Failure,
    }
}

impl russh_sftp::server::Handler for FsSftp {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    async fn init(
        &mut self,
        _version: u32,
        _extensions: std::collections::HashMap<String, String>,
    ) -> Result<Version, Self::Error> {
        Ok(Version::new())
    }

    async fn realpath(&mut self, id: u32, path: String) -> Result<Name, Self::Error> {
        Ok(Name {
            id,
            files: vec![SftpFile::dummy(Self::virtual_path(&path))],
        })
    }

    async fn open(
        &mut self,
        id: u32,
        filename: String,
        pflags: OpenFlags,
        _attrs: FileAttributes,
    ) -> Result<Handle, Self::Error> {
        let opts: std::fs::OpenOptions = pflags.into();
        let file = opts.open(self.real(&filename)).map_err(io_status)?;
        Ok(Handle {
            id,
            handle: self.handle(OpenHandle::File(file)),
        })
    }

    async fn read(
        &mut self,
        id: u32,
        handle: String,
        offset: u64,
        len: u32,
    ) -> Result<Data, Self::Error> {
        use std::io::{Read, Seek, SeekFrom};
        let Some(OpenHandle::File(file)) = self.handles.get_mut(&handle) else {
            return Err(StatusCode::Failure);
        };
        file.seek(SeekFrom::Start(offset)).map_err(io_status)?;
        let mut buf = vec![0u8; len as usize];
        let n = file.read(&mut buf).map_err(io_status)?;
        if n == 0 {
            return Err(StatusCode::Eof);
        }
        buf.truncate(n);
        Ok(Data { id, data: buf })
    }

    async fn write(
        &mut self,
        id: u32,
        handle: String,
        offset: u64,
        data: Vec<u8>,
    ) -> Result<Status, Self::Error> {
        use std::io::{Seek, SeekFrom, Write};
        let Some(OpenHandle::File(file)) = self.handles.get_mut(&handle) else {
            return Err(StatusCode::Failure);
        };
        file.seek(SeekFrom::Start(offset)).map_err(io_status)?;
        file.write_all(&data).map_err(io_status)?;
        Ok(Self::ok(id))
    }

    async fn close(&mut self, id: u32, handle: String) -> Result<Status, Self::Error> {
        self.handles.remove(&handle);
        Ok(Self::ok(id))
    }

    async fn opendir(&mut self, id: u32, path: String) -> Result<Handle, Self::Error> {
        let dir = self.real(&path);
        let mut files = Vec::new();
        for entry in std::fs::read_dir(&dir).map_err(io_status)? {
            let entry = entry.map_err(io_status)?;
            let meta = entry.metadata().map_err(io_status)?;
            files.push(SftpFile::new(
                sftp_remote_name(&entry.file_name().to_string_lossy()),
                Self::attrs(&meta),
            ));
        }
        // Real servers list `.` and `..` too; the client must drop them.
        let own = Self::attrs(&std::fs::metadata(&dir).map_err(io_status)?);
        files.push(SftpFile::new(".", own.clone()));
        files.push(SftpFile::new("..", own));
        Ok(Handle {
            id,
            handle: self.handle(OpenHandle::Dir(Some(files))),
        })
    }

    async fn readdir(&mut self, id: u32, handle: String) -> Result<Name, Self::Error> {
        let Some(OpenHandle::Dir(files)) = self.handles.get_mut(&handle) else {
            return Err(StatusCode::Failure);
        };
        match files.take() {
            Some(files) => Ok(Name { id, files }),
            None => Err(StatusCode::Eof),
        }
    }

    async fn stat(&mut self, id: u32, path: String) -> Result<Attrs, Self::Error> {
        let meta = std::fs::metadata(self.real(&path)).map_err(io_status)?;
        Ok(Attrs {
            id,
            attrs: Self::attrs(&meta),
        })
    }

    async fn lstat(&mut self, id: u32, path: String) -> Result<Attrs, Self::Error> {
        self.stat(id, path).await
    }

    async fn setstat(
        &mut self,
        id: u32,
        _path: String,
        _attrs: FileAttributes,
    ) -> Result<Status, Self::Error> {
        Ok(Self::ok(id))
    }

    async fn mkdir(
        &mut self,
        id: u32,
        path: String,
        _attrs: FileAttributes,
    ) -> Result<Status, Self::Error> {
        std::fs::create_dir(self.real(&path)).map_err(io_status)?;
        Ok(Self::ok(id))
    }

    async fn remove(&mut self, id: u32, filename: String) -> Result<Status, Self::Error> {
        std::fs::remove_file(self.real(&filename)).map_err(io_status)?;
        Ok(Self::ok(id))
    }
}

#[cfg(test)]
mod sftp_name_tests {
    use super::*;

    #[test]
    fn disk_names_round_trip_and_are_windows_safe() {
        for name in ["ok.txt", "..\\evil.txt", "C:evil.txt", "100%", "%5C", "a%3A:b"] {
            let disk = sftp_disk_name(name);
            assert!(!disk.contains(['\\', ':']), "{disk}");
            assert_eq!(sftp_remote_name(&disk), name);
        }
    }
}
