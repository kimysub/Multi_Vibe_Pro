//! Multi Vibe Pro — Windows terminal app (Tauri 2 + Rust core + xterm.js frontend).
//!
//! Module map mirrors `.omc/plans/windows-port-plan.md` §2, porting the Mac/iOS
//! app's architecture as design (not code):
//!   - `session`  — the transport seam (≙ Swift `SessionHandle`): a `Session` trait
//!                  with a local-PTY conformer today and an SSH conformer (W1).
//!   - `ssh`      — russh engine + pool + TOFU handler + auth ladder (W1/W3, stubs).
//!   - `hostkey`  — host-key Trust-On-First-Use store + verifier (ported, tested).
//!   - `tmux`     — pure transparent-tmux command builders (ported, tested) + provisioner (W6).
//!   - `model`    — pure `PaneLayout` split-tree (ported, tested) + catalog records.
//!   - `catalog`  — local JSON catalog (replaces SwiftData; W7).
//!   - `secrets`  — OS credential vault wrapper (keyring: Credential Manager / Keychain).
//!   - `remote`   — one-shot SSH exec + SFTP for the tmux provisioner (W6, stubs).

// Bootstrap scaffold: several modules are ported pure-logic or W1+ stubs whose
// public items are exercised by tests / future milestones, not yet by the app.
#![allow(dead_code)]

mod commands;
mod open_root;
mod root_location;
mod state;

mod catalog;
mod fsops;
mod hostkey;
mod model;
mod remote;
mod secrets;
mod session;
mod ssh;
mod tmux;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|_app| {
            // In-app update (check / download / install / restart): desktop only.
            #[cfg(desktop)]
            {
                _app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                _app.handle().plugin(tauri_plugin_process::init())?;
            }
            Ok(())
        })
        .manage(AppState::new())
        .manage(remote::sftp_transfer::TransferRegistry::default())
        .invoke_handler(tauri::generate_handler![
            root_location::classify_local_root,
            open_root::open_project_root,
            commands::spawn,
            commands::write,
            commands::resize,
            commands::close,
            commands::reap_session,
            commands::fs_list_dir,
            commands::fs_read_file,
            commands::vcs_git_status,
            commands::vcs_git_diff,
            commands::vcs_git_stage,
            commands::vcs_git_unstage,
            commands::vcs_git_discard,
            commands::vcs_git_commit,
            commands::vcs_git_branches,
            commands::vcs_git_checkout,
            commands::vcs_git_create_branch,
            commands::vcs_git_stash_list,
            commands::vcs_git_stash_push,
            commands::vcs_git_stash_op,
            commands::vcs_git_log,
            commands::vcs_git_show,
            commands::vcs_git_push,
            commands::vcs_git_pull,
            commands::load_catalog,
            commands::save_catalog,
            commands::transfer_list,
            commands::transfer_mkdir,
            commands::transfer_start,
            commands::transfer_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
