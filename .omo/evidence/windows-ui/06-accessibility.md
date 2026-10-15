# Task 6 accessibility evidence

Date: 2026-09-19

## Implemented slice

- Connection form labels use matching `label.htmlFor` and control IDs.
- All Sidebar forms use the shared `CompositionGuard`; an immediate Enter after composition end is prevented.
- Project action triggers expose a project-specific accessible name, `aria-haspopup=menu`, `aria-expanded`, and `aria-controls`.
- Menu Escape and outside click close the menu and restore focus to its trigger.
- Unsaved connection-form values survive Sidebar rerenders; active edit control and selection are restored when the same control remains.
- ToDo checkbox text is an associated `<label>`.
- Status I/O diagnostics is a real `<button type="button">` with its existing classes and an accessible name.
- Rename/delete use the current queued `promptDialog`/`confirmDialog` APIs; cancel restores trigger focus.

## Browser scenarios

| Scenario | Invocation | Binary observable | Exit | Artifact |
| --- | --- | --- | ---: | --- |
| Chromium semantics, dialogs, and FilePanel keyboard | `npx playwright test tests/ui/accessibility.spec.ts --project=chromium` | `3 passed` | 0 | `.omo/evidence/windows-ui/screenshots/chromium/accessibility-menu-and-form.png`; `.omo/evidence/windows-ui/screenshots/chromium/accessibility-rename-dialog.png` |
| WebKit semantics, dialogs, and FilePanel keyboard | `npx playwright test tests/ui/accessibility.spec.ts --project=webkit` | `3 passed` | 0 | `.omo/evidence/windows-ui/screenshots/webkit/accessibility-menu-and-form.png`; `.omo/evidence/windows-ui/screenshots/webkit/accessibility-rename-dialog.png` |
| Fresh combined capture run | `npx playwright test tests/ui/accessibility.spec.ts` | `6 passed` across Chromium and WebKit | 0 | same fresh screenshot paths above |

The scenario opens the real fixture UI and observes role/name/state through the browser accessibility tree. It verifies menu expanded state, Escape focus restoration, unsaved field retention through rerender, composition-end Enter cancellation, ToDo checkbox naming, status button semantics, dialog labels, and rename/delete cancel focus.

## Visual inspection

- Fresh Chromium menu/form and rename-dialog screenshots were opened directly after the final browser run.
- The existing dark shell, Sidebar geometry, menu placement, labels, modal layering, and control alignment render coherently at 1280×720.
- The status diagnostic is hidden in this fixture because no I/O sample is present; its button semantics are asserted in DOM.
- No independent visual-QA subagent surface is available in this lane. Root's final holistic review remains the independent gate.

## Native validation status

- Windows Tauri/WebView2 keyboard and Narrator: **UNEXECUTED**.
- macOS Tauri/WKWebView and VoiceOver: **UNEXECUTED**.
- Chromium/WebKit Playwright results do not substitute for either native surface.

## Build integration status

The scoped browser scenarios and full unit suite pass. The final shared type-check is waiting on `src/term/lifecycle.ts:108` TS2352 timer-handle integration, reported to root and left for that file's owner.

## Cleanup receipt

- Final browser run: six scenarios passed and Playwright exited 0.
- Vite test port 41739 has no listener.
- Fresh PNG evidence is retained; transient Playwright failure output was cleared by the final successful run.
- No test-owned catalog escaped browser-local fixture storage, and no real user catalog/session was read or modified.
