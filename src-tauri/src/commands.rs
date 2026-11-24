//! The Tauri IPC command surface (≙ the Swift `TerminalSessionViewModel`
//! connect/send/resize/disconnect entry points, plan §2.2).
//!
//! `spawn` opens a session — a local PTY or an SSH channel, chosen by
//! `config.kind` — stores it in `AppState` keyed by an id, and hands a
//! per-session `Channel` into the read loop. Input, resize, and close are
//! addressed by that id and dispatched through the `Session` trait, so they work
//! identically for both transports.

use std::sync::Arc;

use serde::Deserialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::catalog::{Catalog, CatalogLoadResult, CatalogSaveReport};
use crate::session::local_session::LocalSession;
use crate::session::ssh_session::{SshConfig, SshSession};
use crate::session::{Session, SessionEvent};
use crate::remote::sftp_transfer::{
    self, ConflictPolicy, Direction, SftpClient, TransferEvent, TransferRegistry, TransferRequest,
    TransferStatus,
};
use crate::ssh::connection::AuthParams;
use crate::state::AppState;

/// How the user authenticates an SSH session (mirrors the future connect UI).
#[derive(Deserialize)]
#[serde(tag = "method", rename_all = "lowercase")]
pub enum SshAuth {
    Password { password: String },
    /// An OpenSSH private key in PEM text, optionally passphrase-protected.
    Key {
        pem: String,
        #[serde(default)]
        passphrase: Option<String>,
    },
}

/// SSH connection parameters carried on a `kind: "ssh"` spawn (the SHARED IPC
/// contract — field names must match the frontend exactly).
#[derive(Deserialize)]
pub struct SshSpawnParams {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    /// An explicit exec command (overrides launch planning; mostly for testing).
    #[serde(default)]
    pub launch_command: Option<String>,
    /// Wrap the shell in transparent tmux persistence (plan W5). Default `false`.
    #[serde(default)]
    pub persistent: bool,
    /// The stable tmux session name to (re-)attach. Re-spawning with the SAME
    /// `tmux_id` is how the frontend drives reconnect/re-attach (plan W4). When
    /// absent and `persistent`, one is derived from the host via `make_tmux_id`.
    #[serde(default)]
    pub tmux_id: Option<String>,
}

fn default_ssh_port() -> u16 {
    22
}

/// Which transport to spawn. Defaults to `Local`, so an existing frontend that
/// sends only `{ cols, rows }` keeps spawning a local shell unchanged.
#[derive(Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SpawnKind {
    #[default]
    Local,
    Ssh,
}

/// Spawn parameters from the frontend: terminal size plus the transport choice.
/// A bare `{ cols, rows }` (or `{ cols, rows, kind: "local", cwd }`) spawns a
/// local shell; `kind: "ssh"` requires `ssh` to be present.
#[derive(Deserialize)]
pub struct SpawnConfig {
    pub cols: u16,
    pub rows: u16,
    #[serde(default)]
    pub kind: SpawnKind,
    // Local-only:
    #[serde(default)]
    pub cwd: Option<String>,
    /// Optional local shell selector (`"powershell"`/`"pwsh"`/`"wsl"`/`"cmd"`, or
    /// absent for the host default). Ignored for `kind: "ssh"`. Drives which
    /// program `LocalSession` launches via `session::local_shell_choice`.
    #[serde(default)]
    pub shell: Option<String>,
    // SSH-only:
    #[serde(default)]
    pub ssh: Option<SshSpawnParams>,
}

#[tauri::command]
pub async fn spawn(
    state: State<'_, AppState>,
    config: SpawnConfig,
    on_event: Channel<SessionEvent>,
) -> Result<u32, String> {
    let session: Arc<dyn Session + Send + Sync> = match config.kind {
        SpawnKind::Local => {
            LocalSession::spawn(config.cols, config.rows, config.cwd, config.shell, on_event)
                .map_err(|e| e.to_string())?
        }
        SpawnKind::Ssh => {
            let params = config
                .ssh
                .ok_or("kind=ssh requires an `ssh` parameter block")?;
            let auth = match params.auth {
                SshAuth::Password { password } => AuthParams::Password(password),
                SshAuth::Key { pem, passphrase } => {
                    let key = crate::secrets::key_store::import_openssh_private_key(
                        &pem,
                        passphrase.as_deref(),
                    )
                    .map_err(|e| e.to_string())?;
                    AuthParams::Key(key)
                }
            };
            let ssh_config = SshConfig {
                host: params.host,
                port: params.port,
                username: params.username,
                auth,
                cols: config.cols,
                rows: config.rows,
                // The top-level `cwd` is the project working directory for the
                // tmux `cd` prefix (`""` = none).
                root_directory: config.cwd.clone().unwrap_or_default(),
                persistent: params.persistent,
                tmux_id: params.tmux_id,
                launch_command: params.launch_command,
            };
            SshSession::spawn(ssh_config, state.pool(), state.known_hosts(), on_event)
                .await
                .map_err(|e| e.to_string())?
        }
    };
    Ok(state.register(session))
}

#[tauri::command]
pub async fn write(state: State<'_, AppState>, id: u32, data: Vec<u8>) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.write(&data).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn resize(
    state: State<'_, AppState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let session = state.get(id).ok_or("no such session")?;
    session.resize(cols, rows).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn close(state: State<'_, AppState>, id: u32) -> Result<(), String> {
    state.close(id).await.map_err(|error| error.to_string())
}

/// SSH coordinates + the tmux session to reap, sent by the frontend on a
/// deliberate pane close / project delete (the SHARED IPC contract).
#[derive(Deserialize)]
pub struct ReapParams {
    pub host: String,
    #[serde(default = "default_ssh_port")]
    pub port: u16,
    pub username: String,
    pub auth: SshAuth,
    /// The stable tmux session name to destroy.
    pub tmux_id: String,
}

/// Observed reap of the server-side tmux session on an EXPLICIT close
/// (plan W6 AC4, ≙ Swift `SessionReaper`). Detach-on-disconnect, kill-on-close
/// (Architecture §4.10): a disconnect leaves the session alive for reconnect; the
/// user closing the pane kills it so sessions don't pile up. The command returns
/// only after the kill command completes and surfaces authentication/transport errors.
#[tauri::command]
pub async fn reap_session(state: State<'_, AppState>, params: ReapParams) -> Result<(), String> {
    let auth = match params.auth {
        SshAuth::Password { password } => AuthParams::Password(password),
        SshAuth::Key { pem, passphrase } => AuthParams::Key(
            crate::secrets::key_store::import_openssh_private_key(&pem, passphrase.as_deref())
                .map_err(|error| error.to_string())?,
        ),
    };
    let runner = crate::remote::command_runner::RemoteCommandRunner::new(
        params.host,
        params.port,
        params.username,
        auth,
        state.pool().clone(),
        state.known_hosts(),
    );
    crate::remote::reaper::reap(runner, params.tmux_id)
        .await
        .map_err(|error| error.to_string())
}

/// Resolves an [`SshSpawnParams`] auth block into [`AuthParams`], importing a PEM
/// key if needed. Shared by the W9 git/file commands (which reuse the spawn-params
/// shape for their `ssh` object — host/port/username/auth — per the IPC contract).
fn resolve_auth(auth: SshAuth) -> Result<AuthParams, String> {
    Ok(match auth {
        SshAuth::Password { password } => AuthParams::Password(password),
        SshAuth::Key { pem, passphrase } => {
            let key =
                crate::secrets::key_store::import_openssh_private_key(&pem, passphrase.as_deref())
                    .map_err(|e| e.to_string())?;
            AuthParams::Key(key)
        }
    })
}

// ── Files & Git panel commands (cross-platform: local / WSL / SSH) ───────────
//
// One `FileTarget` discriminated union (matching the TS `FileTarget`) selects the
// runtime. Tauri binds the invoke key `target` to the `target` parameter, so the
// wire payload is `{ target: { kind, … } }` (+ `{ path }` where applicable). The
// `ssh` variant reuses the `SshSpawnParams` shape (its spawn-only extras are
// `#[serde(default)]`, so the frontend sends a clean `{ host, port, username,
// auth }`); the SSH arm keeps the existing `remote::{git,command_runner,
// file_transfer}` behavior verbatim — only `local`/`wsl` are new.

/// Hard cap on a single file read (512 KB), to avoid pulling an enormous file
/// into the IPC channel. A larger file is truncated to this prefix.
const READ_FILE_CAP_BYTES: usize = crate::fsops::READ_FILE_CAP_BYTES;

/// Where a Files/Git op runs (mirrors the TS `FileTarget`, serde tag = "kind").
/// `Local` = native host shell (PowerShell/pwsh/cmd) with a native `cwd`; `Wsl` =
/// the default WSL distro with a Linux `cwd`; `Ssh` = remote, carrying the same
/// `SshSpawnParams` an ssh pane holds plus the working-dir `cwd`.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum FileTarget {
    Local { cwd: String },
    Wsl { cwd: String },
    Ssh { ssh: SshSpawnParams, cwd: String },
}

/// Builds a one-shot [`RemoteCommandRunner`](crate::remote::command_runner) from
/// the SSH coordinates and the shared pool/store, runs `command`, and returns its
/// output. Does NOT open a persistent shell — exec-only over a throwaway pooled
/// channel (the W9 SSH path, reused by status/diff/list).
async fn run_remote(
    state: &AppState,
    ssh: SshSpawnParams,
    command: String,
) -> Result<String, String> {
    let auth = resolve_auth(ssh.auth)?;
    let runner = crate::remote::command_runner::RemoteCommandRunner::new(
        ssh.host,
        ssh.port,
        ssh.username,
        auth,
        state.pool().clone(),
        state.known_hosts(),
    );
    runner.run(&command).await.map_err(|e| e.to_string())
}

/// Reads a file over SFTP (russh-sftp, NOT a shell `cat`), capped, UTF-8-lossy.
/// `path` must be absolute or home-relative (the frontend pre-joins it onto the
/// cwd); the target's `cwd` is not applied here.
async fn read_remote(
    state: &AppState,
    ssh: SshSpawnParams,
    path: &str,
) -> Result<String, String> {
    let auth = resolve_auth(ssh.auth)?;
    let transfer = crate::remote::file_transfer::RemoteFileTransfer::new(
        ssh.host,
        ssh.port,
        ssh.username,
        auth,
        state.pool().clone(),
        state.known_hosts(),
    );
    let bytes = transfer
        .read(path, READ_FILE_CAP_BYTES)
        .await
        .map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Runs a blocking `fsops::{local,wsl}` op off the async runtime, flattening both
/// the join error and the op's `anyhow::Error` into the command's `String` error.
/// The local/wsl adapters use blocking `std::fs` / `std::process::Command`, so they
/// must not run directly on a Tauri async worker.
async fn run_blocking<T: Send + 'static>(
    f: impl FnOnce() -> anyhow::Result<T> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Lists one directory level for the panel's Files browser. Dispatches on the
/// target: native `std::fs`, `wsl.exe -- ls`, or a remote `ls` over the command
/// runner (all parsed/sorted by the shared `fsops` logic).
#[tauri::command]
pub async fn fs_list_dir(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<Vec<crate::fsops::DirEntry>, String> {
    match target {
        FileTarget::Local { cwd } => run_blocking(move || crate::fsops::local::list_dir(&cwd)).await,
        FileTarget::Wsl { cwd } => run_blocking(move || crate::fsops::wsl::list_dir(&cwd)).await,
        FileTarget::Ssh { ssh, cwd } => {
            let raw = run_remote(
                &state,
                ssh,
                crate::fsops::ssh_ls_command(&cwd, crate::fsops::OUTPUT_CAP_BYTES),
            )
            .await?;
            let mut entries = crate::fsops::parse_ls_ap1(&raw);
            crate::fsops::sort_entries(&mut entries);
            Ok(entries)
        }
    }
}

/// Reads a file (read-only) for the File viewer. `path` is absolute or relative
/// to the target's cwd (resolved per path-flavor). Native → `std::fs`, WSL →
/// `wsl.exe -- head -c`, SSH → SFTP.
#[tauri::command]
pub async fn fs_read_file(
    state: State<'_, AppState>,
    target: FileTarget,
    path: String,
) -> Result<String, String> {
    match target {
        FileTarget::Local { cwd } => {
            run_blocking(move || crate::fsops::local::read_file(&path, &cwd, READ_FILE_CAP_BYTES))
                .await
        }
        FileTarget::Wsl { cwd: _ } => {
            run_blocking(move || crate::fsops::wsl::read_file(&path, READ_FILE_CAP_BYTES)).await
        }
        FileTarget::Ssh { ssh, cwd: _ } => read_remote(&state, ssh, &path).await,
    }
}

/// `git status --porcelain=v2 --branch` for the target's cwd. Returns the raw
/// porcelain text (with any folded git error) for the frontend parser.
#[tauri::command]
pub async fn vcs_git_status(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<String, String> {
    match target {
        FileTarget::Local { cwd } => {
            let args = crate::fsops::git_status_args(&cwd);
            run_blocking(move || crate::fsops::local::git(&args, crate::fsops::OUTPUT_CAP_BYTES)).await
        }
        FileTarget::Wsl { cwd } => {
            let args = crate::fsops::git_status_args(&cwd);
            run_blocking(move || crate::fsops::wsl::git(&args, crate::fsops::OUTPUT_CAP_BYTES)).await
        }
        FileTarget::Ssh { ssh, cwd } => {
            run_remote(&state, ssh, crate::remote::git::status_command(&cwd)).await
        }
    }
}

/// `git diff [--cached] [-- <path>]` for the target's cwd. `staged` selects the
/// index-vs-HEAD (staged) diff. Returns the raw unified diff.
#[tauri::command]
pub async fn vcs_git_diff(
    state: State<'_, AppState>,
    target: FileTarget,
    path: Option<String>,
    staged: Option<bool>,
) -> Result<String, String> {
    let staged = staged.unwrap_or(false);
    match target {
        FileTarget::Local { cwd } => {
            let args = crate::fsops::git_diff_args(&cwd, path.as_deref(), staged);
            run_blocking(move || crate::fsops::local::git(&args, crate::fsops::OUTPUT_CAP_BYTES)).await
        }
        FileTarget::Wsl { cwd } => {
            let args = crate::fsops::git_diff_args(&cwd, path.as_deref(), staged);
            run_blocking(move || crate::fsops::wsl::git(&args, crate::fsops::OUTPUT_CAP_BYTES)).await
        }
        FileTarget::Ssh { ssh, cwd } => {
            run_remote(
                &state,
                ssh,
                crate::remote::git::diff_command(&cwd, path.as_deref(), staged),
            )
            .await
        }
    }
}

// ── lazygit write + listing commands (cross-transport) ───────────────────────
// Each dispatches on the FileTarget exactly like the read commands above: native
// `git` argv (no shell → injection-safe), `wsl.exe -- git` argv, or a re-quoted
// remote shell string. The local/wsl `git()` runner returns merged stdout+stderr
// (folded errors surface) and never errors on a non-zero git exit, so the panel's
// command-log can show what happened. `cap` bounds every capture.

/// Runs the native/WSL `git <args>` for a [`FileTarget`], or the SSH `command`,
/// capping output. The `args`/`command` are built by the caller per-op so this
/// stays a thin dispatcher (the one shape all write/list ops share).
async fn dispatch_git(
    state: &AppState,
    target: FileTarget,
    local_wsl_args: Vec<String>,
    ssh_command: impl FnOnce(&str) -> String + Send,
) -> Result<String, String> {
    const CAP: usize = crate::fsops::OUTPUT_CAP_BYTES;
    match target {
        FileTarget::Local { cwd: _ } => {
            run_blocking(move || crate::fsops::local::git(&local_wsl_args, CAP)).await
        }
        FileTarget::Wsl { cwd: _ } => {
            run_blocking(move || crate::fsops::wsl::git(&local_wsl_args, CAP)).await
        }
        FileTarget::Ssh { ssh, cwd } => run_remote(state, ssh, ssh_command(&cwd)).await,
    }
}

/// Returns the cwd of a [`FileTarget`] (the working dir the op runs against).
fn target_cwd(target: &FileTarget) -> &str {
    match target {
        FileTarget::Local { cwd } | FileTarget::Wsl { cwd } | FileTarget::Ssh { cwd, .. } => cwd,
    }
}

/// `git add` — stage one path (`-- <path>`) or everything (`-A`, `path` = None).
#[tauri::command]
pub async fn vcs_git_stage(
    state: State<'_, AppState>,
    target: FileTarget,
    path: Option<String>,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_add_args(&cwd, path.as_deref());
    let p = path.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::stage_command(c, p.as_deref())
    })
    .await
}

/// `git reset -q HEAD` — unstage one path or everything (`path` = None).
#[tauri::command]
pub async fn vcs_git_unstage(
    state: State<'_, AppState>,
    target: FileTarget,
    path: Option<String>,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_reset_args(&cwd, path.as_deref());
    let p = path.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::unstage_command(c, p.as_deref())
    })
    .await
}

/// Discard a path's changes: tracked → `git checkout -- <path>`; untracked →
/// `git clean -fd -- <path>`. The frontend confirms before calling (destructive).
#[tauri::command]
pub async fn vcs_git_discard(
    state: State<'_, AppState>,
    target: FileTarget,
    path: String,
    untracked: bool,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = if untracked {
        crate::fsops::git_clean_args(&cwd, &path)
    } else {
        crate::fsops::git_checkout_path_args(&cwd, &path)
    };
    let p = path.clone();
    dispatch_git(&state, target, args, move |c| {
        if untracked {
            crate::remote::git::clean_command(c, &p)
        } else {
            crate::remote::git::checkout_path_command(c, &p)
        }
    })
    .await
}

/// `git commit -m <message>`.
#[tauri::command]
pub async fn vcs_git_commit(
    state: State<'_, AppState>,
    target: FileTarget,
    message: String,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_commit_args(&cwd, &message);
    let m = message.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::commit_command(c, &m)
    })
    .await
}

/// `git branch --list --format=…` — local branches (raw TAB-separated lines).
#[tauri::command]
pub async fn vcs_git_branches(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_branch_list_args(&cwd);
    dispatch_git(&state, target, args, crate::remote::git::branch_list_command).await
}

/// Rejects a branch/ref that begins with `-`. On the native/WSL argv path a ref is
/// passed WITHOUT a `--` separator (a `--` would change `checkout <branch>` into the
/// file-restore form), so a leading `-` could otherwise be read as a git flag. git
/// itself forbids a branch name starting with `-`, so this only ever rejects a
/// malformed input — but it closes that flag-injection surface in a version-
/// independent way (the SSH path is already single-quoted).
fn reject_flaglike(name: &str) -> Result<(), String> {
    if name.starts_with('-') {
        return Err(format!("invalid name {name:?}: must not start with '-'"));
    }
    Ok(())
}

/// `git checkout <branch>` — switch to an existing branch.
#[tauri::command]
pub async fn vcs_git_checkout(
    state: State<'_, AppState>,
    target: FileTarget,
    branch: String,
) -> Result<String, String> {
    reject_flaglike(&branch)?;
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_checkout_args(&cwd, &branch);
    let b = branch.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::checkout_command(c, &b)
    })
    .await
}

/// `git checkout -b <name>` — create + switch to a new branch.
#[tauri::command]
pub async fn vcs_git_create_branch(
    state: State<'_, AppState>,
    target: FileTarget,
    name: String,
) -> Result<String, String> {
    reject_flaglike(&name)?;
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_create_branch_args(&cwd, &name);
    let n = name.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::create_branch_command(c, &n)
    })
    .await
}

/// `git stash list` — raw `stash@{N}: …` lines.
#[tauri::command]
pub async fn vcs_git_stash_list(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_stash_list_args(&cwd);
    dispatch_git(&state, target, args, crate::remote::git::stash_list_command).await
}

/// `git stash push [-m <message>]` — stash all current changes.
#[tauri::command]
pub async fn vcs_git_stash_push(
    state: State<'_, AppState>,
    target: FileTarget,
    message: Option<String>,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_stash_push_args(&cwd, message.as_deref());
    let m = message.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::stash_push_command(c, m.as_deref())
    })
    .await
}

/// `git stash <op> stash@{<index>}` for `op` ∈ {apply, pop, drop}. The frontend
/// passes a known op string; an unknown op is rejected (no shell, but be strict).
#[tauri::command]
pub async fn vcs_git_stash_op(
    state: State<'_, AppState>,
    target: FileTarget,
    op: String,
    index: usize,
) -> Result<String, String> {
    let op = match op.as_str() {
        "apply" | "pop" | "drop" => op,
        other => return Err(format!("unknown stash op: {other}")),
    };
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_stash_op_args(&cwd, &op, index);
    let o = op.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::stash_op_command(c, &o, index)
    })
    .await
}

/// `git log -n <limit> --pretty=format:…` — recent commits (raw 0x1f-separated lines).
#[tauri::command]
pub async fn vcs_git_log(
    state: State<'_, AppState>,
    target: FileTarget,
    limit: Option<usize>,
) -> Result<String, String> {
    let limit = limit.unwrap_or(100).clamp(1, 1000);
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_log_args(&cwd, limit);
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::log_command(c, limit)
    })
    .await
}

/// `git show <rev>` — the diff for a commit or stash (e.g. `abc123` or `stash@{0}`).
#[tauri::command]
pub async fn vcs_git_show(
    state: State<'_, AppState>,
    target: FileTarget,
    rev: String,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_show_args(&cwd, &rev);
    let r = rev.clone();
    dispatch_git(&state, target, args, move |c| {
        crate::remote::git::show_command(c, &r)
    })
    .await
}

/// `git push` — push the current branch to its upstream.
#[tauri::command]
pub async fn vcs_git_push(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_push_args(&cwd);
    dispatch_git(&state, target, args, crate::remote::git::push_command).await
}

/// `git pull` — integrate the upstream into the current branch.
#[tauri::command]
pub async fn vcs_git_pull(
    state: State<'_, AppState>,
    target: FileTarget,
) -> Result<String, String> {
    let cwd = target_cwd(&target).to_string();
    let args = crate::fsops::git_pull_args(&cwd);
    dispatch_git(&state, target, args, crate::remote::git::pull_command).await
}

/// Loads the local project catalog (plan W7, ≙ the SwiftData store). The frontend
/// owns the project list; this reports missing and recovery-required states so
/// the frontend cannot mistake corrupt or unreadable data for a blank catalog.
#[tauri::command]
pub fn load_catalog(app: tauri::AppHandle) -> Result<CatalogLoadResult, String> {
    let path = Catalog::app_path(&app).map_err(|e| e.to_string())?;
    Ok(Catalog::load(&path))
}

/// Persists the whole project catalog to `catalog.json`. The dataset is small, so
/// the frontend saves the full catalog on every mutation (the Swift app's pattern).
#[tauri::command]
pub fn save_catalog(
    app: tauri::AppHandle,
    catalog: Catalog,
    allow_recovery_overwrite: bool,
) -> Result<CatalogSaveReport, String> {
    let path = Catalog::app_path(&app).map_err(|e| e.to_string())?;
    catalog
        .save(&path, allow_recovery_overwrite)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reject_flaglike_blocks_a_leading_dash_ref() {
        // A branch/ref starting with '-' is rejected (it would be read as a git flag
        // on the `--`-free native/WSL `checkout <branch>` argv path).
        assert!(reject_flaglike("--upload-pack=evil").is_err());
        assert!(reject_flaglike("-f").is_err());
        // Real refnames (git forbids a leading '-') pass through untouched.
        assert!(reject_flaglike("main").is_ok());
        assert!(reject_flaglike("feature/x").is_ok());
        assert!(reject_flaglike("release-1.2").is_ok());
    }

    /// Pins the transfer IPC shapes the TS side (`src/ipc.ts`) relies on.
    #[test]
    fn transfer_ipc_shapes_match_the_frontend() {
        let side: TransferSide = serde_json::from_value(serde_json::json!({
            "kind": "ssh",
            "path": "~/proj",
            "ssh": { "host": "h", "username": "u", "auth": { "method": "password", "password": "p" } }
        }))
        .unwrap();
        assert!(matches!(side, TransferSide::Ssh { ref path, ref ssh } if path == "~/proj" && ssh.port == 22));
        let side: TransferSide =
            serde_json::from_value(serde_json::json!({ "kind": "local", "path": "" })).unwrap();
        assert!(matches!(side, TransferSide::Local { ref path } if path.is_empty()));

        let d: Direction = serde_json::from_value(serde_json::json!("download")).unwrap();
        assert_eq!(d, Direction::Download);
        let c: ConflictPolicy = serde_json::from_value(serde_json::json!("skip")).unwrap();
        assert_eq!(c, ConflictPolicy::Skip);

        let started = serde_json::to_value(TransferEvent::Started { total_bytes: 5, total_files: 1 }).unwrap();
        assert_eq!(started, serde_json::json!({ "kind": "started", "total_bytes": 5, "total_files": 1 }));
        let finished = serde_json::to_value(TransferEvent::Finished {
            status: TransferStatus::Cancelled,
            bytes_done: 1,
            files_done: 0,
            skipped: 2,
            error: None,
        })
        .unwrap();
        assert_eq!(
            finished,
            serde_json::json!({
                "kind": "finished", "status": "cancelled", "bytes_done": 1,
                "files_done": 0, "skipped": 2, "error": null
            })
        );
        let listing = serde_json::to_value(TransferListing {
            path: "/h".into(),
            entries: vec![crate::fsops::DirEntry { name: "a".into(), is_dir: false, size: Some(3) }],
        })
        .unwrap();
        assert_eq!(
            listing,
            serde_json::json!({ "path": "/h", "entries": [{ "name": "a", "is_dir": false, "size": 3 }] })
        );
    }
}

// ---------------------------------------------------------------------------
// File-transfer popup (local ↔ SSH over SFTP)
// ---------------------------------------------------------------------------

/// One side of the transfer popup: the local machine or the SSH host.
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum TransferSide {
    Local { path: String },
    Ssh { ssh: SshSpawnParams, path: String },
}

/// A listed folder: the path actually shown (home for an empty path, canonical
/// on the remote side) and its entries.
#[derive(serde::Serialize)]
pub struct TransferListing {
    pub path: String,
    pub entries: Vec<crate::fsops::DirEntry>,
}

async fn open_sftp(state: &AppState, ssh: SshSpawnParams) -> Result<SftpClient, String> {
    let auth = resolve_auth(ssh.auth)?;
    SftpClient::open(
        state.pool(),
        &ssh.host,
        ssh.port,
        &ssh.username,
        auth,
        state.known_hosts(),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn transfer_list(
    state: State<'_, AppState>,
    side: TransferSide,
) -> Result<TransferListing, String> {
    let (path, entries) = match side {
        TransferSide::Local { path } => run_blocking(move || sftp_transfer::list_local(&path)).await?,
        TransferSide::Ssh { ssh, path } => {
            let client = open_sftp(&state, ssh).await?;
            let listed = client.list(&path).await.map_err(|e| e.to_string());
            client.close().await;
            listed?
        }
    };
    Ok(TransferListing { path, entries })
}

#[tauri::command]
pub async fn transfer_mkdir(
    state: State<'_, AppState>,
    side: TransferSide,
    name: String,
) -> Result<String, String> {
    match side {
        TransferSide::Local { path } => {
            run_blocking(move || sftp_transfer::mkdir_local(&path, &name)).await
        }
        TransferSide::Ssh { ssh, path } => {
            let client = open_sftp(&state, ssh).await?;
            let made = client.mkdir(&path, &name).await.map_err(|e| e.to_string());
            client.close().await;
            made
        }
    }
}

/// Runs one transfer; progress streams over `on_event` and the command returns
/// when it ends. `transfer_id` is chosen by the popup so it can cancel.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn transfer_start(
    state: State<'_, AppState>,
    registry: State<'_, TransferRegistry>,
    transfer_id: String,
    ssh: SshSpawnParams,
    direction: Direction,
    sources: Vec<String>,
    dest_dir: String,
    conflict: ConflictPolicy,
    on_event: Channel<TransferEvent>,
) -> Result<TransferStatus, String> {
    let registration = registry.register(&transfer_id);
    let mut emit = |event: TransferEvent| {
        let _ = on_event.send(event);
    };
    let client = match open_sftp(&state, ssh).await {
        Ok(client) => client,
        Err(error) => {
            emit(TransferEvent::Finished {
                status: TransferStatus::Error,
                bytes_done: 0,
                files_done: 0,
                skipped: 0,
                error: Some(error),
            });
            return Ok(TransferStatus::Error);
        }
    };
    let request = TransferRequest {
        direction,
        sources,
        dest_dir,
        conflict,
    };
    let status = sftp_transfer::run_transfer(&client, request, &registration.flag, &mut emit).await;
    client.close().await;
    Ok(status)
}

#[tauri::command]
pub fn transfer_cancel(registry: State<'_, TransferRegistry>, transfer_id: String) {
    registry.cancel(&transfer_id);
}
