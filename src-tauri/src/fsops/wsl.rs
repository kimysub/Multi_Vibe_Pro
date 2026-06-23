//! WSL runtime adapter for the Files & Git panel. A WSL pane runs inside the
//! default distro (the pane spawn uses bare `wsl.exe --cd`, no `-d`), so file/git
//! ops target that same default distro by exec-ing `wsl.exe -- <prog> <args…>`.
//!
//! Forwarding as ARGV (not a shell line) is the safety property: `wsl.exe --`
//! hands the remaining argv straight to the Linux program, so a dir/path with
//! spaces or shell metacharacters is one literal argument — no injection surface
//! (mirrors `session::shell::wsl_cd_args`). The pure builders ([`super::ls_argv`]
//! / [`super::git_status_args`] / [`super::git_diff_args`]) produce that argv; the
//! `wsl.exe` exec here is the on-device Windows gate.

use std::process::Command;

use super::{cap_lossy, ls_argv, parse_ls_ap1, sort_entries, DirEntry};

/// `wsl.exe -- ls -Ap1 --color=never [-- <cwd>]`, parsed into sorted entries.
/// An empty `cwd` lists the distro login home.
pub fn list_dir(cwd: &str) -> anyhow::Result<Vec<DirEntry>> {
    let out = run(&ls_argv(cwd))?;
    let mut entries = parse_ls_ap1(&out);
    sort_entries(&mut entries);
    Ok(entries)
}

/// `wsl.exe -- head -c <cap> -- <path>` — reads a bounded prefix without a shell
/// (`head` reads the file directly), UTF-8-lossy. `path` must be absolute or
/// already joined onto the cwd by the caller (the frontend always pre-joins): a
/// bare relative path would resolve against `wsl.exe`'s default login dir, not the
/// pane's cwd. (Unlike [`local::read_file`](super::local::read_file), which joins.)
pub fn read_file(path: &str, cap: usize) -> anyhow::Result<String> {
    let argv = vec![
        "head".to_string(),
        "-c".to_string(),
        cap.to_string(),
        "--".to_string(),
        path.to_string(),
    ];
    run(&argv)
}

/// `wsl.exe -- git <args…>` (args already carry `-C <cwd>`), stdout+stderr
/// merged and capped. `Ok` even on a non-zero git exit (folded errors surface);
/// `Err` only when `wsl.exe` itself can't be spawned.
pub fn git(args: &[String], cap: usize) -> anyhow::Result<String> {
    let mut argv = vec!["git".to_string()];
    argv.extend_from_slice(args);
    run_capped(&argv, cap)
}

/// Runs `wsl.exe -- <argv>` and returns stdout (capped at [`super::OUTPUT_CAP_BYTES`]).
fn run(argv: &[String]) -> anyhow::Result<String> {
    run_capped(argv, super::OUTPUT_CAP_BYTES)
}

fn run_capped(argv: &[String], cap: usize) -> anyhow::Result<String> {
    let mut cmd = Command::new("wsl.exe");
    cmd.arg("--").args(argv);
    super::suppress_console(&mut cmd); // no console flash on Windows
    let output = cmd
        .output()
        .map_err(|e| anyhow::anyhow!("wsl.exe not available ({e})"))?;
    let mut merged = output.stdout;
    merged.extend_from_slice(&output.stderr);
    Ok(cap_lossy(&merged, cap))
}

#[cfg(test)]
mod tests {
    use super::super::{git_status_args, ls_argv};

    // The WSL adapter's correctness is in the argv it forwards (the pure builders),
    // verified here; the live `wsl.exe` exec is the on-device gate.

    #[test]
    fn forwarded_list_argv_is_names_only_one_level() {
        assert_eq!(
            ls_argv("/home/me/proj"),
            vec!["ls", "-Ap1", "--color=never", "--", "/home/me/proj"]
        );
    }

    #[test]
    fn forwarded_git_argv_uses_dash_c_cwd() {
        let args = git_status_args("/home/me/proj");
        assert_eq!(&args[0..2], ["-C", "/home/me/proj"]);
        assert!(args.iter().any(|a| a == "--no-pager"));
    }
}
