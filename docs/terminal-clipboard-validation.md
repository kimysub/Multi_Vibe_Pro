# Clipboard validation

This change is ported onto upstream main `e4cd5df6cc92268e1226a38d86d5819a6a676fd7`.
It preserves the existing pane lifecycle, SSH shell mode and Android storage changes.

The desktop variant was developed on the separate Windows UI branch; that branch
and main diverged at `2da6848`. Its earlier provenance report incorrectly claimed
that PRs #2 and #3 were included. They are included in main, not that desktop branch.

## Main-based port checks

- `npm run test:unit`: 192 passed, including immutable-bridge fixture isolation
  and desktop startup preference compatibility.
- `npm run build`: passed with the existing large-chunk advisory.
- Existing Chromium/WebKit UI suite: 88 passed.
- Clipboard suite with real xterm and mocked IPC/clipboard: 8 passed, including
  the regression fixture containing a pre-mounted hidden confirmation dialog.
- After moving compact-layout secondary commands into More, the mobile clipboard
  test and five existing layout/modal/mobile regression tests passed.
- Final clipboard suite through the existing UI harness: 16 passed across
  Chromium and WebKit. This exposed and verified the fix for WebKit suppressing
  a touch click after pointerdown default handling was cancelled; pointer actions
  now execute once on release while keyboard clicks remain available.
- The 390px mobile screenshot was visually reviewed: Copy/Paste stay on one row,
  each has a 44px touch target, More remains reachable, and terminal text occupies
  the full center width. The fixture uses main's actual shell structure.

The independent desktop branch was also exercised from its installed executable
with real Rust/ConPTY and synthetic terminal data. That check found a hidden-dialog
availability bug which is fixed in both variants. It is not proof of a native
build of this main-based port. Clipboard and parser mode fixtures are explicitly
instrumented; physical IME, device keyboards and real SSH/agent sessions remain
separate acceptance checks. No desktop validation changes SSH or credential state.

Environment: Windows 10 build 19045, Node 24.19.0, Edge 155.0.4283.62,
Playwright 1.63.0. The clipboard spec is in the existing `tests/ui` directory, so
GitHub Actions discovers it in the existing Windows/macOS and Chromium/WebKit
matrix without any workflow or token-scope changes.

## Desktop upgrade compatibility

The phase-branch desktop and upstream main differ in product code, not only docs
or tests. The final main-based build must be checked independently before replacing
a desktop build. The catalog now retains/restores `last_project_id` and
`terminal_font_size`, including on unrelated saves, so these existing desktop
preferences are not silently removed during that move. Synthetic unit/native
fixtures cover the preference path; real user catalog values are not test inputs.

See [native fixture isolation](clipboard-test-isolation.md) for the earlier test
instrumentation error, its effect, and fail-closed regression coverage.
