# Android mobile UI

Phone layouts use a temporary sidebar drawer at 760 CSS px and below. Open it with the top-left chevron; tap the terminal or chevron to close it. The desktop sidebar preference is restored when the window widens. At 761–1100px the sidebar is limited to 220px and the files panel opens as an overlay with its own close button. The top command row scrolls horizontally.

The two-row terminal key toolbar appears for a coarse primary pointer without hover, or an Android touchscreen. Its visibility does not depend on width. Ctrl and Alt are one-shot toggles: tap Ctrl, then C to interrupt a command, or Ctrl then B for the usual tmux prefix. Tap an armed modifier again to cancel it. Esc, Tab, Enter, Home and arrows send terminal input, not workstation shortcuts. Arrows honor xterm's application-cursor mode. Ordinary non-composing ASCII input can also consume a modifier; explicit B/C/D/Z buttons work with software keyboards that compose even Latin letters.

Composition start and legacy IME keycode 229 clear pending modifiers. Composition itself passes through unchanged. Android can commit composition immediately before a toolbar pointerdown; that gesture is suppressed for the composition-end boundary so it cannot also inject Esc or a control character. C0 shortcut reservations in `src/shortcuts.ts` remain unchanged.

Pointer gestures send input on release rather than waiting for WebView's delayed click, preserving the order of a quick Tab or Esc followed by typed text. The later pointer click is ignored; keyboard/accessibility clicks still work. Canceled gestures and releases outside the button send nothing.

The Android Activity consumes system-bar, display-cutout and IME insets at the content root. The WebView therefore measures its usable rectangle. The touch shell follows the visual viewport, and the existing Workstation ResizeObserver, Pane refit and xterm onResize send the resulting rows/columns to the PTY without rebuilding terminals.

## Build

Keep `--features tauri/custom-protocol` in release Cargo builds. This configuration embeds the frontend in the native library: copying a fresh `dist` into Android assets and running Gradle alone left the WebView serving the old embedded bundle during verification. Rebuild the native library after frontend changes, then package with Gradle.

For ARM64, use `scripts/build-android-release.sh` with the documented JAVA_HOME, ANDROID_HOME and NDK_HOME. For emulator-5554 also build `x86_64-linux-android` with the same feature, copy its `.so` into `jniLibs/x86_64`, then run `assembleX86_64Release -x rustBuildX86_64Release`. Existing signing configuration supplies the release key. Never commit signing credentials.

## Verification scope

Use the signed release on emulator-5554 with a visible software keyboard, and check `stty size` before and after opening it. The existing headless ReteKey IME does not display a keyboard; Gboard is required for the visual resize scenario. An attached emulator mouse can report `pointer:fine`, which is why Android touch capability is included independently of width.

The emulator's existing WebGL renderer showed corrupt glyphs and a black triangle even in the baseline APK. The existing GPU switch was turned off for terminal visual verification; this change does not alter renderer defaults. Desktop geometry is checked in a production-browser preview; Windows/macOS native PTYs are outside this Android UI change.

Foldable coverage uses representative folded/unfolded emulator viewports and live resize. It is not a claim of physical Galaxy Z Fold8 hardware testing. Final evidence and results are recorded in the accompanying QA report.
