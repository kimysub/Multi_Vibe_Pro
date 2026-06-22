//! tmux auto-provisioner (plan W6, ≙ Swift `TmuxProvisioner`).
//!
//! Installs a static tmux onto hosts that lack one, so the transparent persistence
//! backend (Architecture §4.6) works everywhere:
//!   1. detect the remote platform (`uname -sm`) — Linux x86_64 / aarch64 covered,
//!      Darwin/BSD deliberately UNCOVERED → an honest "persistence unavailable"
//!      verdict (never a false claim);
//!   2. when covered AND tmux is absent, SFTP-upload the SHA-256-pinned bundled
//!      binary to `$HOME/.local/terminalapp/bin/tmux` (mode 0755);
//!   3. DUAL-HASH GATE — the bundled bytes are verified BEFORE upload (in
//!      [`crate::tmux::binary_catalog`]), then re-hashed ON THE REMOTE after upload
//!      (`sha256sum || shasum -a 256`; the pin is NEVER embedded in the command, so
//!      the PTY's command echo cannot false-match it). A mismatch removes the file
//!      and fails loudly;
//!   4. a strict `tmux -V` gate (a `tmux <version>` line, not a naive
//!      `contains("tmux")` that the error path "…/tmux: cannot execute" would pass).
//!
//! The provisioned path matches `tmux::launcher`'s fallback
//! (`$HOME/.local/terminalapp/bin/tmux`), so a provisioned binary is picked up by
//! `persistent_command` / `kill_command` automatically.

use crate::remote::command_runner::RemoteCommandRunner;
use crate::remote::file_transfer::RemoteFileTransfer;
use crate::tmux::binary_catalog::sha256_hex;

/// Remote OS from `uname -s`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Linux,
    Darwin,
}

impl Os {
    /// The manifest/`uname` rendering ("Linux" / "Darwin").
    pub fn as_str(&self) -> &'static str {
        match self {
            Os::Linux => "Linux",
            Os::Darwin => "Darwin",
        }
    }

    fn parse(token: &str) -> Option<Os> {
        match token {
            "Linux" => Some(Os::Linux),
            "Darwin" => Some(Os::Darwin),
            _ => None,
        }
    }
}

/// Remote CPU arch from `uname -m`, normalized to the two we ship.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arch {
    X86_64,
    Arm64,
}

impl Arch {
    /// The manifest rendering ("x86_64" / "arm64").
    pub fn as_str(&self) -> &'static str {
        match self {
            Arch::X86_64 => "x86_64",
            Arch::Arm64 => "arm64",
        }
    }
}

/// Remote platform identity from `uname -sm`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HostInfo {
    pub os: Os,
    pub arch: Arch,
}

/// Typed provisioning failures (integrity verdicts, distinct from transport
/// errors). The catalog half of the dual-hash gate lives in
/// [`crate::tmux::binary_catalog::CatalogError`].
#[derive(Debug, PartialEq, Eq)]
pub enum ProvisionError {
    /// The remote re-hash after upload did not match the pin (truncated/corrupt
    /// upload, or the remote reported no hash). The uploaded file was removed.
    UploadVerificationFailed {
        expected: String,
        actual: Option<String>,
    },
    /// The installed binary did not report a `tmux <version>` line (corrupt/wrong
    /// payload, or wrong-platform binary that won't execute).
    VerificationFailed { detail: String },
}

impl std::fmt::Display for ProvisionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ProvisionError::UploadVerificationFailed { expected, actual } => write!(
                f,
                "uploaded tmux failed remote hash verification: expected {expected}, got {actual:?}"
            ),
            ProvisionError::VerificationFailed { detail } => {
                write!(f, "provisioned tmux failed `-V` verification: {detail}")
            }
        }
    }
}

impl std::error::Error for ProvisionError {}

/// Home-relative install dir (SFTP paths are home-relative; the launcher
/// references it as `$HOME/.local/terminalapp/bin`).
pub const DEFAULT_REMOTE_DIR: &str = ".local/terminalapp/bin";

// ---- PURE parsers + command builders (the unit-tested core) ----

/// PURE parse of `uname -sm` ("Linux x86_64", "Linux aarch64", "Darwin arm64").
/// Unknown OS/arch → `None` (the caller reports honestly, never guesses a
/// payload). `amd64`→x86_64 and `aarch64`→arm64 are normalized.
pub fn parse_uname(output: &str) -> Option<HostInfo> {
    let mut parts = output.split_whitespace();
    let os = Os::parse(parts.next()?)?;
    let arch = match parts.next()? {
        "x86_64" | "amd64" => Arch::X86_64,
        "arm64" | "aarch64" => Arch::Arm64,
        _ => return None,
    };
    Some(HostInfo { os, arch })
}

/// PURE parse of `sha256sum`/`shasum -a 256` output: the first standalone
/// 64-hex-char token (lowercased). PTY noise — the command echo, the prompt, the
/// hashed file's PATH — contains no such token, so this isolates the real hash.
/// `None` when no hash was reported (e.g. neither tool present).
pub fn parse_sha256(output: &str) -> Option<String> {
    output
        .split(|c: char| c.is_whitespace())
        .map(|t| t.to_ascii_lowercase())
        .find(|t| t.len() == 64 && t.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// PURE check of `tmux -V` output: STRICT — a line trimming to a `tmux ` prefix.
/// A naive `contains("tmux")` passes on FAILURE output too ("…/tmux: cannot
/// execute binary file"), so require the version-banner shape instead.
pub fn prints_tmux_version(output: &str) -> bool {
    output.lines().any(|line| line.trim().starts_with("tmux "))
}

/// Shell-side install dir: a home-relative dir gets the `$HOME/` prefix (matching
/// SFTP's home-relative default); an absolute dir (tests use /tmp) passes through.
pub fn shell_dir(remote_dir: &str) -> String {
    if remote_dir.starts_with('/') {
        remote_dir.to_string()
    } else {
        format!("$HOME/{remote_dir}")
    }
}

/// `uname -sm` — the one-shot platform probe.
pub const UNAME_COMMAND: &str = "uname -sm";

/// `mkdir -p "<shell_dir>"` — ensure the install dir exists before the upload.
pub fn mkdir_command(remote_dir: &str) -> String {
    format!("mkdir -p \"{}\"", shell_dir(remote_dir))
}

/// The remote re-hash command. CRITICAL: the pin is NOT in the command (a PTY
/// echoes the command line, and an echoed pin would satisfy [`parse_sha256`]).
/// Linux ships `sha256sum`; macOS / the test sshd ship `shasum -a 256`.
pub fn remote_hash_command(remote_dir: &str) -> String {
    let dir = shell_dir(remote_dir);
    format!(
        "(command -v sha256sum >/dev/null 2>&1 && sha256sum \"{dir}/tmux\") \
|| shasum -a 256 \"{dir}/tmux\""
    )
}

/// `"<shell_dir>/tmux" -V 2>&1` — the strict version gate (stderr merged so a
/// failure's diagnostic is captured for [`prints_tmux_version`] to reject).
pub fn version_command(remote_dir: &str) -> String {
    format!("\"{}/tmux\" -V 2>&1", shell_dir(remote_dir))
}

/// `rm -f "<shell_dir>/tmux"` — cleanup on a remote-hash mismatch.
pub fn remove_command(remote_dir: &str) -> String {
    format!("rm -f \"{}/tmux\"", shell_dir(remote_dir))
}

/// Honest availability probe command: a system tmux on PATH OR an executable
/// provisioned binary (`echo` markers keep the PTY output unambiguous).
pub fn availability_command(remote_dir: &str) -> String {
    let dir = shell_dir(remote_dir);
    format!(
        "if command -v tmux >/dev/null 2>&1 || [ -x \"{dir}/tmux\" ]; \
then echo TMUX_PRESENT; else echo TMUX_ABSENT; fi"
    )
}

// ---- The live provisioner (one-shot commands + SFTP over the pool) ----

/// Drives the detect → upload → dual-hash → verify flow over a
/// [`RemoteCommandRunner`] + [`RemoteFileTransfer`] (both bound to the same host
/// and sharing the pooled connection).
pub struct TmuxProvisioner {
    runner: RemoteCommandRunner,
    transfer: RemoteFileTransfer,
    /// Home-relative install dir; injectable so tests can use a /tmp dir.
    remote_dir: String,
}

impl TmuxProvisioner {
    pub fn new(runner: RemoteCommandRunner, transfer: RemoteFileTransfer) -> Self {
        Self {
            runner,
            transfer,
            remote_dir: DEFAULT_REMOTE_DIR.to_string(),
        }
    }

    /// Override the install dir (tests use a writable /tmp path).
    pub fn with_remote_dir(mut self, dir: impl Into<String>) -> Self {
        self.remote_dir = dir.into();
        self
    }

    fn binary_path(&self) -> String {
        format!("{}/tmux", self.remote_dir)
    }

    /// Asks the remote what it is (drives payload selection by the caller).
    /// `None` = an unparseable / uncovered platform.
    pub async fn detect_host(&self) -> anyhow::Result<Option<HostInfo>> {
        Ok(parse_uname(&self.runner.run(UNAME_COMMAND).await?))
    }

    /// Honest probe: is a usable tmux already present (system OR provisioned)?
    pub async fn is_tmux_available(&self) -> anyhow::Result<bool> {
        let out = self.runner.run(&availability_command(&self.remote_dir)).await?;
        Ok(out.contains("TMUX_PRESENT"))
    }

    /// Installs `payload` as the provisioned tmux and PROVES it runs:
    /// `mkdir -p` → SFTP write (mode 0755) → remote re-hash gate → strict `tmux -V`.
    /// `expected_sha256` is the pin verified locally by the catalog; it is checked
    /// again here on the remote (the second half of the dual-hash gate). Pass
    /// `None` to skip both remote hash checks (mechanism tests only).
    pub async fn provision(
        &self,
        payload: &[u8],
        expected_sha256: Option<&str>,
    ) -> anyhow::Result<()> {
        let pin = expected_sha256.map(|p| p.to_lowercase());

        // Defense in depth: re-verify the payload bytes locally one more time
        // before any byte leaves the device (the catalog already did this, but a
        // direct caller might not have).
        if let Some(ref pin) = pin {
            let actual = sha256_hex(payload);
            if &actual != pin {
                return Err(anyhow::Error::new(ProvisionError::UploadVerificationFailed {
                    expected: pin.clone(),
                    actual: Some(actual),
                }));
            }
        }

        self.runner.run(&mkdir_command(&self.remote_dir)).await?;
        self.transfer
            .write(&self.binary_path(), payload, 0o755)
            .await?;

        if let Some(ref pin) = pin {
            let out = self.runner.run(&remote_hash_command(&self.remote_dir)).await?;
            let remote = parse_sha256(&out);
            if remote.as_deref() != Some(pin.as_str()) {
                // Remove the bad upload, then fail loudly.
                let _ = self.runner.run(&remove_command(&self.remote_dir)).await;
                return Err(anyhow::Error::new(ProvisionError::UploadVerificationFailed {
                    expected: pin.clone(),
                    actual: remote,
                }));
            }
        }

        let out = self.runner.run(&version_command(&self.remote_dir)).await?;
        if !prints_tmux_version(&out) {
            return Err(anyhow::Error::new(ProvisionError::VerificationFailed {
                detail: out.chars().take(120).collect(),
            }));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---- uname parse: the covered/uncovered table (plan W6 AC1) ----

    #[test]
    fn parse_uname_covered_platforms() {
        assert_eq!(
            parse_uname("Linux x86_64"),
            Some(HostInfo {
                os: Os::Linux,
                arch: Arch::X86_64
            })
        );
        assert_eq!(
            parse_uname("Linux aarch64"),
            Some(HostInfo {
                os: Os::Linux,
                arch: Arch::Arm64
            })
        );
        // amd64 normalizes to x86_64; trailing newline tolerated.
        assert_eq!(
            parse_uname("Linux amd64\n"),
            Some(HostInfo {
                os: Os::Linux,
                arch: Arch::X86_64
            })
        );
    }

    #[test]
    fn parse_uname_darwin_is_parsed_but_uncovered_by_catalog() {
        // Darwin parses (so detection is honest) — the catalog is what declines it.
        assert_eq!(
            parse_uname("Darwin arm64"),
            Some(HostInfo {
                os: Os::Darwin,
                arch: Arch::Arm64
            })
        );
    }

    #[test]
    fn parse_uname_unknown_is_none() {
        assert_eq!(parse_uname("FreeBSD amd64"), None); // unknown OS
        assert_eq!(parse_uname("Linux mips"), None); // unknown arch
        assert_eq!(parse_uname(""), None); // empty
        assert_eq!(parse_uname("Linux"), None); // missing arch
    }

    // ---- sha256 parse: isolate the real hash from PTY noise ----

    #[test]
    fn parse_sha256_finds_hash_among_pty_noise() {
        let hash = "079271c9b210ec023d6549c1186cdbe25b6d802d235b1cf32ccb0e4b9b71cd24";
        // sha256sum output: "<hash>  <path>".
        let out = format!("{hash}  /home/u/.local/terminalapp/bin/tmux\n");
        assert_eq!(parse_sha256(&out).as_deref(), Some(hash));
        // shasum -a 256 has the same shape.
        let shasum = format!("$ shasum -a 256 ...\n{hash}  tmux\n$ ");
        assert_eq!(parse_sha256(&shasum).as_deref(), Some(hash));
        // Uppercase is normalized.
        assert_eq!(parse_sha256(&hash.to_uppercase()).as_deref(), Some(hash));
    }

    #[test]
    fn parse_sha256_none_when_no_hash() {
        assert_eq!(parse_sha256("sha256sum: not found\n"), None);
        // A path that merely contains "tmux" is not 64 hex chars.
        assert_eq!(parse_sha256("/home/u/bin/tmux"), None);
    }

    // ---- tmux -V strict gate ----

    #[test]
    fn prints_tmux_version_strict() {
        assert!(prints_tmux_version("tmux 3.5a\n"));
        assert!(prints_tmux_version("$ tmux -V\ntmux 3.5a\n$ "));
        // A FAILURE diagnostic embeds the path but is NOT a version banner.
        assert!(!prints_tmux_version(
            "/home/u/.local/terminalapp/bin/tmux: cannot execute binary file\n"
        ));
        assert!(!prints_tmux_version("sh: tmux: not found\n"));
        assert!(!prints_tmux_version(""));
    }

    // ---- provisioner remote command strings (plan W6) ----

    #[test]
    fn uname_command_is_exact() {
        assert_eq!(UNAME_COMMAND, "uname -sm");
    }

    #[test]
    fn shell_dir_prefixes_home_relative_only() {
        assert_eq!(
            shell_dir(".local/terminalapp/bin"),
            "$HOME/.local/terminalapp/bin"
        );
        // An absolute (test) dir passes through unchanged.
        assert_eq!(shell_dir("/tmp/ta-test"), "/tmp/ta-test");
    }

    #[test]
    fn command_strings_for_default_dir() {
        let d = DEFAULT_REMOTE_DIR;
        assert_eq!(
            mkdir_command(d),
            "mkdir -p \"$HOME/.local/terminalapp/bin\""
        );
        assert_eq!(
            version_command(d),
            "\"$HOME/.local/terminalapp/bin/tmux\" -V 2>&1"
        );
        assert_eq!(
            remove_command(d),
            "rm -f \"$HOME/.local/terminalapp/bin/tmux\""
        );
        assert_eq!(
            availability_command(d),
            "if command -v tmux >/dev/null 2>&1 || [ -x \"$HOME/.local/terminalapp/bin/tmux\" ]; \
then echo TMUX_PRESENT; else echo TMUX_ABSENT; fi"
        );
    }

    #[test]
    fn remote_hash_command_never_embeds_the_pin() {
        // The dual-hash safety property: the command must NOT contain any
        // candidate hash (PTY echo would let an embedded pin false-match).
        let cmd = remote_hash_command(DEFAULT_REMOTE_DIR);
        assert_eq!(
            cmd,
            "(command -v sha256sum >/dev/null 2>&1 && sha256sum \"$HOME/.local/terminalapp/bin/tmux\") \
|| shasum -a 256 \"$HOME/.local/terminalapp/bin/tmux\""
        );
        assert!(parse_sha256(&cmd).is_none(), "command must carry no hash token");
    }
}
