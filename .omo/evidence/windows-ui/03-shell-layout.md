# Task 3 shell layout evidence

## Characterization and red-green proof

| Scenario | Invocation | Binary observable | Artifact |
|---|---|---|---|
| Baseline unit suite before product edits | `npm run test:unit` | exit 0; 159 pass, 0 fail, 1 skip | this report and `shell-layout-debug.md` |
| Baseline production build | `npm run build` | exit 1 before edits because `tsc` was not then installed | `shell-layout-debug.md` |
| Failing-first threshold suite | `node --test tests/shellLayout.test.ts` | exit 1; `ERR_MODULE_NOT_FOUND` for `src/ui/shellLayout.ts` | `shell-layout-debug.md` |
| Implemented threshold suite | `node --test tests/shellLayout.test.ts` | exit 0; 7 pass, 0 fail | `tests/shellLayout.test.ts` |

## Browser geometry

Final invocation: `npm run test:ui -- --project=chromium --workers=1 --trace=off tests/ui/layout.spec.ts`.

Binary observable: exit 0; 6/6 scenarios passed for 800x600, 1024x768, 1280x720, four visibility combinations plus 20 toggles, drawer Escape/focus/reload, and resize cancellation.

Fresh screenshots from the last complete visual pass:

- `.omo/evidence/windows-ui/screenshots/chromium/layout-800x600.png`
- `.omo/evidence/windows-ui/screenshots/chromium/layout-1024x768.png`
- `.omo/evidence/windows-ui/screenshots/chromium/layout-1280x720.png`
- `.omo/evidence/windows-ui/screenshots/chromium/state-sidebar-false-files-false.png`
- `.omo/evidence/windows-ui/screenshots/chromium/state-sidebar-false-files-true.png`
- `.omo/evidence/windows-ui/screenshots/chromium/state-sidebar-true-files-false.png`
- `.omo/evidence/windows-ui/screenshots/chromium/state-sidebar-true-files-true.png`

An explicit 800x600 Chromium geometry probe after opening Files observed:

- `#center`: x=280, width=520, meeting the 400px central rule.
- `#file-panel`: x=339, y=40, width=461, height=536.
- Files close button: x=738.75, y=48.5, width=51.25, height=21.
- `document.elementFromPoint` at the close-button center returned `file-panel-refresh file-panel-close`.

That probe caught and rejected an earlier misleading state where Playwright considered the drawer visible although grid-relative percentage clamping reduced it to 1px. The fixed drawer uses viewport positioning and was re-probed at 461px.

## Platform separation

- Chromium fixture evidence is synthetic browser evidence only.
- Native Windows WebView2 at 100%, 125%, and 150% DPI: unexecuted in this lane.
- Native macOS WKWebView on Retina/external display: unexecuted in this lane.
- Native SSH reconnect count and IME composition: unexecuted in this lane; browser pane identity and fixture live-backend identity do not substitute for these checks.
