# Shell/layout implementation journal

## Baseline

- Detached HEAD verified at `73d357f7f8b51a0946130c3545c334f18e07015f`.
- `npm run test:unit`: exit 0, 159 pass / 0 fail / 1 skip before product edits.
- `npm run build`: exit 1 before product edits because `tsc` was unavailable in the then-current dependency state.
- Failing-first invocation: `node --test tests/shellLayout.test.ts`.
- Failing-first observable: exit 1, `ERR_MODULE_NOT_FOUND` for `src/ui/shellLayout.ts`.

## Hypotheses and distinguishing probes

1. The center can shrink below 400px because the grid always admits both preferred side columns. Probe: exact-width pure tests at 1140px and 1139px.
2. Pane/session identity is lost only if the terminal subtree is recreated. Probe: browser fixture records pane element IDs across 20 panel toggles.
3. Resize continues after cancellation because current handlers remain on `window` and do not handle lost pointer capture. Probe: capture a pointer, cancel it, move again, and compare the panel bounding box.
4. Compact controls become unreachable because toolbar-local controls compete for center width. Probe: 800x600 hit tests for Sidebar, Files, Close pane, More, and the Files drawer close button.

## Ownership constraints

- Catalog schema and persistence code are owned by the catalog lane.
- Keyboard command routing and OS-specific tooltip resolution are owned by the shortcuts lane.
- Package manifests and Playwright harness are owned by the QA lane.
- Native Windows DPI, macOS Retina, SSH, and IME checks require their actual environments and cannot be substituted by Chromium evidence.
