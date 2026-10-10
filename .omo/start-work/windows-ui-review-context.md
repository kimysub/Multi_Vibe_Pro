# Review contract for the approved UI implementation

This is review preparation, not a result. Read the live files and evidence before assigning a verdict.

- Approved plan: `.omo/plans/windows-ui-usability.md`, all tasks 1–7 and F1–F3.
- Handoff: `.omo/handoffs/windows-macos-ui-implementation.md`.
- Base HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`.
- Implementation delivery: uncommitted local changes. A review must identify both full base SHA and final worktree content; base SHA alone does not identify the implementation.
- Worktree: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`, assigned detached HEAD. Original checkout is outside the write scope.
- Do not commit, push, create PRs, merge or deploy.
- Do not test against real user catalogs, project working copies, sessions or SSH hosts. Only isolated fixtures and owned processes.
- No framework replacement, rebrand, whole-app translation, or new SSH feature.

## Requirement traceability

| Requirement | Implementation owner | Evidence required |
| --- | --- | --- |
| U01 central width and accessible compact controls | shell | viewport geometry, hit tests, drawer focus/backdrop/Escape |
| U02 last remaining pane policy | lifecycle, shell toolbar | command state for each entry point, no silent no-op |
| U03 late spawn/reconnect lifetime | lifecycle, backend | deferred response reclaim, no stale events, SSH ordering |
| U04 exception-safe UI cleanup | lifecycle | injected renderer disposal error with DOM/router/layout consistency |
| U05 observed backend close/reap result | backend, lifecycle | failure/retry/in-progress result, owned PID and session cleanup |
| U06 unified asynchronous close confirmation | lifecycle, shell toolbar | pinned target, cancel unchanged, duplicate request safety, 28px hit target |
| U07 discoverable existing toggles | shell, keyboard | names/states, existing boundary toggle, exact OS modifier guards |
| U08 preference persistence and resize cancellation | shell, catalog | legacy defaults, clamp without preference loss, pointer/capture cancellation |
| U09 shortcut scope and composition/focus | keyboard, lifecycle | editable/modal guards, Tab exit, Escape ordering, synthetic vs native IME distinction |
| U10 accurate command help and Zoom/Restore | shell | label/action agreement, state subscription |
| U11 accessibility and render focus retention | pending sidebar/status owner | labels, menu cancel/restore, ToDo naming, diagnostic button |
| U12 recoverable safe persistence | catalog | serialized latest snapshot, failed save/retry state, corrupt original preservation |

## Native evidence cannot be inferred

Chromium/WebKit fixture tests do not prove WebView2/WKWebView application behavior. Synthetic composition or Mac user-agent does not prove native IME/Cmd/Option handling. Browser viewport does not prove Windows DPI or Retina display transitions. Test adapters do not prove ConPTY/Unix PTY/SSH process termination. CI definitions do not prove CI ran.

Every native matrix row must name actual environment and artifact or be explicitly UNEXECUTED. Required missing macOS evidence blocks overall compatibility/completion verdict; it does not block independent Windows/code work.

## Final review lanes

1. Goal/F1: all U01–U12, task contracts, existing macOS support, scope/permissions.
2. QA/F2/F3: reproduce real available surface behavior; record unavailable required platforms.
3. Code: correctness, cross-owner API integration, failure propagation, retention/leaks, tests.
4. Security: owned session boundaries, catalog corruption/replacement, path override isolation, credential/log hygiene.
5. Context: relevant source/history and existing platform/SSH/Quit contracts; no need to connect unrelated apps.

Runtime audit hypotheses: stale spawn can recreate a closed pane/session; close errors can remove retryable state or affect another pane; temporary compact layout can overwrite explicit preferences or recreate terminals. Distinguish each with observable checks, not code inspection alone.
