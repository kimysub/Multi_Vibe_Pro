# Native clipboard fixture isolation

An early native check assumed assignment to `window.__TAURI_INTERNALS__.invoke`
installed a mock. Tauri defines that property as non-writable and non-configurable;
the assignment did not replace it. One explicit copy consequently reached the
native clipboard and wrote synthetic terminal output. The previous clipboard had
not been backed up, so that test could not restore it. Subsequent actions stopped.

Do not patch Tauri globals or run clipboard UI before verifying isolation.
The installed-app fixture instead intercepts the loaded application asset in memory
and rewrites exactly its two clipboard call sites. Production files remain intact.
`scripts/clipboard-test-isolation.mjs` rejects missing, duplicate and unrecognized
clipboard references. Its unit fixture uses an immutable Tauri object and a native
sentinel that throws; both clipboard operations must reach only the synthetic bridge.

The native driver must additionally verify the rewritten asset response was served,
reload completed, and the synthetic read/write probe succeeded before interacting
with Copy/Paste. Any failure aborts the run before clipboard UI. Use a disposable
catalog/profile and synthetic PTY; never inspect or seed the real OS clipboard.

This fixture protects test execution; it does not change product clipboard access
or demonstrate native OS clipboard permission behavior.
