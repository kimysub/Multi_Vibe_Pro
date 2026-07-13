# xterm 6.0.0 DECRQM minify crash — root cause & bypass proof

The ssh+vim freeze/delay/flash traced (via a field diagnostic dump's
`recentErrors`) to `Uncaught ReferenceError: t is not defined at om.requestMode
... at hm._innerWrite` — xterm's DECRQM (Request Mode) handler throwing and
wedging the WriteBuffer.

## Root cause (PRODUCTION-ONLY minify bug)
xterm's `src/common/InputHandler.ts:requestMode` is correct. But the app's
minify pass compiles its `const enum` self-init `V || (V = {})` to
`void 0 || (t = {})` with the `var t` DECLARATION dropped — so strict-mode ESM
throws `ReferenceError: t is not defined` on the first DECRQM (`CSI ? Ps $ p`,
which nvim/vim send at startup). Confirmed:
- the UNMINIFIED UMD lib does NOT throw on DECRQM;
- the broken `void 0||(X={})` pattern occurs EXACTLY ONCE in the whole dist
  (this function) — DECRQM is the only affected sequence.

## Fix (src/term/decrqm.ts + pane.ts)
Register our own DECRQM handlers (returning true) so xterm's minify-broken
built-in `requestMode` never runs; reply DECRPM `CSI [?]mode;0$y` ("not
recognized" — spec-valid, always safe).

## Proof
```
xterm built-in reply to ?25$p: '\x1b[?25;1$y'   (reports real state)
with our bypass installed   : '\x1b[?25;0$y'   (our handler ran instead)
BYPASS WORKS: True
```

## Run
```
python3 -m http.server 42799   # from repo root
python3 tests/manual/xterm-decrqm-minify/run.py
```
