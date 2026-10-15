# Multi Vibe Pro UI

Preserve the existing workstation appearance and desktop behavior. The source of visual truth is src/styles.css and its sidebar, toolbar, pane, file-panel, and status primitives.

## Tokens and typography

Surfaces: #141414 shell, #181818 panels, #2b2b2b controls. Borders: #3b3b3b. Text: #e6e6e6. Accent: #3b82f6. System sans for controls; bundled D2Coding for terminal content. Existing desktop spacing stays unchanged.

## Responsive layout

At <=760 CSS px, preserve terminal width using independently dismissible side drawers, with the sidebar initially closed. At intermediate widths, constrain side panels. Wide desktop geometry remains unchanged. Preserve desktop sidebar preference across width changes. All panels and dialogs stay within the viewport.

## Touch controls

Show the terminal key toolbar for coarse primary pointers without hover, independent of width. Use 44px touch targets, two compact rows, visible one-shot Ctrl/Alt state, and explicit C/D/Z/B keys for reliable control chords without relying on IME-generated keydowns. Arrow keys honor terminal application cursor mode. No decorative animation.

## Viewport and accessibility

Respect safe-area insets and the visible viewport while the keyboard is open. Refit existing terminal instances and notify the PTY through the current resize handler. Retain composition guards; toolbar pointer presses retain terminal focus and must not interrupt composition. Controls have accessible names and pressed/expanded state. Native keyboard focus remains visible. Hidden drawers are inert.

## Verification and constraints

SSH creation and editing reuse the existing labeled select and hint primitives for session mode. Legacy connections default to tmux. Plain SSH explains that reconnect starts a new shell in the server home directory; Working dir still scopes the file panel. Editing affects new panes and must not terminate existing work.

Verify real Android SSH/tmux input and keyboard behavior, narrow desktop without touch controls, and folded/unfolded representative viewport sizes. Exact Galaxy Z Fold8 hardware validation requires that device; emulator geometry is responsive coverage, not a hardware claim. Keep the existing desktop layout and color system as the regression baseline.
