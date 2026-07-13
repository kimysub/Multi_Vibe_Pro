# xterm.js WriteBuffer wedge — root-cause & recovery proof

Reproduces, against the **real bundled xterm 6.0.0**, the failure behind the
ssh+vim freeze (HISTORY 2026-07-13) and proves the fix in `src/term/pane.ts`.

## What it proves
A **synchronous throw in any parser handler** (CSI / OSC / DCS) permanently
wedges xterm's `WriteBuffer`: `_innerWrite` throws out of its `setTimeout`
callback before it re-schedules, and every later `write()` (buffer already
non-empty) only piles up — nothing parses. `term.reset()` does NOT recreate the
`WriteBuffer`, so only a **fresh `Terminal`** recovers. The throw surfaces as an
uncaught `window` `error` (so `Pane`'s global capture records it).

## Result (Chromium)
```
csi: wedged=True recovered=True errs=['Uncaught Error: POISON_CSI']
osc: wedged=True recovered=True errs=['Uncaught Error: POISON_OSC']
dcs: wedged=True recovered=True errs=['Uncaught TypeError: t is not a function']
```
(The DCS path throws inside xterm's own DCS dispatch rather than surfacing the
handler's `POISON_DCS` string, but it wedges and recovers identically — the
mechanism, not the message, is the point.)

## Run
```
# from the REPO ROOT (index.html references /node_modules/... absolutely)
python3 -m http.server 42799
python3 tests/manual/xterm-wedge-repro/run.py
```
