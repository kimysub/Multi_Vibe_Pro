# Android mobile UI verification — 2026-09-23

Build: signed release APKs from `codex/android-spike`, based on `e8dcf6d`. Both native targets include `tauri/custom-protocol`. Emulator: `emulator-5554` / `imeprobe`, Android x86_64. No physical Galaxy Z Fold8 was available.

## Results

| Scenario | Observed result | Evidence |
|---|---|---|
| Phone portrait, 412 CSS px | Terminal, two-row keys, status bar and drawer toggle are inside the usable viewport. Drawer opens within the screen. | [Phone](final-phone.png), [sidebar](final-sidebar.png) |
| Folded / unfolded | 360px compact layout; 960px unfolded layout with 220px sidebar and 740px center. These are representative emulator geometries, not device-specific Fold8 certification. | [Folded](final-folded.png), [unfolded](final-unfolded.png) |
| Files overlay | Files opens inside the viewport and its close button returns focus to Files. | [Files](final-files.png) |
| Gboard and PTY resize | `stty size` changes from 47 rows × 61 columns to 25 × 61. Cursor textarea bottom 400.756 CSS px stays above key toolbar top 408.571px; status bar ends at the keyboard boundary. | [Keyboard and bottom cursor](final-gboard-cursor.png) |
| Unfolded keyboard | Visible viewport approximately 960 × 625px; sidebar 220px, center 740px; keys and status remain above keyboard. | [Unfolded keyboard](final-unfolded-keyboard.png) |
| Ctrl+C | Two actual toolbar taps interrupt `sleep 120`, return the shell prompt with status 130, and release Ctrl. Repeated with Gboard visible. | [Ctrl armed](final-gboard-ctrl-armed.png), [interrupted](final-gboard-interrupt.png) |
| Ctrl+B | Dedicated B key replaces End without adding toolbar height; Ctrl then B emits `02`, the usual tmux prefix. | Final terminal diagnostic and byte-encoding unit test |
| Tab, arrows, Esc | Android `vi` accepts literal Tab and all four arrows. Esc exits insert mode; `:wq` saves the file. Saved bytes prove TAB; the diagnostic input trace records CSI A/D/C/B and ESC. Unit tests additionally cover application-cursor SS3 and modifier sequences. | [vi / Korean](final-vi-hangul.png), [vi after Esc](final-vi-escape.png) |
| Rapid input ordering | Pointer release sends the terminal key immediately; delayed WebView clicks cannot put Tab after the following text or Escape after the next command. The saved-byte assertion checks the full ordered sequence below. | Real vi saved-file byte check |
| Korean composition | Browser-engine IME steps produce exactly `한글` in the saved vi file. Tab is byte `09`; Korean is `ed 95 9c ea b8 80`. A toolbar Esc touch during composition keeps vi in INSERT mode; committing the composition allows later Escape normally. | [Korean](final-vi-hangul.png), [composition guard](final-hangul-guard.png) |
| Desktop preservation | Production Edge preview tested at 320, 412, 600, 768, 1000 and 1440px. Touch keys stay hidden at every desktop width. At 1440px the original sidebar is 280px and center 1160px, restored after shrinking and widening. | [Desktop](desktop-1440.png), [narrow desktop](desktop-412.png) |

Saved vi file bytes:

```text
41 6c 70 68 61 09 42 65 74 61 0a ed 95 9c ea b8 80 0a
Alpha<TAB>Beta<LF>한글<LF>
```

## Automated and packaging checks

- `npm run test:unit`: 167 passed, zero failures.
- `tsc` and Vite production build: passed.
- `tests/manual/mobile-toolbar.browser.mjs`: passed in real Chromium. Covers pointer release, Android zero-detail pointer clicks, keyboard activation after cancel, outside release, composition, input ordering and B availability. With Playwright installed, run `node tests/manual/mobile-toolbar.browser.mjs`; optional arguments select a Playwright module path and browser channel.
- Cargo release builds for x86_64-linux-android and aarch64-linux-android: passed with custom-protocol.
- Gradle `assembleX86_64Release` and `assembleArm64Release`: passed.
- APK install on emulator-5554: passed; final UI is served from the rebuilt native bundle.
- `apksigner verify`: passed for both release APKs.
- Existing Vite bundle-size and Gradle deprecation warnings remain.
- Independent final functional-integrity review: PASS. Independent visual/CJK review of all 14 screenshots: PASS. No blocking product or evidence findings remained.

SHA-256:

```text
ARM64  80207401cdfec1065a0c3aa7fa9f16daa2662a63bc86658c84ff99bc3d8430f4
x86_64 9ddaa4606d23911cf5cd366e4141c9b8aaef3eb0c065e126727a5ef00eafe7e1
```

## Scope and repeatability

Terminal checks use the app's real Android local PTY and Android `vi`. SSH/tmux code was not changed or revalidated here. Korean composition uses CDP's browser-engine IME driver with the existing ReteKey IME; native Gboard is used separately for keyboard visibility, resizing and two-tap SIGINT. Mixing Gboard's automatic composition with CDP composition injection caused test-driver interference and is not treated as product evidence.

The emulator's pre-existing WebGL glyph/triangle corruption also occurs in the baseline APK. Final terminal captures use the existing GPU-off control; renderer defaults are unchanged. Desktop screenshots use the production browser preview, where the unavailable native backend banner is expected; native Windows/macOS PTYs were not rerun.

Emulator display overrides were reset after folded/unfolded checks, and its original ReteKey input method was restored. APK publication and independent review results are recorded in the release and review notes.
