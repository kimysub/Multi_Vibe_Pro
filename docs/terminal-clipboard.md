# Terminal clipboard policy

This change is based on upstream main `e4cd5df`, including PRs #2/#3.
It retains main's existing pane lifecycle, SSH shell modes, Android storage and
responsive panel controls.

## User contract

| Input | Result |
| --- | --- |
| Copy button / Ctrl+Shift+C | Copy the local terminal selection. With no selection, open a read-only output snapshot to choose text. |
| Paste button / Ctrl+Shift+V | Paste once into the active, connected pane. Never append Enter. |
| Ctrl+C | Send the terminal control character, even when text is selected. The CLI decides whether to interrupt. |
| Ctrl+V | Remain a terminal control character, preserving CLI features such as image-paste handlers. |
| Cmd+C / Cmd+V on macOS | Native xterm/system clipboard gestures; native paste uses the same normalization path. |
| Drag | Select text without changing the clipboard. |
| Right-click without mouse reporting | Open an explicit Copy/Paste menu. Opening it performs no clipboard operation. |
| Right-click with CLI mouse reporting | Keep press/release input with the CLI. No app menu or clipboard side effect. |
| Shift+drag / Shift+right-click on Windows/Linux | Force local selection / the app clipboard menu over CLI mouse reporting. |
| Option+drag / Option+right-click on macOS | Equivalent local override. |
| Touch Copy with no selection | Select a range in a frozen, read-only output snapshot, using native touch selection handles. Then choose Copy selection. |
| Native/mobile paste event | Consume the event once, normalize text, then call xterm paste. |

Copy/Paste remain visible together in the common toolbar, including the compact
layout; touch clipboard buttons have 44px targets. Compact layouts move the same
Split/New pane/Zoom controls into More without duplicating command listeners.
No new clipboard permissions, SSH configuration, or server-side behavior is required.

## Why the previous behavior was unreliable

The previous pane combined PuTTY-style automatic drag copying with a right-click
toggle: selection meant copy-and-clear; no selection meant immediate paste.
This silently changed the clipboard during selection and changed the meaning of
the same gesture. A per-pane last-write cache also skipped an explicit right-click
copy after another application replaced the clipboard. Clipboard write failure was
reported as success by the old gesture helpers, and their callers suppressed errors.

The app captured every right-button press before xterm, including in mouse-reporting
mode. xterm's contextmenu listener could additionally move/select its hidden textarea
before the app's bubbling handler ran. These were conflicting owners of one gesture.
The async paste method read mutable `this.term` after clipboard permission resolved,
so reconnection, renderer rebuild, pane/project changes or disposal could change
the destination during the wait.

## Implementation boundaries

- Explicit copy always writes the captured selection. It never caches clipboard
  ownership and never clears the selection on failure.
- A pane has one paste controller. Concurrent paste requests are rejected while a
  read is pending. Keyboard auto-repeat is consumed without starting another action.
- Paste captures the terminal instance, backend ID, lifecycle state, focus
  epoch and focus owner. It checks readiness before reading and again before delivery.
  Pane switching (including away/back), reconnect, rebuild, close, composition, modal
  opening, input focus changes and window blur invalidate delivery.
- Sticky mobile Ctrl/Alt modifiers are reset before paste, so pasted text cannot be
  transformed into control input.
- App shortcut handlers and native paste capture listeners prevent browser/xterm
  duplicate handling. Ordinary input fields, dialogs and editor shortcuts stay local.
- CRLF/CR becomes one newline, NUL is removed, and `Terminal.paste` performs xterm's
  terminal newline conversion and optional bracketed-paste framing. Existing newlines
  in clipboard text are preserved; a shell without bracketed-paste support may execute
  those lines. The app never adds a newline or separately sends Enter.
- Feedback distinguishes empty selection/text, denied/unavailable clipboard,
  disconnected/composing terminal, cancellation and a paste already in progress.
  Clipboard notices do not replace connection/reconnect controls.
- Only visible dialogs block clipboard actions; a pre-mounted hidden confirmation
  dialog does not prevent Copy or Paste.
- The copy dialog uses the active buffer (normal history or alternate screen),
  joins soft-wrapped rows and snapshots text once. It never sends dialog input to
  the PTY. Nothing is copied on opening it. The snapshot is transient and not logged.

## Library evidence

Verified against the installed and locked `@xterm/xterm 6.0.0` source:
`src/browser/Clipboard.ts`, `CoreBrowserTerminal.ts`, `common/input/Keyboard.ts`
and selection-service modifier rules. xterm's public
[Terminal API](https://xtermjs.org/docs/api/terminal/classes/terminal/) describes
`paste`, selection access and modes. The
[versioned clipboard source](https://github.com/xtermjs/xterm.js/blob/6.0.0/src/browser/Clipboard.ts)
implements CR normalization and bracketed-paste wrapping.

The existing Tauri clipboard-manager plugin provides native text reads/writes; browser
preview uses the Clipboard API. Tauri's
[clipboard documentation](https://v2.tauri.app/plugin/clipboard/) lists Windows/macOS/Linux
and plain-text Android/iOS support. Existing allow-read-text/allow-write-text capabilities
are retained. Real OS permission behavior still requires device validation.

## Reproduce verification

`npm run test:unit` exercises controller outcomes and existing application tests.
`npm run test:clipboard` starts Vite on a dedicated port and runs real xterm input,
selection, mouse-reporting, native paste, composition and mobile-layout tests in
an isolated Chromium profile. Set `PLAYWRIGHT_CHANNEL=msedge` to use installed Edge.

The browser fixture mocks only IPC/clipboard. It never reads a real clipboard, opens
a PTY, loads the user's saved projects, or contacts an agent/server. Screenshots contain
synthetic text. Browser behavior is evidence for the frontend, not a claim about native
WebView2, physical Android/iOS selection handles, or a real agent CLI.

Windows build: `npm run tauri -- build --no-bundle -- --offline --locked`.
An executable build does not establish installer or installed-application behavior.
Final verification details and remaining device checks are recorded in
`docs/terminal-clipboard-validation.md`.
