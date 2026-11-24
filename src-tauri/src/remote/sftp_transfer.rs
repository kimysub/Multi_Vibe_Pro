//! Local ↔ remote file copy over SFTP for the file-transfer popup.
//!
//! [`SftpClient`] opens one channel on the pooled russh connection (the same
//! connection the SSH panes use, so there is no second login) and runs the
//! `sftp` subsystem on it. It lists remote directories, creates folders, and
//! runs a transfer: [`run_transfer`] copies files and folders (recursively) in
//! either direction.
//!
//! A transfer runs in two phases. The PLAN phase walks every source first, so the
//! popup can show real totals (bytes and files) before any byte moves. The COPY
//! phase streams each file in [`CHUNK_BYTES`] pieces (never the whole file in
//! memory), checks the cancel flag at every chunk, and removes the partial file
//! when it stops early. Names coming from the other side are checked with
//! [`safe_entry_name`] before they become a path, so a hostile remote listing
//! (`../x`, `a/b`) cannot write outside the chosen destination folder.
//!
//! Symlinks are followed for files. A symlink that points at a directory is
//! skipped (counted in `skipped`): following it could loop forever.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::fsops::{sort_entries, DirEntry};
use crate::hostkey::known_hosts::KnownHostsStore;
use crate::ssh::connection::AuthParams;
use crate::ssh::pool::ConnectionPool;

/// Bytes read and written per step. Also the cancel granularity.
pub const CHUNK_BYTES: usize = 256 * 1024;

/// Minimum gap between two `Progress` events (the last one always goes out).
/// Zero in tests, so every chunk reports and a test can cancel mid-file.
const PROGRESS_INTERVAL: Duration = if cfg!(test) {
    Duration::ZERO
} else {
    Duration::from_millis(100)
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    /// Local sources → remote destination folder.
    Upload,
    /// Remote sources → local destination folder.
    Download,
}

/// What to do when a destination file already exists.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConflictPolicy {
    Overwrite,
    Skip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TransferStatus {
    Done,
    Cancelled,
    Error,
}

/// Streamed to the popup over a Tauri `Channel`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum TransferEvent {
    Started {
        total_bytes: u64,
        total_files: u64,
    },
    Progress {
        bytes_done: u64,
        files_done: u64,
        current: String,
    },
    Finished {
        status: TransferStatus,
        bytes_done: u64,
        files_done: u64,
        skipped: u64,
        error: Option<String>,
    },
}

#[derive(Debug, Clone)]
pub struct TransferRequest {
    pub direction: Direction,
    /// Absolute paths on the SOURCE side (local paths for an upload).
    pub sources: Vec<String>,
    /// The destination folder on the OTHER side. Each source lands inside it
    /// under its own name.
    pub dest_dir: String,
    pub conflict: ConflictPolicy,
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

/// Resolves a remote path typed by the user or taken from a project setting
/// against the SFTP home directory. SFTP does not expand `~`, and an empty or
/// relative path means "relative to home" on OpenSSH.
pub fn resolve_remote_path(home: &str, path: &str) -> String {
    let path = path.trim();
    if path.is_empty() || path == "~" {
        return home.to_string();
    }
    if let Some(rest) = path.strip_prefix("~/") {
        return join_remote(home, rest);
    }
    if path.starts_with('/') {
        return path.to_string();
    }
    join_remote(home, path)
}

/// Joins a child onto a remote (POSIX) directory.
pub fn join_remote(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_string()
    } else if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// The last component of a remote path (`/a/b/` → `b`, `/` → ``).
pub fn remote_basename(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

/// True when `name` is a single, ordinary path component that is safe to join
/// onto a destination folder on either OS. Rejects `.`/`..`, separators of
/// both flavours, and NUL — anything that could step outside the folder.
pub fn safe_entry_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['/', '\\', '\0'])
}

/// Windows-only name rules: no trailing dot or space (Win32 strips them, so
/// `a.` would land on `a`) and no reserved device names (`CON`, `aux.txt`, …).
/// Pure so it is tested on every OS; applied only when the local side is Windows.
pub fn windows_name_ok(name: &str) -> bool {
    if name.ends_with('.') || name.ends_with(' ') {
        return false;
    }
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    !reserved
}

/// True when a name that came from the REMOTE side may become a local path
/// component. On top of [`safe_entry_name`]: no `:` (a Windows drive prefix
/// like `C:evil` makes `join` REPLACE the destination folder; `a:b` is an NTFS
/// stream), exactly one normal path component, and the Windows rules above.
pub fn safe_local_name(name: &str) -> bool {
    let mut components = Path::new(name).components();
    safe_entry_name(name)
        && !name.contains(':')
        && matches!(components.next(), Some(std::path::Component::Normal(_)))
        && components.next().is_none()
        && (!cfg!(windows) || windows_name_ok(name))
}

/// Validates a folder name typed into "New folder".
pub fn validate_new_folder_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if safe_entry_name(name) {
        Ok(name)
    } else {
        Err(format!("invalid folder name: {name:?}"))
    }
}

/// The local folder a listing starts in when the path is empty: the home dir.
pub fn local_start_dir(path: &str) -> PathBuf {
    if path.trim().is_empty() {
        dirs::home_dir().unwrap_or_else(|| PathBuf::from("."))
    } else {
        PathBuf::from(path)
    }
}

// ---------------------------------------------------------------------------
// Cancel registry
// ---------------------------------------------------------------------------

/// Cancel flags of the running transfers, keyed by the id the popup chose.
/// A cancel that arrives before its transfer registers still wins: it leaves a
/// raised flag that the later `register` picks up.
#[derive(Default)]
pub struct TransferRegistry {
    flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

/// Removes the transfer's flag when the transfer ends (any way it ends).
pub struct Registration<'a> {
    registry: &'a TransferRegistry,
    id: String,
    pub flag: Arc<AtomicBool>,
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        let mut flags = self.registry.flags.lock().unwrap_or_else(|e| e.into_inner());
        flags.remove(&self.id);
    }
}

impl TransferRegistry {
    pub fn register(&self, id: &str) -> Registration<'_> {
        let mut flags = self.flags.lock().unwrap_or_else(|e| e.into_inner());
        let flag = flags
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(AtomicBool::new(false)))
            .clone();
        Registration {
            registry: self,
            id: id.to_string(),
            flag,
        }
    }

    pub fn cancel(&self, id: &str) {
        let mut flags = self.flags.lock().unwrap_or_else(|e| e.into_inner());
        flags
            .entry(id.to_string())
            .or_insert_with(|| Arc::new(AtomicBool::new(false)))
            .store(true, Ordering::SeqCst);
    }

    #[cfg(test)]
    pub fn len(&self) -> usize {
        self.flags.lock().unwrap().len()
    }
}

// ---------------------------------------------------------------------------
// Local side
// ---------------------------------------------------------------------------

/// Lists a local folder for the popup. Returns the folder actually listed (the
/// home dir for an empty path) and its entries, folders first.
pub fn list_local(path: &str) -> anyhow::Result<(String, Vec<DirEntry>)> {
    let dir = local_start_dir(path);
    let shown = dir.to_string_lossy().into_owned();
    let entries = crate::fsops::local::list_dir(&shown)?;
    Ok((shown, entries))
}

/// Creates `name` inside the local folder `parent`; returns the new path.
pub fn mkdir_local(parent: &str, name: &str) -> anyhow::Result<String> {
    let name = validate_new_folder_name(name).map_err(anyhow::Error::msg)?;
    let path = local_start_dir(parent).join(name);
    std::fs::create_dir(&path).map_err(|e| anyhow::anyhow!("cannot create {}: {e}", path.display()))?;
    Ok(path.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------------------
// SFTP client
// ---------------------------------------------------------------------------

/// One SFTP session on the pooled connection.
pub struct SftpClient {
    sftp: SftpSession,
    home: String,
}

impl SftpClient {
    pub async fn open(
        pool: &ConnectionPool,
        host: &str,
        port: u16,
        username: &str,
        auth: AuthParams,
        store: Arc<Mutex<KnownHostsStore>>,
    ) -> anyhow::Result<Self> {
        let channel = pool.open_pane(host, port, username, auth, store).await?;
        channel.request_subsystem(true, "sftp").await?;
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|e| anyhow::anyhow!("sftp subsystem open failed: {e}"))?;
        let home = sftp
            .canonicalize(".")
            .await
            .map_err(|e| anyhow::anyhow!("sftp cannot resolve the home directory: {e}"))?;
        Ok(Self { sftp, home })
    }

    pub fn home(&self) -> &str {
        &self.home
    }

    /// Ends the SFTP session (the channel closes with it).
    pub async fn close(self) {
        let _ = self.sftp.close().await;
    }

    /// Lists a remote folder. Returns its canonical path and its entries
    /// (folders first, `.`/`..` dropped, symlinks to folders shown as folders).
    pub async fn list(&self, path: &str) -> anyhow::Result<(String, Vec<DirEntry>)> {
        let resolved = resolve_remote_path(&self.home, path);
        let canonical = self
            .sftp
            .canonicalize(resolved.clone())
            .await
            .map_err(|e| anyhow::anyhow!("cannot open {resolved}: {e}"))?;
        let listing = self
            .sftp
            .read_dir(canonical.clone())
            .await
            .map_err(|e| anyhow::anyhow!("cannot read {canonical}: {e}"))?;
        let mut entries = Vec::new();
        for entry in listing {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let file_type = entry.file_type();
            let is_dir = if file_type.is_symlink() {
                self.sftp
                    .metadata(entry.path())
                    .await
                    .map(|m| m.is_dir())
                    .unwrap_or(false)
            } else {
                file_type.is_dir()
            };
            let size = if is_dir { None } else { entry.metadata().size };
            entries.push(DirEntry { name, is_dir, size });
        }
        sort_entries(&mut entries);
        Ok((canonical, entries))
    }

    /// Creates `name` inside the remote folder `parent`; returns the new path.
    pub async fn mkdir(&self, parent: &str, name: &str) -> anyhow::Result<String> {
        let name = validate_new_folder_name(name).map_err(anyhow::Error::msg)?;
        let path = join_remote(&resolve_remote_path(&self.home, parent), name);
        self.sftp
            .create_dir(path.clone())
            .await
            .map_err(|e| anyhow::anyhow!("cannot create {path}: {e}"))?;
        Ok(path)
    }
}

// ---------------------------------------------------------------------------
// Transfer
// ---------------------------------------------------------------------------

/// One step of the plan: a folder to create or a file to copy.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Item {
    src: String,
    dest: String,
    is_dir: bool,
    size: u64,
}

#[derive(Default)]
struct Plan {
    items: Vec<Item>,
    /// Entries left out while planning (dir symlinks, unsafe names).
    skipped: u64,
}

impl Plan {
    fn total_bytes(&self) -> u64 {
        self.items.iter().map(|i| i.size).sum()
    }
    fn total_files(&self) -> u64 {
        self.items.iter().filter(|i| !i.is_dir).count() as u64
    }
}

/// Why a transfer stopped before the end.
enum Stop {
    Cancelled,
    Failed(String),
}

impl<E: std::fmt::Display> From<E> for Stop {
    fn from(e: E) -> Self {
        Stop::Failed(e.to_string())
    }
}

type Emit<'a> = &'a mut (dyn FnMut(TransferEvent) + Send);

/// Counters plus the throttled `Progress` emitter.
struct Counters<'a> {
    emit: Emit<'a>,
    cancel: &'a AtomicBool,
    bytes_done: u64,
    files_done: u64,
    skipped: u64,
    last_emit: Option<Instant>,
}

impl Counters<'_> {
    fn check_cancel(&self) -> Result<(), Stop> {
        if self.cancel.load(Ordering::SeqCst) {
            Err(Stop::Cancelled)
        } else {
            Ok(())
        }
    }

    fn progress(&mut self, current: &str, force: bool) {
        let due = self
            .last_emit
            .is_none_or(|t| t.elapsed() >= PROGRESS_INTERVAL);
        if force || due {
            self.last_emit = Some(Instant::now());
            (self.emit)(TransferEvent::Progress {
                bytes_done: self.bytes_done,
                files_done: self.files_done,
                current: current.to_string(),
            });
        }
    }
}

/// Walks local sources into a plan (blocking `std::fs`; run off the runtime).
fn plan_upload(sources: &[String], dest_dir: &str) -> anyhow::Result<Plan> {
    let mut plan = Plan::default();
    for source in sources {
        let src = PathBuf::from(source);
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if !safe_entry_name(&name) {
            anyhow::bail!("cannot copy {source}: not a file or folder name");
        }
        plan_local_entry(&src, join_remote(dest_dir, &name), true, &mut plan)?;
    }
    Ok(plan)
}

/// `top` is true for a source the user picked: a symlink to a folder is
/// followed there (as the download side does), but never deeper, where it
/// could loop.
fn plan_local_entry(src: &Path, dest: String, top: bool, plan: &mut Plan) -> anyhow::Result<()> {
    let link = std::fs::symlink_metadata(src)
        .map_err(|e| anyhow::anyhow!("cannot read {}: {e}", src.display()))?;
    let meta = if link.file_type().is_symlink() {
        match std::fs::metadata(src) {
            Ok(m) if m.is_dir() && !top => {
                plan.skipped += 1;
                return Ok(());
            }
            Ok(m) => m,
            Err(_) => {
                // Dangling link: nothing to copy.
                plan.skipped += 1;
                return Ok(());
            }
        }
    } else {
        link
    };
    let src_str = src.to_string_lossy().into_owned();
    if !meta.is_dir() {
        plan.items.push(Item {
            src: src_str,
            dest,
            is_dir: false,
            size: meta.len(),
        });
        return Ok(());
    }
    plan.items.push(Item {
        src: src_str,
        dest: dest.clone(),
        is_dir: true,
        size: 0,
    });
    let mut children: Vec<_> = std::fs::read_dir(src)
        .map_err(|e| anyhow::anyhow!("cannot read {}: {e}", src.display()))?
        .filter_map(Result::ok)
        .collect();
    children.sort_by_key(|c| c.file_name());
    for child in children {
        let name = child.file_name().to_string_lossy().into_owned();
        if !safe_entry_name(&name) {
            plan.skipped += 1;
            continue;
        }
        plan_local_entry(&child.path(), join_remote(&dest, &name), false, plan)?;
    }
    Ok(())
}

/// Walks remote sources into a plan.
async fn plan_download(
    sftp: &SftpSession,
    sources: &[String],
    dest_dir: &Path,
    cancel: &AtomicBool,
) -> Result<Plan, Stop> {
    let mut plan = Plan::default();
    // (remote path, local destination)
    let mut stack: Vec<(String, PathBuf)> = Vec::new();
    for source in sources.iter().rev() {
        let name = remote_basename(source);
        if !safe_local_name(name) {
            return Err(Stop::Failed(format!("cannot copy {source}: not a file or folder name")));
        }
        stack.push((source.clone(), dest_dir.join(name)));
    }
    // A big remote tree takes one round trip per entry: honour Cancel here too.
    while let Some((src, dest)) = stack.pop() {
        if cancel.load(Ordering::SeqCst) {
            return Err(Stop::Cancelled);
        }
        let meta = sftp
            .metadata(src.clone())
            .await
            .map_err(|e| Stop::Failed(format!("cannot read {src}: {e}")))?;
        let dest_str = dest.to_string_lossy().into_owned();
        if !meta.is_dir() {
            plan.items.push(Item {
                src,
                dest: dest_str,
                is_dir: false,
                size: meta.size.unwrap_or(0),
            });
            continue;
        }
        plan.items.push(Item {
            src: src.clone(),
            dest: dest_str,
            is_dir: true,
            size: 0,
        });
        let mut children = Vec::new();
        for entry in sftp
            .read_dir(src.clone())
            .await
            .map_err(|e| Stop::Failed(format!("cannot read {src}: {e}")))?
        {
            let name = entry.file_name();
            if name == "." || name == ".." {
                continue;
            }
            if !safe_local_name(&name) {
                plan.skipped += 1;
                continue;
            }
            let file_type = entry.file_type();
            if file_type.is_symlink() {
                match sftp.metadata(entry.path()).await {
                    Ok(m) if !m.is_dir() => {}
                    _ => {
                        plan.skipped += 1;
                        continue;
                    }
                }
            }
            children.push(name);
        }
        children.sort();
        for name in children.into_iter().rev() {
            stack.push((join_remote(&src, &name), dest.join(&name)));
        }
    }
    Ok(plan)
}

/// Runs one transfer to the end and reports it through `emit`. Always ends with
/// exactly one `Finished` event; the returned value repeats its status.
pub async fn run_transfer(
    client: &SftpClient,
    request: TransferRequest,
    cancel: &AtomicBool,
    emit: Emit<'_>,
) -> TransferStatus {
    let mut counters = Counters {
        emit,
        cancel,
        bytes_done: 0,
        files_done: 0,
        skipped: 0,
        last_emit: None,
    };
    let result = transfer_inner(client, request, &mut counters).await;
    let (status, error) = match result {
        Ok(()) => (TransferStatus::Done, None),
        Err(Stop::Cancelled) => (TransferStatus::Cancelled, None),
        Err(Stop::Failed(message)) => (TransferStatus::Error, Some(message)),
    };
    (counters.emit)(TransferEvent::Finished {
        status,
        bytes_done: counters.bytes_done,
        files_done: counters.files_done,
        skipped: counters.skipped,
        error,
    });
    status
}

async fn transfer_inner(
    client: &SftpClient,
    request: TransferRequest,
    counters: &mut Counters<'_>,
) -> Result<(), Stop> {
    let sftp = &client.sftp;
    let plan = match request.direction {
        Direction::Upload => {
            let dest = resolve_remote_path(&client.home, &request.dest_dir);
            let sources = request.sources.clone();
            tokio::task::spawn_blocking(move || plan_upload(&sources, &dest)).await??
        }
        Direction::Download => {
            plan_download(sftp, &request.sources, Path::new(&request.dest_dir), counters.cancel).await?
        }
    };
    counters.skipped = plan.skipped;
    (counters.emit)(TransferEvent::Started {
        total_bytes: plan.total_bytes(),
        total_files: plan.total_files(),
    });

    for item in &plan.items {
        counters.check_cancel()?;
        let shown = item.dest.clone();
        if item.is_dir {
            make_dir(sftp, request.direction, &item.dest).await?;
            continue;
        }
        if request.conflict == ConflictPolicy::Skip && dest_exists(sftp, request.direction, &item.dest).await? {
            counters.skipped += 1;
            counters.bytes_done += item.size;
            counters.progress(&shown, false);
            continue;
        }
        counters.progress(&shown, true);
        let copied = match request.direction {
            Direction::Upload => upload_file(sftp, item, counters).await,
            Direction::Download => download_file(sftp, item, counters).await,
        };
        if let Err(failure) = copied {
            // Only a destination this transfer opened (and so truncated) is
            // removed; a failure before that leaves an existing file alone.
            if failure.dest_touched {
                remove_partial(sftp, request.direction, &item.dest).await;
            }
            return Err(failure.stop);
        }
        counters.files_done += 1;
        counters.progress(&shown, true);
    }
    Ok(())
}

async fn make_dir(sftp: &SftpSession, direction: Direction, path: &str) -> Result<(), Stop> {
    match direction {
        Direction::Upload => {
            let exists = sftp.try_exists(path.to_string()).await?;
            if !exists {
                sftp.create_dir(path.to_string())
                    .await
                    .map_err(|e| Stop::Failed(format!("cannot create {path}: {e}")))?;
            }
        }
        Direction::Download => {
            tokio::fs::create_dir_all(path)
                .await
                .map_err(|e| Stop::Failed(format!("cannot create {path}: {e}")))?;
        }
    }
    Ok(())
}

async fn dest_exists(sftp: &SftpSession, direction: Direction, path: &str) -> Result<bool, Stop> {
    Ok(match direction {
        Direction::Upload => sftp.try_exists(path.to_string()).await?,
        Direction::Download => tokio::fs::try_exists(path).await?,
    })
}

async fn remove_partial(sftp: &SftpSession, direction: Direction, path: &str) {
    match direction {
        Direction::Upload => {
            let _ = sftp.remove_file(path.to_string()).await;
        }
        Direction::Download => {
            let _ = tokio::fs::remove_file(path).await;
        }
    }
}

/// A file copy that stopped, and whether it had opened (truncated) the
/// destination — only then is there a partial file to remove.
struct CopyFailure {
    stop: Stop,
    dest_touched: bool,
}

fn untouched(stop: Stop) -> CopyFailure {
    CopyFailure { stop, dest_touched: false }
}

fn touched(stop: Stop) -> CopyFailure {
    CopyFailure { stop, dest_touched: true }
}

async fn upload_file(sftp: &SftpSession, item: &Item, counters: &mut Counters<'_>) -> Result<(), CopyFailure> {
    let mut src = tokio::fs::File::open(&item.src)
        .await
        .map_err(|e| untouched(Stop::Failed(format!("cannot read {}: {e}", item.src))))?;
    let mut dst = sftp
        .open_with_flags(
            item.dest.clone(),
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| untouched(Stop::Failed(format!("cannot write {}: {e}", item.dest))))?;
    copy_chunks(&mut src, &mut dst, item, counters).await.map_err(touched)?;
    dst.shutdown()
        .await
        .map_err(|e| touched(Stop::Failed(format!("cannot finish {}: {e}", item.dest))))?;
    Ok(())
}

async fn download_file(sftp: &SftpSession, item: &Item, counters: &mut Counters<'_>) -> Result<(), CopyFailure> {
    let mut src = sftp
        .open(item.src.clone())
        .await
        .map_err(|e| untouched(Stop::Failed(format!("cannot read {}: {e}", item.src))))?;
    let mut dst = tokio::fs::File::create(&item.dest)
        .await
        .map_err(|e| untouched(Stop::Failed(format!("cannot write {}: {e}", item.dest))))?;
    let copied = copy_chunks(&mut src, &mut dst, item, counters).await;
    // tokio finishes a write in the background; settle it before the caller
    // removes or keeps the file.
    let flushed = dst.flush().await;
    copied.map_err(touched)?;
    flushed.map_err(|e| touched(Stop::Failed(format!("cannot finish {}: {e}", item.dest))))?;
    Ok(())
}

/// Streams `src` into `dst` in [`CHUNK_BYTES`] steps, checking Cancel at each.
async fn copy_chunks<R, W>(src: &mut R, dst: &mut W, item: &Item, counters: &mut Counters<'_>) -> Result<(), Stop>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin,
{
    let mut buf = vec![0u8; CHUNK_BYTES];
    loop {
        counters.check_cancel()?;
        let n = src
            .read(&mut buf)
            .await
            .map_err(|e| Stop::Failed(format!("cannot read {}: {e}", item.src)))?;
        if n == 0 {
            break;
        }
        dst.write_all(&buf[..n])
            .await
            .map_err(|e| Stop::Failed(format!("cannot write {}: {e}", item.dest)))?;
        counters.bytes_done += n as u64;
        counters.progress(&item.dest, false);
    }
    Ok(())
}

#[cfg(test)]
mod pure_tests {
    use super::*;

    #[test]
    fn remote_paths_resolve_against_home() {
        assert_eq!(resolve_remote_path("/home/u", ""), "/home/u");
        assert_eq!(resolve_remote_path("/home/u", "  "), "/home/u");
        assert_eq!(resolve_remote_path("/home/u", "~"), "/home/u");
        assert_eq!(resolve_remote_path("/home/u", "~/proj/a"), "/home/u/proj/a");
        assert_eq!(resolve_remote_path("/home/u", "proj"), "/home/u/proj");
        assert_eq!(resolve_remote_path("/home/u", "/srv/x"), "/srv/x");
        assert_eq!(resolve_remote_path("/", "etc"), "/etc");
    }

    #[test]
    fn remote_join_and_basename() {
        assert_eq!(join_remote("/a", "b"), "/a/b");
        assert_eq!(join_remote("/a/", "b"), "/a/b");
        assert_eq!(join_remote("/", "b"), "/b");
        assert_eq!(remote_basename("/a/b"), "b");
        assert_eq!(remote_basename("/a/b/"), "b");
        assert_eq!(remote_basename("/"), "");
    }

    #[test]
    fn unsafe_names_are_rejected() {
        for bad in ["", ".", "..", "a/b", "../x", "a\\b", "..\\x", "a\0b", "/"] {
            assert!(!safe_entry_name(bad), "{bad:?} must be rejected");
        }
        for good in ["a", ".env", "..hidden", "한글.txt", "a b", "a..b"] {
            assert!(safe_entry_name(good), "{good:?} must be accepted");
        }
        assert!(validate_new_folder_name("  new  ").is_ok_and(|n| n == "new"));
    }

    #[test]
    fn remote_names_that_could_escape_a_local_folder_are_rejected() {
        // `C:evil` would make `PathBuf::join` replace the destination on Windows;
        // `a:b` is an NTFS alternate stream. Rejected on every OS.
        for bad in ["C:evil", "c:", "a:b", "..", "a/b", "a\\b"] {
            assert!(!safe_local_name(bad), "{bad:?} must be rejected");
        }
        for good in ["a.txt", "한글 노트.txt", ".env", "CONTRACT.md"] {
            assert!(safe_local_name(good), "{good:?} must be accepted");
        }
        for bad in ["CON", "con.txt", "Aux", "NUL.tar.gz", "COM1", "lpt9.log", "x.", "x "] {
            assert!(!windows_name_ok(bad), "{bad:?} is not a usable Windows name");
        }
        for good in ["CONTRACT.md", "COM10", "console", "a.b", "nul_x"] {
            assert!(windows_name_ok(good), "{good:?} is a usable Windows name");
        }
        assert!(validate_new_folder_name("x/y").is_err());
    }

    #[test]
    fn early_cancel_is_kept_until_the_transfer_registers() {
        let registry = TransferRegistry::default();
        registry.cancel("t1");
        {
            let reg = registry.register("t1");
            assert!(reg.flag.load(Ordering::SeqCst));
            let other = registry.register("t2");
            assert!(!other.flag.load(Ordering::SeqCst));
            registry.cancel("t2");
            assert!(other.flag.load(Ordering::SeqCst));
        }
        assert_eq!(registry.len(), 0, "registrations are removed when they end");
    }

    #[test]
    fn local_upload_plan_skips_unsafe_and_dir_links() {
        let root = std::env::temp_dir().join(format!("mvp_plan_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("tree/sub")).unwrap();
        std::fs::write(root.join("tree/a.txt"), b"abc").unwrap();
        std::fs::write(root.join("tree/sub/b.bin"), vec![7u8; 10]).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("tree"), root.join("tree/sub/loop")).unwrap();

        let plan = plan_upload(&[root.join("tree").to_string_lossy().into_owned()], "/dst").unwrap();
        let dests: Vec<_> = plan.items.iter().map(|i| (i.dest.as_str(), i.is_dir)).collect();
        assert_eq!(
            dests,
            vec![
                ("/dst/tree", true),
                ("/dst/tree/a.txt", false),
                ("/dst/tree/sub", true),
                ("/dst/tree/sub/b.bin", false),
            ]
        );
        assert_eq!(plan.total_bytes(), 13);
        assert_eq!(plan.total_files(), 2);
        #[cfg(unix)]
        assert_eq!(plan.skipped, 1, "the directory symlink is skipped, not followed");

        // A symlinked folder picked by the user IS followed (only at the top).
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("tree/sub"), root.join("link")).unwrap();
            let plan = plan_upload(&[root.join("link").to_string_lossy().into_owned()], "/dst").unwrap();
            let dests: Vec<_> = plan.items.iter().map(|i| i.dest.as_str()).collect();
            assert_eq!(dests, vec!["/dst/link", "/dst/link/b.bin"]);
            assert_eq!(plan.skipped, 1, "the nested loop link is still skipped");
        }
        let _ = std::fs::remove_dir_all(&root);
    }
}
