# TODO — Multi Vibe Pro

> Prioritized backlog. Milestones track [`docs/windows-port-plan.md`](docs/windows-port-plan.md).
> Newest priorities first; check items as they land.

## Done (bootstrap / W0 foundation) — 2026-06-22
- [x] Tauri 2 scaffold (Vanilla-TS + Vite); builds on macOS, targets Windows.
- [x] Rust dependency set resolves + compiles (russh+ring, portable-pty, russh-sftp, tokio, uuid, rand, …).
- [x] Module skeleton + `Session` seam + `AppState` registry.
- [x] Local-shell terminal data path: xterm.js ⇄ Tauri `Channel` ⇄ `portable-pty` (headless PTY echo test passes).
- [x] Ported pure logic with tests: `PaneLayout`, tmux command builders, tmux-id slug, host-key TOFU (37 tests green).
- [x] Living docs + plan; git repo pushed.

## CI / distribution
- [x] **Rolling `latest` release** — `.github/workflows/build-windows.yml` publishes a rolling `latest`
  GitHub pre-release (Windows `.exe`+`.msi`) on every push to main; version auto-synced as
  `<base>-<run_number>` (e.g. `0.1.0-42`), 14-day per-run artifact kept alongside. (2026-07-09)
  - [x] **Verify first live run** — run `29000625210` green; `latest` pre-release published with both
    `Multi.Vibe.Pro_0.1.0-17_x64-setup.exe` + `..._en-US.msi` attached (2026-07-09). MSI built fine with the
    numeric-only prerelease version.
    - [ ] **Windows download-test** (manual gate) — install/run the published `.exe`/`.msi` on a real Windows box.
  - [ ] **New version line** — when cutting `0.2.x`, bump the base version in `tauri.conf.json` +
    `package.json` (the run-number suffix is appended automatically in CI).

## P1 — 2026-12-10 In-app updates (#6 merged, issue #7)

- [x] Signing key pair generated; `TAURI_SIGNING_PRIVATE_KEY` secret set; public key in `tauri.conf.json`.
- [ ] **Owner:** back up `~/.tauri/multi_vibe_pro.key` to a password manager. If it is lost, installed apps can
      never receive another update.
- [x] Build Windows log (run 48509181615): no `TAURI_SIGNING_PRIVATE_KEY is not set` warning; `Finished 2 updater signatures`.
- [x] `latest` release lists `latest.json`, `MultiVibePro_<ver>_x64-setup.exe`, `MultiVibePro_<ver>_x64_en-US.msi`;
      `curl -sL https://github.com/kimysub/Multi_Vibe_Pro/releases/download/latest/latest.json` shows the new
      version and a non-empty signature. (0.1.0-46, signatures present, checked 2026-12-10)
- [ ] End to end on Windows: install one build, push again, More → Check for updates installs and restarts.
- [ ] Local builds now need rustc ≥ 1.92 (Tauri 2.13): use `cargo +1.92.0 …` or update the default toolchain.

## P0 — 2026-12-10 Windows CI: SFTP hostile-name test fails on Windows only

- [x] Cause: the test FIXTURE, not the engine. `FsSftp` stored remote names verbatim on the local disk; on
      Windows `\` is a separator and `:` an NTFS stream marker, so `..\evil.txt` / `C:evil.txt` never existed on
      the fake server and nothing was there to skip. The fixture now escapes `%`, `\`, `:` on disk
      (`sftp_disk_name`), and the test first asserts the server lists both names. (2026-12-10)
- [x] Confirmed green on windows-latest and macos-latest (UI compatibility run 48503238952, 2026-12-10).

## P1 — 2026-12-10 doriterm 채용: agent attention + notifications + find (`.omc/plans/doriterm-adoption.md`)

- [x] A. "needs you" marks from OSC 9/777/99 + BEL, sidebar badge, status bar segment, `Ctrl+Alt+J` jump.
- [x] B. OS notification when the window is not focused (`tauri-plugin-notification`), Notify toggle.
- [x] C. Find in terminal (`Ctrl+Shift+F`, smart case).
- [ ] On-device (Windows): run Claude Code with `claude config set --global preferredNotifChannel iterm2`
      (OSC 9) in a local pane, switch to another pane, confirm the ring/badge/status bar; minimize the
      window and confirm one Windows toast per finished turn.
- [ ] On-device: same inside an SSH pane (tmux). If OSC 9 does not come through, try
      `preferredNotifChannel terminal_bell`, and decide whether `tmux::launcher` should set
      `allow-passthrough on` (changes the byte-exact builders — needs its own review).
- [ ] On-device: Windows toast permission/first-run behaviour of the unsigned build; the toast has no
      click-to-focus yet (plugin limitation on desktop) — decide if that matters.
- [ ] Playwright WebKit run of `tests/ui/attention-find.spec.ts` (WebKit not installed on the dev box).
- [x] D. Clickable file paths in terminal output → Files panel at the printed line (Ctrl/Cmd+click);
      cwd from OSC 7 / OSC 9;9, else the project folder. (2026-12-10)
- [ ] D follow-ups: a path that wraps across rows is not joined; `~/…` is not resolved (remote home
      unknown); SSH panes report no cwd through tmux, so relative paths resolve against the project
      folder — consider tmux `#{pane_current_path}`. On-device: PowerShell/WSL prompts that emit OSC 7/9;9.
- [ ] E. Hold input while a link is down (≤4 KB / 10 s, then drop with an "unsent" notice) — with W4 reconnect.
- [ ] F. Per-frame output cap (16 KB/frame) — only after the P0 IME/blackout gates finish (one variable at a time).
- [ ] G/H. Mobile browse mode + pinch zoom; agent-kind label from the foreground process.

## P0 — 2026-11-24 SSH file transfer popup: on-device gate

- [ ] Windows, real SSH host: upload a folder with nested subfolders and Korean file names, then download it back. Confirm the bytes match (`sha256sum` on the host vs `Get-FileHash` locally).
- [ ] A large file (1 GB+): progress moves smoothly and Cancel stops it within a second. Confirm the partial file is gone on the destination.
- [ ] A project whose working dir is `~/something`: the Remote pane opens there. A project with a missing dir: it opens the home dir.
- [ ] A password-auth project and a key-auth project both list and transfer without asking to log in again.
- [ ] Drag rows between the panes in the real WebView2 / WKWebView (Tauri `dragDropEnabled` is false, so HTML5 drag should work; confirm).
- [ ] The Transfer popup's WebKit Playwright run was not executed on the dev box (WebKit browser not installed). Run `npx playwright test --project=webkit tests/ui/transfer.spec.ts` once it is installed.
- [ ] Follow-ups, not built yet: dropping files from Explorer/Finder into the popup (needs Tauri drag-drop events), keeping file permissions/mtime, and a queue for several transfers at once.
- [ ] Follow-up (reviewer, non-blocking): every listing opens a fresh SFTP channel (about 4 round trips). It counts against OpenSSH `MaxSessions` (default 10), which is shared with the SSH panes on the pooled connection. With many panes open on one host, a listing can fail. Option: one cached `SftpClient` per popup, closed when the popup closes.
- [ ] Follow-up (reviewer, non-blocking): Cancel is checked between chunks. A stalled SFTP read waits for russh-sftp's 10 s request timeout before stopping. Option: `tokio::select!` on a `Notify` paired with the flag.
- [ ] Follow-up: Overwrite + Cancel loses the original destination file (it was truncated). The close dialog says so. Option: write to `.<name>.part` and rename on success; this needs `posix-rename@openssh.com` on the remote.

## P0 — 2026-11-23 Korean IME commit fix: Windows on-device gate

- [ ] Type a long Korean sentence quickly on Windows (MS-IME) without Enter, then press Enter. Confirm every syllable reaches the shell in order.
- [ ] Type Korean while a pane is streaming heavy output (e.g. a CLI agent running). Confirm no syllable drops, duplicates or reorders.
- [ ] macOS (WKWebView): type Korean, then press Enter while the last syllable is composing. Confirm the syllable and Enter both arrive, once. WebKit may route this Enter through the `insertLineBreak` input path.
- [ ] Watch the dev console for "IME commit patch unavailable" after any xterm upgrade. The patch depends on xterm 6.0 private `CompositionHelper` members.

## P0 — 2026-11-23 SSH close/delete fix: on-device gate

- [ ] Close an SSH pane after typing `exit` in it, and confirm it closes on the first try (the reap of a missing tmux session now succeeds).
- [ ] Delete an SSH project with 2+ panes, and confirm it deletes on the first try and `tmux ls` on the host shows no leftover sessions.
- [ ] Drop the network (Wi-Fi off) and close a pane. Confirm "Close anyway" removes it. Confirm "Delete anyway" removes a project whose host is unreachable.

## P0 — 2026-08-15 four-bug fixes: Windows on-device gates (Gate 2)

> Gate 1 (unit tests + build, reachable on the macOS dev box) is MET for everything below:
> `tsc` clean, `test:unit` 160/160, `build` clean, `cargo test` 139, app boots.
> Gate 2 is the Windows WebView2 app. **Nothing here gets `[x]` until a ⇅ dump proves it** —
> the 2026-07-28 and 2026-08-03 fixes both passed review and failed in the field precisely
> because they were verified in Chromium. See `HISTORY.md` 2026-08-15.

- [ ] **A · blackout — test ONE VARIABLE AT A TIME.** Three independent defences shipped
      together (width-0 collapse, global repaint, GPU escalation+toggle). If they land together
      and the symptom vanishes, we still will not know which mattered, and the next regression
      restarts from zero — the exact trap of the last two attempts. Order:
  - [ ] **1. GPU toggle OFF, then collapse the sidebar.** The single cleanest falsifier. If the
        window STILL goes black with WebGL off app-wide, the GPU hypothesis is dead and the
        cause is compositor/layout, not xterm's renderer.
  - [ ] **2. If it does not blank with GPU off:** re-enable GPU, reproduce, hit ⇅, and read
        `gpu.contextLossCount`. Non-zero confirms context loss. **Zero does NOT clear the GPU** —
        a WebView2 GPU-process failure may never dispatch `webglcontextlost` to JS (worker-1's
        open counter-argument, HISTORY 2026-08-15).
  - [ ] **3. Only then** judge the width-0 collapse and the repaint nudge.
  - [ ] Use the `collapse×20` button (enable with `localStorage.setItem("mvp:debug","1")` —
        the Tauri window has no address bar) to make the repro deterministic.
- [ ] **B · right-click paste** — no-selection right-click pastes on the first try, 20/20;
      20 stray clicks with micro-drag leave the clipboard unchanged; 1-character drag still copies.
- [ ] **C · SSH copy/paste** — Shift+drag → `Ctrl+Shift+C` → `Ctrl+Shift+V` round-trips exactly;
      `Ctrl+C` still sends SIGINT inside vim; Windows CRLF does not double-space in a shell.
- [ ] **D · Korean IME** — 50 Hangul lines each ending in Enter, over ssh+tmux: count losses and
      duplicates. **Capture the ⇅ dump either way** — `ime` (emission order) and `resurrections`
      are what decide between the three competing mechanisms below.
  - [ ] **Free falsifier, do this first:** if `resurrections` is `0` in a dump taken right after
        the symptom, the "rebuild destroyed the textarea mid-composition" hypothesis is dead and
        the deferral shipped here is not the fix (it remains correct insurance).
  - [ ] Hangul column alignment at 100% / 125% / 150% Windows display scaling; record `cell`
        from the dump. A NON-INTEGER cell width is the leading hypothesis for the drift.

## P0 — follow-ups opened by the 2026-08-15 work

- [ ] **Write-ordering race on the input path (NEW, not in the plan — verified by inspection).**
      `Pane.writeBytes` fires `invoke("write", …)` with no await and no queue; `write` is
      `#[tauri::command] pub async fn` (`commands.rs:143`), so each call is an independently
      spawned task racing to `tx.send(Cmd::Write(..))` (`ssh_session.rs:262`). The mpsc is FIFO
      but the tasks are not ordered. A committed Hangul syllable + an immediate Enter is exactly
      two writes from one JS turn — which explains "last character lost or duplicated" with no
      IME internals involved, and explains why it is worse over SSH. **Decide it with the new
      IME trace before fixing anything else in Phase 4:** if `data` entries are correctly
      ordered and the remote still shows a swap, the fault is transport-level. Likely fix is a
      per-pane write chain or a microtask coalescing buffer; both touch the hottest path in the
      app, so this needs its own change and its own on-device gate.
- [ ] **D1 keydown queue — declared deferral, not an oversight.** The plan's leading D1 fix (queue
      `isComposing`/keyCode-229 keydowns, flush in order after `compositionend`) was NOT
      implemented. Gated on the first Windows trace dump: implement only if the trace shows
      xterm emitting out of order. If the trace is ordered, the bug is the write race above and
      this queue would be a third speculative change to the keystroke hot path.
- [ ] **`@xterm/addon-unicode11`** — deferred from the plan. Hangul U+AC00–D7A3 is width 2 in
      both Unicode v6 and v11, so it cannot explain the reported Hangul misalignment. Revisit
      only if mixed CJK/emoji misalignment is reported. (Adding an xterm addon is not free here:
      `src/term/decrqm.ts` documents a production-only minify bug in an xterm code path.)
- [ ] **Multi-line paste indicator** — deferred from the plan (needs `statusBar` + `main.ts` +
      `workstation` co-edited). `pasteFromClipboard()` already returns the line count.
- [ ] **`catalogStore.ts` is untestable under `node --test`** — it value-imports `saveCatalog`
      from `ipc.ts`, whose extensionless `@tauri-apps` imports do not resolve under node ESM.
      That is why `terminalFont`, `sidebarCollapsed` and the new `gpuRendering` accessors have no
      JS tests (the Rust round-trip test covers the persistence side). Fixing the import chain is
      real work and deserves its own change.
- [ ] **Lifecycle code has no test harness** — `Pane.copySelection`/`pasteFromClipboard`/
      `setWebglEnabled`, `Workstation.copyFocusedSelection`/`pasteIntoFocused`/`setWebglEnabled`,
      `escalateWebglLoss` + the latch, and `flushDeferredResurrect` are executed by no test. The
      pure-module discipline is good but drew the line so that all lifecycle logic fell outside
      it — which is why a 154/154 green suite once coexisted with a `pane.ts` that did not
      typecheck. Consider a jsdom or Playwright-driven harness for this layer.
- [ ] **`collapse×20` writes the catalog 20 times** (each toggle persists), where the real
      gesture writes once. Harmless, but the stress path is not quite the user path.

## P0 — make it a real SSH terminal
- [x] **W1** — russh connect → `check_server_key` TOFU (ported `hostkey` verifier wired) → publickey + password + multi-round keyboard-interactive auth. OpenSSH key import (ed25519, incl. passphrase). `Config.keepalive_interval` (15s). `SshSession` behind the unified async `Session` trait; one owning task per connection (bounded mpsc). In-process russh fixture + 13 tests (50 total green). No C toolchain (`cargo tree` clean).
  - [ ] **W1 follow-up** — exercise MFA against a real keyboard-interactive server (manual gate); rsa/passphrase import paths beyond ed25519.
- [ ] **W1** — wire `secrets` OS-vault persistence (keyring → Credential Manager; DPAPI file for large keys, the ~2.5 KB CredMan limit). *Key parsing/import is done (`secrets/key_store.rs`); persistence still deferred (keyring v4 per-target feature flags).*
- [x] **W2 (pure-logic slice)** — `session/shell.rs`: shell resolver (pwsh→powershell→cmd, WSL opt-in), `conpty_available` (Win10 1809 / build ≥17763) gate, `essential_windows_env_keys` policy, `exe_on_path`; `default_shell()` wired via runtime `cfg!(windows)` so it type-checks on macOS. 9 tests (59 total green). Env passthrough already preserves the full parent env (W0).
  - [ ] **W2 on-device (Windows/CI)** — wire the OS-build-number retrieval (RtlGetVersion) into a spawn preflight calling `conpty_available`; verify the LIVE ConPTY runtime (real pwsh/cmd spawn, `ResizePseudoConsole` repaint quirk, slave-then-master teardown). Blocked from macOS cross-check by `ring`'s C build needing MSVC headers.

## P1 — persistence + multi-session
- [x] **W3** — `ConnectionPool` (`ssh/pool.rs`): one russh handle per host:port:user, N channels via mpsc+oneshot; one owning task per handle; idle 2s-poll dead-transport eviction. Fixture-tested (1 connection for 2 panes, sibling survives close, eviction reconnects).
- [x] **W4** — reconnect: pure `classify_disconnect` (`ssh/reconnect.rs`: AuthRejected/HostKeyMismatch→Permanent, drop/clean→Retryable) + typed `ConnectError` cause; frontend shows a reconnect banner on `Closed` and re-spawns the same `tmux_id` (tmux `-A` re-attaches).
- [x] **W5** — tmux wire-in: `SshSession::open_shell` uses `launcher::persistent_command(tmux_id)` when persistent; plain shell otherwise (honest `persistence_available`). Fixture-tested.
  - [x] **W5 frontend ACTIVATION** (2026-07-14) — the engine was built but the UI never turned it on. `src/term/persistence.ts` (`withSshPersistence`/`reapParamsFor`, pure + tested); `workstation.ts adoptPane` enriches every SSH spawn with `persistent:true` + `tmux_id = sessionId` (stable across restart via `pane_layout`) at the single choke point (covers restore/split/switch/reconnect); `Pane.dispose({reap})` + `removePane`/`deleteProject` wire kill-on-explicit-close, quit/switch/disconnect detach. 99/99 unit green.
    - [ ] **W5 on-device (manual gate)** — real SSH remote: session survives an app restart & re-attaches; explicit close kills the remote tmux session; reconnect banner re-attaches mid-run.
- [x] **W6** — SFTP provisioner (Mac parity): ported `remote/command_runner.rs` (exec→EOF), `remote/file_transfer.rs` (SFTP write via `russh-sftp`: `request_subsystem("sftp")` → `SftpSession::new(channel.into_stream())` → CREATE|TRUNCATE|WRITE + 0755 + chmod), `remote/reaper.rs` + `reap_session` command (`tmux kill-session` on explicit close, best-effort), `tmux/binary_catalog.rs` (manifest + local SHA-256 verify), `tmux/provisioner.rs` (`uname -sm` covered/uncovered table + dual-hash gate: pin NEVER in the remote-hash command + strict `tmux -V`). Bundled binaries shipped via `tauri.conf.json` `bundle.resources`. 18 hermetic tests incl. the bundled-asset-integrity check (real `resources/tmux/` bytes == manifest pins); **93 cargo tests total, 0 warnings, `cargo tree` clean**.
  - [ ] **W6 on-device (Windows, manual gate)** — LIVE SFTP upload to a real tmux-less Linux remote: verify the upload + remote re-hash + `tmux -V`. (An in-process `russh-sftp` round-trip in the fixture was deferred — server-side SFTP handler balloons test-only machinery; pure tests + this gate cover it.)
  - [ ] **W6 provisioner-on-connect wiring (P1)** — `TmuxProvisioner` is built + tested and the bundled static binaries ship (`tauri.conf.json` `bundle.resources`), but NOTHING calls it in the live path (`commands.rs`/`lib.rs`). Without it a tmux-less remote silently falls back to a plain shell (no breakage, no persistence). To wire: in `commands::spawn` SSH branch when `persistent`, add an `AppHandle` param → resolve `resources/tmux` via `app.path().resolve(.., BaseDirectory::Resource)` → `TmuxBinaryCatalog::new(dir)` → `TmuxProvisioner::new(runner, transfer)`; probe `is_tmux_available()`, and if absent + `detect_host()` covered, `provision(payload, Some(pin))` BEFORE `SshSession::spawn`. Must be strictly best-effort/failure-isolated (never break connect) and is a latency add on the hot path, so it deserves its own change + on-device test.

## P2 — the workstation
- [x] **W7** — multi-pane tiling (`layout/paneLayout.ts` mirror of the Rust algebra; one stable div per leaf), focus/zoom/close, Windows-safe chords (`Ctrl+Alt+arrows` focus, `Ctrl+Tab` cycle; reserved-collision guard for `Ctrl+[`/`]`/`\`), persisted catalog (`load/save_catalog`), reconnect banner. 20 TS tests + npm build green.
- [ ] **W0 (revisit under real load)** — IPC flow control: drain-ack credit window + a 60-second sustained-flood test on WebView2; tune the batch cap.
- [x] **W9 — Files & Git panel (cross-platform)** — generalized the (originally SSH-only) right panel to **PowerShell/pwsh/cmd, WSL, and SSH** via a `FileTarget` union + 4 unified commands (`fs_list_dir` / `fs_read_file` / `vcs_git_status` / `vcs_git_diff`). New `src-tauri/src/fsops/` (pure argv/`ls -Ap1` parser/entry-sort + `local` std::fs/`Command` + `wsl` `wsl.exe --` adapters); SSH arm reuses `remote/{git,command_runner,file_transfer}` unchanged. Added an in-panel **Files browser** (seeded at the pane launch dir, no shell injection) as the first tab. `git -C <cwd>` everywhere (no `cd &&`). 14 new Rust fsops tests + 8 TS `target.ts` path-helper tests (cargo 121 / npm 63 green; tsc + vite build clean).
  - [ ] **W9 on-device (Windows, manual gate)** — verify LIVE pwsh/wsl/ssh runtime: per-transport pane shows Files list, Status, per-file Diff, and file content; navigation + Up; non-git dir message; browser graceful-degradation. (Runtime = on-device only, Architecture §4.12.)

- [x] **Files & Git panel → lazygit redesign (full)** — replaced the four-tab one-view-at-a-time panel with a
  single keyboard-driven screen: a navigable LIST + a LIVE main view (diff/content/commit) that updates as the
  selection moves, across five sections (Status / Files / Branches / Commits / Stash; Tab or 1–5). Added the
  full write surface: stage/unstage (space) + stage-all (a), commit (c), discard (d), branches (⏎ checkout / b
  create), stash (s push / ⏎ apply / o pop / d drop), commit log + `git show`, push (P) / pull (p). Backend:
  14 new cross-transport commands (`vcs_git_*`) on the same `FileTarget` dispatch (native argv / `wsl.exe --` /
  re-quoted SSH string), staged-diff flag on `vcs_git_diff`; pure argv builders (`fsops`) + SSH shell-strings
  (`remote::git`) with single-quote injection safety; new Rust + TS (`gitRefs`, extended `gitStatus`) unit
  tests. Keydown bound to the panel root (terminal keeps its keys); panel widened + drag-resizable.
  - [ ] **on-device gate (Windows app)** — verify the LIVE git write path per transport (pwsh / WSL / SSH):
    stage→commit→push round-trip, branch checkout/create, stash push/apply/pop/drop, discard. The list/diff
    navigation, keybindings, and graceful no-backend degradation are browser-verifiable (`npm run dev`).

- [x] **Collapsible left sidebar** (2026-07-28) — chevron toggle on the sidebar's edge
  collapses/expands `#sidebar`, reclaiming space for the terminal; state persists via
  `Catalog.sidebar_collapsed` (Rust + TS, mirrors `terminal_font`). No keyboard shortcut,
  no resizing — click-only for this iteration. `cargo test` 138/138, `npm run build` clean.
  - [ ] **on-device gate (manual)** — the Rust/TS round-trip is covered by an automated
    test, but confirm collapsed/expanded state actually survives a real Tauri app quit +
    relaunch (not just a `npm run dev` reload, which has no backend to persist through).
  - [x] **Fix black-screen-on-collapse + add drag-resize** (2026-07-28) — root cause: pane
    tiling (`Workstation.relayout()`) only re-ran on explicit pane actions or a real
    `window resize`, never on the CSS-variable-driven grid change the sidebar (or the
    pre-existing file-panel toggle) triggers, so panes kept stale geometry and exposed
    `#shell`'s background. Fixed generally with a `ResizeObserver` on `Workstation`'s root.
    Added `#sidebar-resizer` drag-to-resize (200–560px, session-only width, mirrors the file
    panel's resizer but for the left column), with `pointercancel` handling. `cargo test`
    138/138, `npm run build` clean, `npm run test:unit` 105/105. Architect-approved.
    - [ ] **follow-up (non-blocking, architect-flagged)** — `FilePanel.installResizer`
      (`src/filepanel/filePanel.ts:1175-1192`) has the identical missing-`pointercancel` gap
      the sidebar resizer just fixed; worth closing there too in a future pass.
    - [ ] **follow-up (non-blocking, architect-flagged)** — no unit test covers the sidebar
      resizer's clamp/direction math (currently inlined in the `pointerdown` closure in
      `main.ts`); low priority since the arithmetic is trivial, but would match this
      codebase's usual pure-logic-gets-a-test-file convention if extracted.
    - [x] **Fix the ACTUAL cause — CSS grid auto-placement** (2026-08-03) — the ResizeObserver
      fix above was necessary but NOT sufficient: user reported it still wasn't resolved.
      Actually launching the app (`npm run dev` + Playwright) and measuring showed `#center`
      landed in the wrong grid column (the collapsed sidebar's own 0px track) once `#sidebar`
      went `display:none`, because none of `#sidebar`/`#center`/`#file-panel` had an explicit
      `grid-column` — pure auto-placement, which counts only non-`display:none` participants
      and re-numbers everyone after a hidden sibling. Fixed with explicit `grid-column: 1/2/3`
      on all three (`src/styles.css`), matching `#status-bar`'s existing `grid-column: 1 / -1`
      pattern. Playwright-verified numerically (collapsed width now the full viewport, not
      ~512px); `cargo test` 138/138, `npm run test:unit` 105/105, `npm run build` clean.
      Architect re-verified with its own independent Playwright measurements.

- [x] **ToDo → pane drag & drop** — sidebar ToDo rows are `draggable`; dropping one on a pane TYPES its text at that pane's prompt (no Enter — type-only, never auto-runs) and PINS it at the pane top (`.pane-pins`, persistent — cleared when the ToDo is marked done/deleted in the sidebar via `workstation.unpinTodoEverywhere`). Requires `dragDropEnabled:false` in tauri.conf.json (Tauri swallows HTML5 DnD otherwise). Drop targets the pane under the cursor (bound in `adoptPane`, not the focused pane); capture-phase `drop`/`dragover` + `preventDefault` so xterm's hidden textarea can't swallow it. Pure payload/normalize in `src/ui/todoDrag.ts` (7 TS tests; npm 70 green, tsc+vite clean).
  - [ ] **on-device gate (Windows app)** — confirm a live session receives the typed text with the cursor left at end-of-line (no Enter). DnD/badge/highlight themselves are browser-verifiable.

- [x] **Four UX fixes (2026-07-10)** — ① pane divider drag FIXED (listeners moved to `window` — relayout
  recreates dividers mid-drag and killed element-bound listeners after one tick; + drag cursor/user-select
  pinning, ±2px grab area); ② font smudging: bundled D2Coding (OFL) + `@font-face` + boot-time
  `fontsReadyGate` + per-pane `watchDpr` → atlas rebuild on display/zoom change; ③ project list
  drag-to-reorder (pure `moveProject` + HTML5 DnD, order = persisted array order) — **rolled back
  2026-07-13**, see the feedback round below; ④ project "Edit…" (pre-filled create forms,
  workspace-preserving `editProject`, blank SSH creds = keep). Evidence: build clean, 88/88 unit
  tests, Playwright browser run 9/9 (continuous divider resize proven).
  - [ ] **on-device gate (Windows app)** — real-monitor DPR-change smudge check (browser zoom ≠ true
    display switch); D2Coding render vs the old OS-installed path.

- [x] **SSH vim-freeze fix (2026-07-13)** — the SSH output path emitted one IPC event PER russh Data
  packet (the local PTY coalesces 32KB reads; the ssh header comment even claimed "coalesced" — the
  code didn't). vim/tmux redraw floods (hundreds of tiny packets) drowned the webview bridge →
  pane looked frozen ("keys do nothing": raw-mode vim's visible reaction is all remote-rendered
  output). Fixed with micro-batching in `drive()` (32KB cap / 1ms quiet flush, deferred non-data
  messages, order preserved). New fixture flood test (200 packets: complete + ordered + < N/2
  events; pre-fix = exactly N). cargo 137/137. Flow-control/write-path/key-handler/pty hypotheses
  cleared with evidence (russh auto window-adjust confirmed in crate source).
  - [ ] **on-device gate (갱신 2026-07-13)** — -22에서도 재현됨 (`:q⏎` 무반응 — 단, 출력사(死)면
    vim 종료도 안 보이므로 이 관찰만으로 입력/출력 판별 불가). Rust 계층은 real-sshd 루프백으로 무죄
    입증(`real_sshd_vim_input_round_trips`). **다음 빌드부터 상태바 `⇅ in/out` 카운터로 판별**:
    먹통 vim에서 키 몇 개 입력 → 왼쪽(in)이 오르면 입력 생존=출력/렌더 문제, 안 오르면 입력이 앱에서
    죽는 것. `⚠N`은 write invoke 실패 횟수. 이 한 가지 관찰이 남은 계층을 확정함.

- [x] **vim freeze 진짜 근본 수정: xterm DECRQM 미니피케이션 크래시 (2026-07-14)** — 필드 덤프
  `recentErrors`가 지목: `ReferenceError: t is not defined at om.requestMode`. 원인 = xterm 소스가
  아니라 **프로덕션 미니피케이션 버그**: `requestMode`의 `const enum` 자가초기화 `V||(V={})`가
  `void 0||(t={})`로 컴파일되며 `var t` 선언이 누락 → strict ESM에서 첫 DECRQM(`CSI ? Ps $ p`,
  nvim 시작 시 전송)마다 throw → WriteBuffer 웨지. 미니파이 안 된 UMD lib은 정상, dist 전체에서 이
  깨진 패턴은 정확히 1곳(이 함수)뿐. 수정: DECRQM 전용 핸들러 등록(true 반환)으로 깨진 기본 핸들러
  우회 + `;0$y`(not recognized) 응답. 웨지 자체 소멸 → 딜레이·번쩍임 소멸. 부활/즉시복구/진단은
  안전망으로 유지. 증거: `tests/manual/xterm-decrqm-minify` (built-in `;1$y` vs bypass `;0$y`,
  BYPASS WORKS: True). build clean, 유닛 91/91, Playwright 14/14.
  - [ ] **on-device gate** — 새 빌드에서 ssh+vim이 딜레이·번쩍임 없이 즉시 정상 동작하는지 최종 확인.
  - [ ] **(선택) 빌드-레벨 후속** — 미니파이어의 enum 자가초기화 오컴파일은 이 1곳뿐이라 우회로 충분하나,
    향후 유사 재발 대비로 vite minify(esbuild) enum 처리 옵션 점검 여지.

- [x] **vim 복구 지연 단축: error-driven 즉시 복구 (2026-07-13)** — 사용자 관찰("딜레이 후 번쩍")은
  부활 안전망이 2~4초 늦게 발동하던 것. uncaught error(파서 throw)마다 80ms 뒤 wedge 재확인 → 즉시
  복구로 ~4s→~80ms. 건강한 flood엔 오탐 없음(onWriteParsed ~12ms < 50ms 임계), 2s 폴링은 백스톱 유지.
  build/88 tests/Playwright 14 green.
  - [ ] **[근본수정 대기] 무-번쩍임** — 파서가 애초에 throw 안 하게. 현재 빌드 ⇅ 덤프의 `recentErrors`
    (정확한 throw 시퀀스+스택)를 사용자가 제공하면, 그 시퀀스 전용 핸들러/무력화로 웨지 자체 제거 →
    딜레이·번쩍임 완전 소멸. 부활은 안전망으로 유지.

- [x] **ssh+tmux 드래그-복사 수정 (2026-07-22)** — tmux가 마우스 트래킹을 켜면 xterm이 bare drag를 앱으로
  리포트해 로컬 선택이 즉시 해제되던 버그. xterm v6 규칙 `isMac ? (altKey && macOptionClickForcesSelection)
  : shiftKey` 에서 옵션 기본값이 false라 macOS에선 어떤 modifier로도 선택 강제가 불가했음. `src/term/
  terminalOptions.ts`(순수 옵션 빌더, `macOptionClickForcesSelection:true`) + `src/term/selectionCopy.ts`
  (copy-on-select, 선택 유지) 신설; `pane.ts buildTerminal()`가 빌더 사용(부활마다 재적용), 생성자가
  container `mouseup`(좌클릭)에 copy-on-select 배선. 사용법: **macOS ⌥+drag, Win/Linux Shift+drag**.
  build clean, 유닛 105/105(+6).
  - [ ] **on-device gate** — 실제 ssh+tmux 원격에서 ⌥/Shift+drag 선택·복사 확인 및 bare drag가 여전히
    tmux 마우스 모드(pane 선택/스크롤/리사이즈)를 구동하는지 확인.

- [x] **세션 우클릭 copy/paste (PuTTY식, 2026-07-13)** — 터미널 pane 우클릭 시 선택 영역 있으면 즉시
  복사+선택 해제, 없으면 커서에 붙여넣기(`term.paste`, bracketed-paste 자동). 순수 결정 로직
  `src/term/contextMenu.ts`(주입식 TerminalSurface+ClipboardIO, 유닛 5건) + `ipc.clipboardReadText`
  + capability `clipboard-manager:allow-read-text`. contextmenu는 컨테이너에 1회 바인딩(부활 후에도 유효),
  브라우저 메뉴 억제. build clean, 유닛 88/88, Playwright 14/14, cargo check 0.
  - [ ] **on-device gate** — 실제 앱에서 우클릭 복사/붙여넣기 동작 확인 (헤드리스는 클립보드 권한 제약).

- [x] **vim freeze ROOT-CAUSED + 수정 (2026-07-13)** — 포렌식 덤프 판독으로 확정: 바이트는 전부
  정상 도착(vim 종료·프롬프트까지)인데 xterm이 alt 버퍼에 정지 → **xterm 6.0 WriteBuffer 파서 웨지**.
  파서 핸들러의 동기 예외가 `setTimeout` 콜백 밖으로 throw되어 `_innerWrite` 재스케줄이 끊기고,
  이후 write는 큐에만 쌓임(영구 웨지; `reset()`도 WriteBuffer 미재생성). `tests/manual/xterm-wedge-repro`로
  실 xterm 6.0.0에서 CSI/OSC/DCS 전부 `wedged=True recovered=True` 증명. 수정: 파서 워치독
  (`onWriteParsed` 정체 감지) → **터미널 재생성**(새 WriteBuffer, 포이즌 미재생, SIGWINCH로 재그리기,
  루프 방지 캡) + 전역 예외 캡처(다음 발생 시 정확한 throw 시퀀스 확보). 유닛 83/83, Playwright 13/13.
  - [ ] **on-device gate** — 다음 빌드에서 ssh+vim이 몇 초 내 자동 복구되는지 확인. 여전히 캡처가
    필요하면 ⇅ 덤프의 `recentErrors`(정확한 throw 시퀀스)를 붙여주면 xterm 업스트림 타깃 수정.

- [x] **vim freeze 포위망(계기판): 렌더 워치독 + ⌖ 커서 + 원클릭 포렌식 (2026-07-13)** — 현장 관찰(카운터
  양쪽 다 증가 + 화면 정지)로 결함이 **xterm.js 내부**(파서 웨지 or 무이벤트 WebGL 사망)로 확정.
  ① 렌더 워치독: isContextLost 폴링 + "쓰기가 렌더보다 3s+ 앞서면" 기존 DOM 폴백으로 자동 강등
  (가시성 가드로 오탐 방지); ② 상태바 `⌖ r:c` = 버퍼 생존 신호 (움직이면 렌더러 문제 확정);
  ③ ⇅ 클릭 = 강제 리페인트(웨지 해제 프로브 겸 워크어라운드) + 최근 수신 16KB 원시 바이트 포함
  진단 JSON 클립보드 복사. Playwright 13/13.
  - [ ] **on-device gate** — 다음 빌드에서: (a) 먹통 재현 시 워치독이 수 초 내에 자동 해제하는지,
    (b) 안 되면 ⇅ 클릭 → 리페인트로 풀리는지 + "diag copied ✓" 후 붙여넣기 제공 (바이트 포렌식),
    (c) `⌖`가 먹통 중 움직이는지 여부 보고.

- [x] **ToDo 드래그 포인터 전환 + I/O 계기판 (2026-07-13)** — 앱(WebView2)에서 HTML5 DnD 드롭이
  끝내 발화하지 않아(브라우저는 2회 검증 통과, `dragDropEnabled:false` 배치도 v2 스키마상 정상)
  **웹뷰 네이티브 DnD 의존을 완전 제거**: todo 행 pointerdown→임계값→고스트 칩+pane 하이라이트→
  release 히트테스트(`dropTodoAt`)로 타이핑+핀. MIME/encode/parse 및 pane HTML5 핸들러 삭제.
  상태바에 포커스 pane `⇅ in/out ⚠err` 카운터 추가(입력사/출력사 현장 판별용). Playwright 11/11,
  유닛 83/83.
  - [ ] **on-device gate** — 다음 빌드에서 ToDo 드래그 동작 확인 (더 이상 웹뷰 DnD를 안 탐).

- [x] **Feedback round (2026-07-13)** — ① **reorder DnD → ⋯ menu Move up/down buttons** (draggable
  project rows regressed in-app dragging: the ToDo→pane drag died in the Tauri webview; rows are now
  inert — the ToDo drag is deliberately the app's ONE drag source, recorded in `renderProjectRow`);
  ② **ToDo→pane drag restored** (Playwright-locked: drop pins a chip); ③ **terminal font picker** —
  toolbar select (installed-font filtered via `document.fonts.check` + Custom… prompt), live apply to
  all panes (prepended stack + atlas rebuild + `data-terminal-font` mirror), persisted app-wide as
  `catalog.terminal_font` (Rust serde default, legacy catalogs load); fixed catalog transforms
  dropping catalog-level fields (`...catalog` spread + regression test). 89/89 TS unit tests,
  Playwright 9/9.
  - [ ] **on-device gate** — confirm ToDo→pane drag works again in the packaged app (the original
    complaint was app-only; browser DnD passed both before and after).

- [x] **Files panel → copy absolute path (`y`)** — `y` copies the selected item's absolute path to the OS
  clipboard: `joinPath(cwd,name)` for Files rows (file/dir), `resolveAgainstCwd(entry.path)` for Status rows;
  a graceful no-op on `..`/branch/commit/stash. Uses the new `clipboard-manager` Tauri plugin
  (`clipboardWriteText` in `ipc.ts`, `isTauriAvailable()`-guarded with a `navigator.clipboard` browser
  fallback; capability `clipboard-manager:allow-write-text`); footer command-log feedback, HELP + hint
  updated. `npm run build` + 78 TS tests green; `cargo check` exit 0. (2026-07-10)

## P3 — ship it
- [ ] **W8** — packaging: NSIS installer, code-signing decision (Azure Trusted Signing vs SmartScreen warning), updater minisign keys; CSP; ~~bundle D2Coding~~ (done 2026-07-10, font-smudge fix); **validate Hangul/CJK on a physical Windows machine** (on-device only).

## Later / out of v1
- [ ] Cross-device sync (non-CloudKit). TPM-backed non-exportable keys (CNG/NCrypt via `auth::Signer`). Linux/macOS release builds.
- [ ] **Files & Git follow-ups** (out of the W9 cross-platform pass): per-pane WSL distro selection (currently the default distro, matching how panes spawn); file size/mtime in WSL/SSH listings (the `ls -Ap1` lister is names-only; native fills size); optional OSC 7 live-follow so the panel tracks `cd` typed in the terminal (deferred in favor of the in-panel browser); writable/editing (panel is read-only by design).
