# Windows Rust verification environment

Date: 2026-09-19 (Asia/Seoul)  
Scope: isolated verification sidecar only; no product edits, commits, profile/PATH changes, admin operations, registry edits, or user data/session access.

## Baseline and journal

- Workspace: `C:\Users\magne\.codex\worktrees\9bfa\Multi_Vibe_Pro`
- HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`
- Plan baseline `362f2e2406619973e7b153cad297d22dd5d57a1d` is an ancestor (`git merge-base --is-ancestor ...` exit `0`).
- The worktree was already dirty with product changes owned by other workers. This sidecar does not modify or revert them.
- Required plans read completely: `.omo/plans/windows-ui-usability.md` (301 lines) and `.omo/handoffs/windows-macos-ui-implementation.md`.
- Relevant skill references read: programming Rust README; debugging setup, investigation, partial-runtime-evidence, and cleanup references.

### Failing-first baseline

Scenario: invoke the expected verification binaries from the inherited process environment before creating an isolated toolchain.

Invocation:

```powershell
cargo --version
rustc --version
rustup --version
```

Binary observable: PowerShell reported each command was not recognized. This confirms the reported verification blocker in the current process without repeating a broad machine search.

### Hypotheses and decisive probes

1. **MSVC linker prerequisites absent.** Probe only `vswhere` at its standard installer location, installed Visual Studio roots, current PATH, and the expected VC tool files. If absent, native `x86_64-pc-windows-msvc` compilation is blocked.
2. **Windows SDK prerequisites absent.** Probe the standard Windows Kits root for `rc.exe`, `kernel32.lib`, and `ucrt.lib`. If absent, Tauri native compilation is blocked even if Rust installs.
3. **Official Rust distribution unreachable.** Probe the official `static.rust-lang.org` rustup executable and published SHA-256 URL. If denied, isolated installation is blocked.

### Owned artifacts

- [ ] `.omo/tooling/rust/cargo-home/` — retain through coordinated verification; remove only when root confirms verification is finished.
- [ ] `.omo/tooling/rust/rustup-home/` — retain through coordinated verification; remove only when root confirms verification is finished.
- [ ] Process-temp rustup installer/hash files — delete after installation or blocker determination, after resolving and checking their absolute parent path.

## Discovery results

- Standard `vswhere` path: `C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe`
- `vswhere` present: **no**

Further standard-location and official-network results follow below.

### MSVC and Windows SDK prerequisite probe

Scenario: determine whether an isolated `x86_64-pc-windows-msvc` toolchain could compile and link this Tauri backend without installing system components.

Invocations and binary observables:

```powershell
where.exe cl.exe      # exit 1
where.exe link.exe    # exit 1
where.exe rc.exe      # exit 1
Test-Path 'C:\Program Files\Microsoft Visual Studio'              # False
Test-Path 'C:\Program Files (x86)\Microsoft Visual Studio'        # False
Test-Path 'C:\Program Files (x86)\Windows Kits\10'               # False
```

The standard Visual Studio Installer `vswhere.exe` path is also absent. Because both standard Visual Studio roots are absent, there is no installed VC tool tree to inspect for `VC\Tools\MSVC\...\bin\Hostx64\x64\link.exe`. Because the standard Windows Kits root is absent, there is no installed x64 `rc.exe`, `kernel32.lib`, or `ucrt.lib` to use.

Result: **blocked before Rust installation**. A task-owned Rust compiler by itself cannot produce a native Windows MSVC/Tauri binary on this host without the MSVC linker/tool libraries and Windows SDK. Per task instructions, discovery stopped after these standard-location checks rather than trying unrelated directories or installers.

### Official Rust distribution network probe

Scenario: distinguish a missing native build environment from denied access to the official Rust distribution.

Invocation (read-only HTTPS HEAD, 20-second timeout):

```powershell
Invoke-WebRequest -Method Head -TimeoutSec 20 `
  https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe
Invoke-WebRequest -Method Head -TimeoutSec 20 `
  https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe.sha256
```

Binary observables after the sandbox-denied socket attempt was retried with approved network access:

- Installer: HTTP `200`, `Content-Length: 12721664`
- Published SHA-256 file: HTTP `200`, `Content-Length: 65`
- Command exit: `0`

Network access is ready. No installer bytes were downloaded because native prerequisites already failed. Therefore there was no executable artifact whose Authenticode signature or SHA-256 could be verified; the published hash endpoint was only availability-checked.

## Readiness decision

**NOT READY for native Rust verification on this host.** Concrete blockers:

1. MSVC x64 compiler/linker tools are absent from PATH and the standard Visual Studio installation roots are absent.
2. Windows SDK 10/11 tools and x64 libraries are absent because the standard Windows Kits root is absent.

Official Rust distribution access is not a blocker. No isolated Rust toolchain was installed because doing so would consume cache/disk while native compilation remained impossible.

After a compatible Visual Studio Build Tools installation supplies the C++ x64 tools and Windows 10/11 SDK, root can re-run this sidecar and use a task-owned process-temp root such as:

```powershell
$rustTaskRoot = Join-Path ([IO.Path]::GetTempPath()) 'multi-vibe-pro-rust-73d357f7'
$env:CARGO_HOME = Join-Path $rustTaskRoot 'cargo-home'
$env:RUSTUP_HOME = Join-Path $rustTaskRoot 'rustup-home'
$env:PATH = "$env:CARGO_HOME\bin;$env:PATH"
```

Those assignments affect only the current process. They do not write a profile, registry key, global PATH, or default user Rust directory. The exact rustup download, SHA-256 verification, Authenticode verification, and install command must be captured when the prerequisites exist; they were intentionally not executed here.

## Adversarial assessment

| Class | Actual probe and observable | Assessment |
| --- | --- | --- |
| Malformed input | Every path probe used an absolute literal path and `Test-Path`; all missing roots returned `False`, while six PATH lookups returned exit `1`. | Missing values were treated as blockers, never converted into a success/default path. |
| Prompt injection | Network requests were restricted to two literal HTTPS URLs whose parsed authority is the official `static.rust-lang.org`; only status/length headers were consumed. | No downloaded text or external instructions were executed or incorporated. |
| Cancel/resume | After the blocker, `Get-Process` found `0` processes named `rustup-init`, `rustup`, `cargo`, or `rustc`. | No interrupted install or resumable partial process exists. |
| Stale state | The failing-first PATH probes and standard-location probes were captured in this turn at HEAD `73d357f...`; the decision does not reuse the backend owner's earlier report. | Current observed state is the basis of the blocker. |
| Dirty worktree | `git status --short` was captured before changes and showed extensive product edits owned by other workers; a path-scoped status afterward shows only this new evidence file for this lane. | No product or unrelated worker file was touched or reverted. |
| Hung commands | Official network probes used `-TimeoutSec 20`; standard filesystem recursion was limited to known roots/depth and returned promptly. | No command or child process remains running. |
| Flaky tests | The decisive prerequisites are binary file/root existence and PATH exit codes, not timing-sensitive tests; all six `where.exe` probes returned exit `1` in one bounded batch. | No test result was promoted to native-build success. |
| Misleading success | The official endpoints returned HTTP `200`, but the readiness result remains blocked because `link.exe`, `rc.exe`, Visual Studio, and Windows Kits are absent. | Network success is reported separately from compile readiness. |
| Repeated interruptions | The user's preference for process-temp cache was applied before any installer/cache creation; the final ownership probe reports `workspace_tooling_exists=False`, process count `0`, toolchain bytes `0`, installer temp files `0`. | No partial mutation accumulated across steering messages. |

## Cleanup and cost

- Workspace `.omo/tooling/rust`: absent.
- Task-owned rust/rustup processes: `0`.
- Toolchain/cache bytes created: `0`.
- Temporary installer/hash files created: `0`.
- `.git/info/exclude`: unchanged.
- Product files: unchanged by this sidecar.

The only owned artifact retained is this evidence file.
