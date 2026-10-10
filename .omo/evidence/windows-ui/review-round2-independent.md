# Round 2 independent review — performed by the orchestrating session

Reviewed SHA: `7a74997` (branch `codex/windows-macos-ui-implementation`)
Base for the change set: `73d357f`
Reviewer: the coordinating session, reading the diff directly.

## Why this is not a delegated review

Subagent review lanes were reported as failing in the previous session. That
claim was verified rather than accepted: three probe agents were spawned with a
trivial no-tool task, one on the inherited model and one each on `gpt-5.6-sol`
and `gpt-5.6-terra`. All three returned

```
stream disconnected before completion: Incomplete response returned, reason: adapter_eof
```

before producing any output. Subagent delegation is therefore unavailable in
this environment, and that is infrastructure failure rather than a property of
the task. This review was done first-hand instead. It is an independent read of
the diff by a reviewer who did not write the code, but it is not the five-lane
parallel review the plan calls for.

## Round 1 blockers — verified at this SHA

**code_blocker_1, SSH close retry replays a stale error.** Fixed. The owner loop
in `ssh_session.rs` no longer breaks when `Cmd::Close` fails; it replies with the
error and keeps the channel alive, so a retry issues a genuinely new close.
`CloseState` returns to `Idle` on failure and only reaches `Closed` on success,
which is what makes a second attempt real work rather than a cached result.
`AppState::close` mirrors this and, importantly, only removes the session from
the registry when the close actually succeeded, so a failed close leaves a
session the user can still act on. Close acknowledgement is bounded at 20s.
Runtime behavior is unverified: no Rust toolchain on this machine.

**code_blocker_2, project deletion swallowed failures.** Fixed and verified.
`Workstation.deleteProject` collects `pane.close({reap:true})` through
`Promise.allSettled` and rethrows the first rejection instead of dropping it.
It then re-checks that the pane set did not change during the await and refuses
the delete if it did. `Sidebar.confirmDelete` catches the rejection and renders a
Retry tile, so a failed delete stays visible and actionable.
`tests/ui/project-delete.spec.ts` covers reap failure, remote target pinning and
an in-flight pane addition; all three pass on both engines.

**security_s1, tests touching the real host-key store.** Fixed in code.
`known_hosts_path` honours `MULTI_VIBE_PRO_KNOWN_HOSTS_PATH` and both manual
checklists export it next to `MULTI_VIBE_PRO_CATALOG_PATH` and unset it during
cleanup. Unverified at runtime for the same toolchain reason.

**Catalog recovery deleting the original.** Fixed. `preserve_existing_catalog`
refuses to proceed when the stored bytes do not parse and recovery has not been
confirmed, and the Windows `replace_file` path refuses to replace while an
unresolved `.replace-backup` exists. An automatic save can no longer destroy the
only good copy.

## Code quality

No `as any`, `@ts-ignore` or `@ts-expect-error` anywhere in `src/`. No `unwrap()`,
`expect()` or `panic!` in the non-test Rust that this change touches. Mutex
poisoning is handled by recovering the guard rather than panicking. The shortcut
table still asserts at import time that no chord collides with a reserved
terminal control code.

One defect was found and fixed during this review: `createDialog` had registered
two `mousedown` listeners doing the same job, because two sessions briefly edited
the file concurrently. The surviving listener subsumes the removed one. Removed
in `7a74997` and confirmed by a full run.

## Security

Connection secrets are not persisted and are not reachable from any dialog or
confirmation text; the sidebar comments state the in-memory-only contract and the
password field is never pre-filled. Confirmation dialogs identify a session by a
stable data attribute and a human-readable name, so no credential material is
placed in UI copy. `tests/ui/project-delete.spec.ts` asserts that the remote
confirmation never exposes auth.

## Verification observed at this SHA

| Check | Result |
|---|---|
| `npm run test:unit` | 189/189 pass |
| `npm run build` (tsc + vite) | exit 0 |
| `npx playwright test` chromium + webkit | 86/86 pass |
| `npx tsc --noEmit` | clean |

## Still not executed

`cargo test` and `cargo build` have never run on this machine: no Rust, cargo,
MSVC or Windows SDK. Every Rust path above is reviewed statically and covered by
authored tests that have not been executed. Neither native matrix has been run:
Windows WebView2/ConPTY/SSH/DPI/IME and macOS WKWebView/PTY/Retina/IME/VoiceOver.
CI would execute the Rust and macOS paths for the first time, but push is not
approved.

## Verdict

The round 1 blockers are addressed. The frontend changes are verified by an
executed suite on both engines. The Rust changes are reviewed and test-covered
but unexecuted, so this is not a completion judgement: the plan's native
requirements remain open and no claim of macOS compatibility is made here.

