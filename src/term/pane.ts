// One terminal pane: an xterm.js Terminal wired to a Rust-backed session over
// Tauri IPC (≙ Swift `TerminalSessionViewModel` + `TerminalView`, plan §2.2).
//
//   Rust -> JS : a per-session Channel<SessionEvent>; base64 output -> term.write
//   JS  -> Rust: term.onData (UTF-8) / term.onBinary (latin1) -> invoke("write")
//                term.onResize -> invoke("resize")
//
// A pane attaches to a CALLER-OWNED container div keyed by a stable frontend
// session id (`sessionId`). The container is created once by the layout and is
// NEVER recreated on re-layout, so the live xterm + WebGL context survive
// split/close/resize (the single-flat-ForEach identity rule, plan W7 AC2). The
// backend spawn id is separate (returned by `spawn`); reconnect re-spawns with
// the SAME ssh params + tmux_id to re-attach the live tmux session (W4).

import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { invoke, Channel } from "@tauri-apps/api/core";
import { isTauriAvailable, clipboardWriteText, clipboardReadText } from "../ipc";
import { insertTextForTodo } from "../ui/todoDrag";
import { handleRightClick } from "./contextMenu";
import { handleSelectionCopy } from "./selectionCopy";
import { buildTerminalOptions } from "./terminalOptions";
import { DECRQM_ANSI, DECRQM_DEC, decrqmMode, decrqmReply } from "./decrqm";
import { reapParamsFor } from "./persistence";

/** Mirrors the Rust `SessionEvent` (serde tag = "kind", content = "data"). */
type SessionEvent =
  | { kind: "output"; data: string } // base64-encoded bytes
  | { kind: "closed"; data: { error: string | null } };

/**
 * How an SSH session authenticates — mirrors the Rust `commands::SshAuth`
 * (serde `tag = "method"`, lowercased).
 */
export type SshAuth =
  | { method: "password"; password: string }
  | { method: "key"; pem: string; passphrase?: string };

/**
 * SSH connection parameters — mirrors the Rust `commands::SshSpawnParams`.
 * Field names are snake_case to match serde deserialization of the nested
 * `config` object (Tauri only camel->snake-cases top-level command args).
 * `tmux_id` + `persistent` drive transparent tmux re-attach on reconnect.
 */
export interface SshSpawnParams {
  host: string;
  port?: number; // defaults to 22 in the backend
  username: string;
  auth: SshAuth;
  launch_command?: string;
  persistent?: boolean;
  tmux_id?: string;
}

/**
 * Spawn configuration sent to the `spawn` command — mirrors the Rust
 * `commands::SpawnConfig`. Omitting `kind` (or `kind: "local"`) spawns the local
 * shell; `kind: "ssh"` requires `ssh`.
 */
export type SpawnConfig =
  | { kind?: "local"; cwd?: string }
  | { kind: "ssh"; ssh: SshSpawnParams };

export const FONT_MIN = 8;
export const FONT_MAX = 28;
export const FONT_DEFAULT = 13;

/** The default terminal font stack — bundled D2Coding first (styles.css
 *  @font-face), then common platform monospace fallbacks. A user-picked family
 *  (setFontFamily) is PREPENDED to this stack, never a replacement, so a
 *  missing face degrades to exactly the default rendering. */
export const FONT_STACK_DEFAULT =
  "'D2Coding', 'Menlo', 'Consolas', 'DejaVu Sans Mono', monospace";

/** Render-watchdog cadence and thresholds (see `watchdogTick`). */
const RENDER_WATCHDOG_PERIOD_MS = 2000;
/** Writes this far ahead of the last render = the renderer is wedged. Normal
 *  render latency is a frame (~16ms); 3s of parsed-but-unpainted data is
 *  unambiguous. */
const RENDER_STALL_MS = 3000;
/**
 * Writes this far ahead of the last `onWriteParsed` = the PARSER is wedged.
 * Confirmed root cause of the ssh+vim freeze: xterm 6.0's WriteBuffer runs the
 * parser from a `setTimeout` callback; a SYNCHRONOUS throw in a parse handler
 * escapes that callback before the drain re-schedules itself, so `_innerWrite`
 * is never called again and every later `write()` (buffer already non-empty)
 * just piles up unparsed. Bytes flow in, the screen freezes, and switching the
 * renderer can't help because the BUFFER itself is stuck. `onWriteParsed`
 * stops firing at that instant, which is exactly what this watches. Only a
 * fresh Terminal (new WriteBuffer, no poison chunk at its head) recovers —
 * `reset()` does NOT recreate the WriteBuffer.
 */
const PARSER_STALL_MS = 2000;
/** Only act while output is (recently) flowing — a stale gap on an idle pane
 *  is history, not a live stall. */
const RECENT_WRITE_MS = 6000;
/** Diagnostic ring capacity: the tail of raw received bytes kept per pane. */
const OUT_RING_CAP = 16 * 1024;
/** Anti-loop bound for parser-wedge resurrection: at most this many rebuilds
 *  within the window before we stop and tell the user (a server re-sending a
 *  poison sequence — e.g. a full-screen redraw — would otherwise loop). */
const RESURRECT_MAX = 3;
const RESURRECT_WINDOW_MS = 30_000;
/** A wedged parser throws an uncaught error; instead of waiting for the ~2s
 *  poll to notice, re-check panes this soon AFTER any uncaught error, collapsing
 *  recovery latency from ~4s (the user-visible "delay then flash") to ~this. */
const ERROR_WEDGE_CONFIRM_MS = 80;
/** In that post-error check, a parser this far behind the last write (no
 *  onWriteParsed since the throwing write) is wedged. Small — the error just
 *  fired — yet safe: a healthy parser fires onWriteParsed at the end of EVERY
 *  _innerWrite slice (~12ms), so it never crosses this. ASSUMES no async
 *  (promise-returning) parser handlers are registered — the app loads only Fit
 *  + WebGL and no custom handlers; revisit this threshold if a sixel/image-style
 *  async addon is ever added (it would pause onWriteParsed for the promise). */
const ERROR_WEDGE_STALL_MS = 50;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Callbacks the layout supplies so a pane can report focus + lifecycle. */
export interface PaneCallbacks {
  /** Called on user interaction (click / keystroke) so the layout focuses us. */
  onRequestFocus: (sessionId: string) => void;
}

/**
 * A live terminal pane. Created ONCE per frontend session id; the layout moves
 * its `container` element around the DOM and resizes it, but never recreates it.
 * The xterm `Terminal` inside CAN be rebuilt in place (resurrectTerminal) to
 * recover from a wedged parser — the container, backend session, and observers
 * are stable across that.
 */
export class Pane {
  readonly sessionId: string;
  readonly container: HTMLElement;
  /** The xterm terminal. NOT readonly: `resurrectTerminal` swaps in a fresh one
   *  to recover from a wedged WriteBuffer. */
  private term!: Terminal;
  private fit!: FitAddon;
  /** The Rust->JS event stream. Created lazily on first spawn — its constructor
   *  touches `window.__TAURI_INTERNALS__`, which is absent in a plain browser. */
  private channel: Channel<SessionEvent> | null = null;
  private readonly spawnConfig: SpawnConfig;
  private readonly observer: ResizeObserver;
  private readonly onRequestFocus: (sessionId: string) => void;

  /** Backend spawn id (changes across reconnect). `null` before first spawn. */
  private backendId: number | null = null;
  private fontSize: number = FONT_DEFAULT;
  private closed = false;
  private reconnectBanner: HTMLElement | null = null;
  /** ToDos dropped into this session, pinned to the pane top (id → text, in drop
   *  order). Persistent — a pin stays until the ToDo is completed/deleted in the
   *  sidebar (which calls `unpinTodo`). In-memory: survives reconnect/project-switch
   *  (same Pane object), cleared on pane close. */
  private readonly pinnedTodos = new Map<string, string>();
  private pinStrip: HTMLElement | null = null;
  /** The GPU renderer addon (null after a context loss → permanent DOM renderer,
   *  or if WebGL was unavailable at startup). Used to guard `clearTextureAtlas`. */
  private webgl: WebglAddon | null = null;
  private webglLost = false;
  /** Unsubscribe for the devicePixelRatio watcher (null after dispose). */
  private disposeDprWatch: (() => void) | null = null;
  /** Cumulative I/O counters — surfaced in the status bar for the focused pane
   *  so "input dead" vs "output dead" is OBSERVABLE in the running app (the
   *  ssh+vim freeze investigation needed exactly this discriminator). */
  private bytesInCount = 0;
  private bytesOutCount = 0;
  private writeErrorCount = 0;
  /** Watchdog timestamps: last write in, last render out, last parse drained.
   *  Field evidence — both I/O counters growing while the screen stayed frozen
   *  AND a renderer swap not helping — pinned the failure to the PARSER (writes
   *  reach the WriteBuffer, `onWriteParsed` stops), which `lastParsedAt` tracks. */
  private lastWriteAt = 0;
  private lastRenderAt = 0;
  private lastParsedAt = 0;
  private watchdog: number | null = null;
  /** Ring of the most recent RAW output bytes (diagnostic dump): when a pane
   *  wedges in the field, the tail of this ring IS the byte stream that did
   *  it — copyable via the status-bar ⇅ segment for offline forensics. */
  private readonly outChunks: Uint8Array[] = [];
  private outChunksBytes = 0;
  /** Terminal-resurrection bookkeeping (parser-wedge recovery). */
  private resurrections = 0;
  private resurrectTimes: number[] = [];
  private resurrecting = false;
  /** Set once the resurrection cap is hit, so we stop looping on a server that
   *  keeps re-sending a poison sequence. */
  private parserRecoveryGaveUp = false;
  /** Post-uncaught-error wedge check, registered in the global error ring so a
   *  parser throw triggers near-instant recovery instead of the ~2s poll. Arrow
   *  field = stable identity for add/delete. */
  private readonly checkWedgeAfterError = (): void => {
    if (this.closed || this.resurrecting || this.parserRecoveryGaveUp) return;
    const now = Date.now();
    if (
      this.lastWriteAt > this.lastParsedAt &&
      now - this.lastParsedAt > ERROR_WEDGE_STALL_MS &&
      now - this.lastWriteAt < RECENT_WRITE_MS
    ) {
      this.resurrectTerminal("uncaught error + parser stalled (fast recovery)");
    }
  };

  constructor(
    sessionId: string,
    container: HTMLElement,
    spawn: SpawnConfig,
    callbacks: PaneCallbacks,
  ) {
    this.sessionId = sessionId;
    this.container = container;
    this.spawnConfig = spawn;
    this.onRequestFocus = callbacks.onRequestFocus;

    installGlobalErrorCapture(); // captures the parser throw for the diagnostic dump
    errorWedgeChecks.add(this.checkWedgeAfterError); // fast recovery on the throw

    this.lastParsedAt = Date.now();
    this.buildTerminal();

    // Focus the pane on any interaction with its surface. The mousedown listener
    // is on the STABLE container (added once); the textarea listener is per-term
    // (re-added by buildTerminal, since the textarea is recreated).
    container.addEventListener("mousedown", () => this.onRequestFocus(this.sessionId));

    // Right-click = PuTTY-style copy/paste (suppress the browser menu): a
    // selection copies + clears; no selection pastes at the cursor. Bound once
    // on the STABLE container and reads `this.term` late-bound, so it survives a
    // terminal resurrection. (mousedown above already focuses the pane on the
    // right-button press that precedes contextmenu.)
    container.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      // Fire-and-forget: swallow any rejection so a disposal race (a resurrection
      // during the `await clip.read()` window, leaving `this.term` disposed when
      // paste runs) can't surface as an unhandled rejection — which the global
      // error capture would otherwise log as spurious forensic noise.
      void handleRightClick(this.term, {
        write: clipboardWriteText,
        read: clipboardReadText,
      }).catch(() => {});
    });

    // Copy-on-select (PuTTY-style): releasing a LEFT-button drag that left a
    // selection copies it to the clipboard (the highlight is kept — no clear).
    // Combined with macOptionClickForcesSelection (terminalOptions.ts) this makes
    // ⌥Option+drag on macOS / Shift+drag on Windows a one-gesture copy even while
    // tmux has mouse tracking on. Bound once on the STABLE container, reads
    // `this.term` late-bound so it survives a resurrection; fire-and-forget with
    // the same rejection-swallow rationale as the contextmenu handler above.
    container.addEventListener("mouseup", (e) => {
      if (e.button !== 0) return;
      void handleSelectionCopy(this.term, { write: clipboardWriteText }).catch(() => {});
    });

    // Keep the PTY size in lockstep with the container (drives window_change).
    // References `this.fit` late-bound, so it follows a resurrected terminal.
    this.observer = new ResizeObserver(() => {
      if (!this.closed && this.container.clientWidth > 0 && this.container.clientHeight > 0) {
        this.fit.fit();
        this.repaintAfterFit();
      }
    });
    this.observer.observe(container);

    // A devicePixelRatio change (window moved to a different-DPI display, OS
    // zoom) leaves the glyph texture atlas rasterized at the OLD ratio — glyphs
    // render scaled/blurry until it is rebuilt. Refit: fit + clearTextureAtlas
    // + full refresh (repaintAfterFit).
    this.disposeDprWatch = watchDpr(() => this.refit());

    this.watchdog = window.setInterval(() => this.watchdogTick(), RENDER_WATCHDOG_PERIOD_MS);
  }

  /** Build (or REBUILD) the xterm terminal + addons + event wiring into the
   *  container. Called from the constructor and from `resurrectTerminal`. Only
   *  term-scoped state lives here; container-scoped wiring (mousedown, observer,
   *  dpr watch, watchdog) is set up once in the constructor and survives a
   *  rebuild because it references `this.*` late-bound. */
  private buildTerminal(): void {
    const term = new Terminal(
      // Preserve a user font override across a rebuild (setFontFamily mirrors the
      // resolved stack onto the container dataset). Options (incl. the tmux
      // drag-selection override) come from the pure builder so they are re-applied
      // on every resurrection and unit-tested — see terminalOptions.ts.
      buildTerminalOptions(
        this.container.dataset.terminalFont || FONT_STACK_DEFAULT,
        this.fontSize,
      ),
    );
    this.term = term;

    this.fit = new FitAddon();
    term.loadAddon(this.fit);
    term.open(this.container);

    // GPU rendering with a graceful DOM fallback (plan W0 AC2). On a GPU-context
    // loss we permanently switch to the DOM renderer (recoverFromWebglLoss).
    this.webgl = null;
    this.webglLost = false;
    try {
      const webgl = new WebglAddon();
      // The addon's onContextLoss is gated 3s behind a restore timeout, so it is
      // too slow for the user-visible INSTANT black on a bottom-of-screen redraw.
      // Hook it as the fallback path; the raw `webglcontextlost` listener below is
      // the instant path. Both funnel through one idempotent recovery.
      webgl.onContextLoss(() => this.recoverFromWebglLoss("addon onContextLoss (3s)"));
      term.loadAddon(webgl);
      this.webgl = webgl;
      // INSTANT recovery: the GPU surface blanks the moment `webglcontextlost`
      // fires (the addon only reacts 3s later). Recover on the raw canvas event so
      // a redraw that loses the context doesn't leave a frozen black pane. Attach
      // one frame later (the WebGL canvas exists after the first paint) and defer
      // the recovery another frame so we never dispose the addon mid-event-dispatch.
      requestAnimationFrame(() => {
        // Bail if the pane closed OR a resurrection already swapped in a newer
        // terminal — this stale rAF would otherwise attach a redundant listener.
        if (this.closed || this.term !== term) return;
        this.container
          .querySelectorAll<HTMLCanvasElement>(".xterm-screen canvas")
          .forEach((canvas) =>
            canvas.addEventListener(
              "webglcontextlost",
              () =>
                requestAnimationFrame(() =>
                  this.recoverFromWebglLoss("raw webglcontextlost (instant)"),
                ),
              { passive: true },
            ),
          );
      });
    } catch (err) {
      console.warn("WebGL renderer unavailable; falling back to DOM:", err);
    }

    this.fit.fit();

    // Work around the production-only xterm DECRQM crash (see decrqm.ts): answer
    // mode queries ourselves and RETURN TRUE so xterm's minify-broken built-in
    // requestMode never runs — removing the parser throw that wedged the queue on
    // every SSH vim launch. Re-registered per buildTerminal (fresh parser).
    const replyDecrqm = (params: (number | number[])[], ansi: boolean): boolean => {
      this.writeBytes(new TextEncoder().encode(decrqmReply(decrqmMode(params), ansi)));
      return true;
    };
    term.parser.registerCsiHandler(DECRQM_ANSI, (p) => replyDecrqm(p, true));
    term.parser.registerCsiHandler(DECRQM_DEC, (p) => replyDecrqm(p, false));

    // Input: UTF-8 keystrokes.
    term.onData((data) => {
      this.writeBytes(new TextEncoder().encode(data));
    });

    // Binary input (mouse reports, some paste modes) is latin1/8-bit — do NOT
    // re-encode as UTF-8 (plan finding m3).
    term.onBinary((data) => {
      const bytes = new Uint8Array(data.length);
      for (let i = 0; i < data.length; i++) {
        bytes[i] = data.charCodeAt(i) & 0xff;
      }
      this.writeBytes(bytes);
    });

    term.onResize(({ cols, rows }) => {
      if (this.backendId !== null) {
        void invoke("resize", { id: this.backendId, cols, rows }).catch(() => {});
      }
    });

    // Watchdog liveness signals. onRender = the frame painted; onWriteParsed =
    // the WriteBuffer drained (the PARSER-liveness signal, the key one for the
    // freeze). Both are core events, so they fire on either renderer.
    term.onRender(() => {
      this.lastRenderAt = Date.now();
    });
    term.onWriteParsed(() => {
      this.lastParsedAt = Date.now();
    });

    term.textarea?.addEventListener("focus", () => this.onRequestFocus(this.sessionId));
  }

  /** Watchdog tick (every RENDER_WATCHDOG_PERIOD_MS). Two independent probes,
   *  ordered PARSER-first because a parser wedge also stalls rendering (and a
   *  renderer swap can't fix a stuck buffer): */
  private watchdogTick(): void {
    if (this.closed) return;
    // Hidden panes legitimately skip renders; a background tab throttles rAF.
    if (document.hidden || this.container.offsetParent === null) return;
    const now = Date.now();

    // PARSER wedge — independent of the renderer. Writes are arriving but the
    // WriteBuffer stopped draining (onWriteParsed went silent): rebuild the
    // terminal. Skipped once we've given up (repeated wedges).
    if (
      !this.parserRecoveryGaveUp &&
      this.lastWriteAt - this.lastParsedAt > PARSER_STALL_MS &&
      now - this.lastWriteAt < RECENT_WRITE_MS
    ) {
      this.resurrectTerminal("parser wedge: writes without onWriteParsed");
      return;
    }

    // RENDER wedge — only while WebGL is live. The GPU pipeline can die without
    // dispatching webglcontextlost; poll the context, and treat writes-without-
    // renders as a stall. Both funnel into the proven DOM-renderer fallback.
    if (this.webgl === null || this.webglLost) return;
    const canvas = this.container.querySelector<HTMLCanvasElement>(".xterm-screen canvas");
    const gl = canvas ? (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) : null;
    if (gl && gl.isContextLost()) {
      this.recoverFromWebglLoss("render watchdog: isContextLost with no event");
      return;
    }
    // The writes-without-renders heuristic must NOT run once parser recovery has
    // given up: a wedged parser produces exactly that signature, and a spurious
    // webgl→DOM switch would stamp a misleading `webglLost:true` on the forensic
    // dump (the whole point of this path is a clean upstream root-cause). The
    // isContextLost poll above stays unconditional — that's a real GPU signal.
    if (
      !this.parserRecoveryGaveUp &&
      this.lastWriteAt - this.lastRenderAt > RENDER_STALL_MS &&
      now - this.lastWriteAt < RECENT_WRITE_MS
    ) {
      this.recoverFromWebglLoss("render watchdog: writes without renders");
    }
  }

  /**
   * Recover from a wedged parser by REBUILDING the xterm terminal in place. The
   * WriteBuffer has a poison chunk at its head that re-throws on every drain, so
   * only a fresh Terminal recovers (see PARSER_STALL_MS). The backend session,
   * container, observers, watchdog, and pinned ToDos all survive. We do NOT
   * replay the historical bytes — they contain the poison — so instead we nudge
   * the remote to redraw onto the fresh screen with a resize wobble (two
   * SIGWINCHs), which a full-screen app repaints in response to.
   */
  private resurrectTerminal(reason: string): void {
    if (this.closed || this.resurrecting) return;

    // Anti-loop: bound rebuilds within a window. A server re-sending a poison
    // sequence (e.g. a vim redraw) would otherwise wedge the fresh terminal
    // again and again.
    const now = Date.now();
    this.resurrectTimes = this.resurrectTimes.filter((t) => now - t < RESURRECT_WINDOW_MS);
    if (this.resurrectTimes.length >= RESURRECT_MAX) {
      this.parserRecoveryGaveUp = true;
      this.showNotice(
        "Terminal wedged repeatedly — click the ⇅ status bar to copy diagnostics.",
      );
      return;
    }
    this.resurrectTimes.push(now);
    this.resurrections += 1;
    this.resurrecting = true;
    console.warn(
      `[pane ${this.sessionId}] resurrecting terminal (${reason}); count=${this.resurrections}`,
    );

    // `finally` so a throw in buildTerminal/refit (e.g. term.open on a detached
    // container) can't latch `resurrecting` and permanently block recovery.
    try {
      // Tear down ONLY the wedged terminal + its GPU addon; keep everything else.
      try {
        this.webgl?.dispose();
      } catch {
        /* addon may already be gone after a webgl loss */
      }
      this.webgl = null;
      try {
        this.term.dispose();
      } catch {
        /* best effort */
      }
      // Remove xterm's own DOM the disposed term may have left; preserve OUR
      // overlays (pin strip, reconnect banner).
      this.container.querySelectorAll(".xterm").forEach((n) => n.remove());

      this.buildTerminal();

      // Reset liveness timers so the fresh terminal isn't immediately re-flagged
      // (lastWriteAt = 0 keeps the RECENT_WRITE gate shut until real output flows).
      this.lastParsedAt = now;
      this.lastRenderAt = now;
      this.lastWriteAt = 0;

      this.refit();
      this.renderPins();

      // Nudge the remote to redraw: a full-screen (alt-screen) app repaints on a
      // real terminal event, so wobble the PTY size (rows-1 → rows) to emit
      // SIGWINCH twice and redraw at the correct final size onto the fresh
      // screen. A NORMAL-buffer wedge (plain shell) has no such trigger — that
      // pane stays blank (scrollback lost) until the next output; still strictly
      // better than a permanent freeze, and the field case is alt-screen.
      if (this.backendId !== null && this.term.rows > 1) {
        const id = this.backendId;
        const cols = this.term.cols;
        const rows = this.term.rows;
        void invoke("resize", { id, cols, rows: rows - 1 }).catch(() => {});
        void invoke("resize", { id, cols, rows }).catch(() => {});
      }
    } finally {
      this.resurrecting = false;
    }
  }

  /** After a fit, the WebGL texture atlas can desync (xterm renders black cells
   *  at the bottom of the screen). Rebuild the atlas (only while WebGL is live)
   *  and mark all rows dirty so the next frame repaints cleanly. */
  private repaintAfterFit(): void {
    if (this.webgl && !this.webglLost) {
      this.webgl.clearTextureAtlas();
    }
    this.term.refresh(0, this.term.rows - 1);
  }

  /** Recover from a WebGL GPU-context loss EXACTLY ONCE — whichever of the raw
   *  `webglcontextlost` event (instant) or the addon's onContextLoss (~3s later)
   *  fires first. Dispose the addon so xterm reinstalls the built-in DOM renderer,
   *  then force a repaint so the live buffer paints instead of a dead-black canvas.
   *  We do NOT re-acquire WebGL: the same GPU pressure re-loses it (VS Code
   *  precedent), so the pane stays on the DOM renderer. `label` distinguishes the
   *  triggering path in the log so an on-device report is unambiguous. */
  private recoverFromWebglLoss(label: string): void {
    // Idempotent: the raw event fires first, onContextLoss ~3s later. The `closed`
    // check also short-circuits if the pane was disposed between the loss event and
    // this deferred (rAF) call, so we never refit/refresh a disposed terminal.
    if (this.closed || this.webglLost) return;
    this.webglLost = true;
    console.warn(`[pane ${this.sessionId}] WebGL lost (${label}); switching to DOM renderer`);
    const addon = this.webgl;
    this.webgl = null;
    addon?.dispose(); // reinstalls the DOM renderer + clears the addon's 3s timer; idempotent
    this.refit(); // re-fit + repaint (repaintAfterFit skips clearTextureAtlas now webgl is null)
    // Fallback repaint in case refit() short-circuits on a 0-size container.
    this.term.refresh(0, this.term.rows - 1);
  }

  /** Spawn the backend session and begin streaming. Call once after construction.
   *  A spawn failure (bad ssh creds, backend error) is surfaced inline in the
   *  pane rather than rejecting — the workstation never sees a crash. */
  async start(): Promise<void> {
    try {
      await this.spawn();
    } catch (err) {
      this.closed = true;
      const msg = String(err);
      this.term.write(`\r\n\x1b[91m[failed to start session: ${msg}]\x1b[0m\r\n`);
      this.showReconnectBanner();
    }
  }

  private async spawn(): Promise<void> {
    this.clearReconnectBanner();
    // Without the Tauri backend (e.g. a plain `vite` browser preview) there is
    // no session to spawn: show an inline notice instead of crashing the shell.
    if (!isTauriAvailable()) {
      this.closed = true;
      this.showNotice("Terminal backend unavailable (run inside the desktop app).");
      return;
    }
    this.closed = false;
    if (this.channel === null) {
      this.channel = new Channel<SessionEvent>();
      this.channel.onmessage = (msg) => this.handleEvent(msg);
    }
    const id = await invoke<number>("spawn", {
      config: { cols: this.term.cols, rows: this.term.rows, ...this.spawnConfig },
      onEvent: this.channel,
    });
    this.backendId = id;
    // A fresh session (initial spawn OR reconnect) re-arms parser recovery: the
    // give-up latch and the rebuild-rate window are per-session, so a new
    // connection that fixed the underlying cause isn't left unprotected.
    this.parserRecoveryGaveUp = false;
    this.resurrectTimes = [];

    // Authoritative connect-time resync: the remote PTY was created at the size
    // xterm reported when `spawn()` was called, but that size may be wrong — the
    // constructor's `fit.fit()` ran before the layout sized this pane's
    // container (`.pane` is `position: absolute` with no dimensions until
    // `relayout()`/`placeEl()` runs), so xterm fell back to its default
    // geometry. The corrective `onResize` either never fires (post-layout size
    // equals the default) or fires while `backendId` is still null (before this
    // await resolves) and is dropped by the onResize guard. Re-fit to the now
    // sized container and push the true size UNCONDITIONALLY so the remote PTY
    // matches the displayed terminal from the first prompt — otherwise line
    // wrapping happens at the wrong column and cursor/echo desync, which the
    // user sees as "input not entered correctly + weird newlines".
    if (this.container.clientWidth > 0 && this.container.clientHeight > 0) {
      this.fit.fit();
    }
    void invoke("resize", { id, cols: this.term.cols, rows: this.term.rows }).catch(() => {});
  }

  private writeBytes(bytes: Uint8Array): void {
    if (this.backendId === null) return;
    const id = this.backendId;
    this.bytesInCount += bytes.length; // counted at the attempt: "the UI sent this"
    invoke("write", { id, data: Array.from(bytes) }).catch((err) => {
      // A silently-dropped keystroke is undebuggable from the UI ("input feels
      // dead" with zero evidence). Surface the failure — unless the pane
      // already moved on (closed / reconnected under a new backend id).
      if (!this.closed && this.backendId === id) {
        this.writeErrorCount += 1;
        console.error("session write failed:", err);
        this.showNotice(`input not delivered: ${err}`);
      }
    });
  }

  /** Cumulative I/O counters (bytes typed → backend, bytes rendered ← backend,
   *  failed write attempts). Read by the status bar for the focused pane. */
  get ioStats(): { input: number; output: number; writeErrors: number } {
    return {
      input: this.bytesInCount,
      output: this.bytesOutCount,
      writeErrors: this.writeErrorCount,
    };
  }

  /** Viewport cursor position — the status bar shows it as a BUFFER-liveness
   *  signal: if it moves while the screen looks frozen, the parser is fine and
   *  the failure is pure rendering. */
  get cursorPos(): { row: number; col: number } {
    const b = this.term.buffer.active;
    return { row: b.cursorY, col: b.cursorX };
  }

  /** Keep the tail of raw received output for the diagnostic dump. */
  private rememberOutput(bytes: Uint8Array): void {
    this.outChunks.push(bytes);
    this.outChunksBytes += bytes.length;
    while (this.outChunksBytes > OUT_RING_CAP && this.outChunks.length > 1) {
      this.outChunksBytes -= this.outChunks.shift()!.length;
    }
  }

  /** One-shot forensic snapshot: counters, cursor/buffer state, renderer +
   *  parser state, recent uncaught errors (the parser throw that wedges the
   *  WriteBuffer lands here), and the base64 tail of the RAW bytes the backend
   *  delivered — the exact stream that produced whatever the pane shows. */
  diagnosticDump(): string {
    const merged = new Uint8Array(this.outChunksBytes);
    let off = 0;
    for (const c of this.outChunks) {
      merged.set(c, off);
      off += c.length;
    }
    let bin = "";
    for (const byte of merged) bin += String.fromCharCode(byte);
    const b = this.term.buffer.active;
    const now = Date.now();
    return JSON.stringify({
      kind: this.spawnConfig.kind ?? "local",
      cols: this.term.cols,
      rows: this.term.rows,
      io: this.ioStats,
      cursor: { x: b.cursorX, y: b.cursorY, baseY: b.baseY },
      buffer: this.term.buffer.active === this.term.buffer.alternate ? "alternate" : "normal",
      webgl: this.webgl !== null,
      webglLost: this.webglLost,
      resurrections: this.resurrections,
      parserRecoveryGaveUp: this.parserRecoveryGaveUp,
      msSinceLastWrite: this.lastWriteAt ? now - this.lastWriteAt : null,
      msSinceLastRender: this.lastRenderAt ? now - this.lastRenderAt : null,
      msSinceLastParsed: this.lastParsedAt ? now - this.lastParsedAt : null,
      fontFamily: this.term.options.fontFamily,
      recentErrors: recentGlobalErrors(),
      tailBase64: btoa(bin),
    });
  }

  /** Force a full repaint: re-fit, rebuild the glyph atlas, refresh every row.
   *  A field probe (and workaround) for silent renderer wedges. */
  forceRepaint(): void {
    this.refit();
  }

  /** Public input sink for the router's dispatch (e.g. a ToDo paste). */
  send(bytes: Uint8Array): void {
    this.writeBytes(bytes);
  }

  /** Type `text` into the live session at the prompt WITHOUT a trailing newline —
   *  a dropped ToDo is inserted, never auto-run (the chosen type-only behavior).
   *  Returns false when there is no live backend yet (closed / still spawning), so
   *  the caller can show a "not ready" hint instead of implying success. */
  insertText(text: string): boolean {
    if (this.backendId === null) return false;
    this.writeBytes(new TextEncoder().encode(insertTextForTodo(text)));
    return true;
  }

  /** Pin a dropped ToDo to the top of this pane. The pin is PERSISTENT — it stays
   *  until the ToDo is marked done or deleted in the sidebar (which calls
   *  `unpinTodo`). Re-dropping the same ToDo id just moves it to the newest slot
   *  (no duplicate). */
  pinTodo(id: string, text: string): void {
    this.pinnedTodos.delete(id); // re-insert so a re-drop reorders to newest
    this.pinnedTodos.set(id, text);
    this.renderPins();
  }

  /** Remove a pinned ToDo by id — called when it is completed/deleted in the list. */
  unpinTodo(id: string): void {
    if (this.pinnedTodos.delete(id)) this.renderPins();
  }

  /** Rebuild the pinned-ToDo strip overlay at the top of the pane (removed when
   *  empty). pointer-events stay off so it never blocks the terminal. */
  private renderPins(): void {
    if (this.pinnedTodos.size === 0) {
      this.pinStrip?.remove();
      this.pinStrip = null;
      return;
    }
    if (!this.pinStrip) {
      this.pinStrip = document.createElement("div");
      this.pinStrip.className = "pane-pins";
      this.container.appendChild(this.pinStrip);
    }
    this.pinStrip.replaceChildren();
    for (const text of this.pinnedTodos.values()) {
      const chip = document.createElement("span");
      chip.className = "pane-pin-chip";
      chip.textContent = `▸ ${text}`;
      chip.title = text;
      this.pinStrip.appendChild(chip);
    }
  }

  private handleEvent(msg: SessionEvent): void {
    if (msg.kind === "output") {
      const bytes = base64ToBytes(msg.data);
      this.bytesOutCount += bytes.length;
      this.lastWriteAt = Date.now();
      this.rememberOutput(bytes);
      this.term.write(bytes);
    } else if (msg.kind === "closed") {
      this.closed = true;
      this.backendId = null;
      const suffix = msg.data.error ? `: ${msg.data.error}` : "";
      this.term.write(`\r\n\x1b[90m[session closed${suffix}]\x1b[0m\r\n`);
      this.showReconnectBanner();
    }
  }

  /** Re-attaches by re-spawning with the SAME ssh params + tmux_id (plan W4). */
  private async reconnect(): Promise<void> {
    try {
      await this.spawn();
      this.clearReconnectBanner();
      this.term.focus();
    } catch (err) {
      const msg = String(err);
      if (Pane.isPermanentReconnectError(msg)) {
        // A permanent failure on re-attempt (the host key CHANGED — a possible
        // MITM — or auth was rejected) must NOT loop a Reconnect button. The russh
        // layer already hard-rejects the re-connect; surface a non-actionable
        // security notice so the user investigates rather than retrying blindly (W4).
        this.term.write(`\r\n\x1b[91m[cannot reconnect: ${msg}]\x1b[0m\r\n`);
        this.showNotice(`Cannot reconnect: ${msg}`);
      } else {
        this.term.write(`\r\n\x1b[91m[reconnect failed: ${msg}]\x1b[0m\r\n`);
        this.showReconnectBanner();
      }
    }
  }

  /** Heuristic: does a reconnect error indicate a PERMANENT/security failure
   *  (host-key change, auth rejection) vs a transient transport drop? This only
   *  drives the UX affordance — the russh crypto layer is the real gate (W4). */
  private static isPermanentReconnectError(err: string): boolean {
    const e = err.toLowerCase();
    return (
      e.includes("host key") ||
      e.includes("host-key") ||
      e.includes("hostkey") ||
      e.includes("unknown key") ||
      e.includes("unknownkey") ||
      e.includes("mismatch") ||
      e.includes("auth") ||
      e.includes("denied") ||
      e.includes("permission")
    );
  }

  private showReconnectBanner(): void {
    if (this.reconnectBanner) return;
    const banner = document.createElement("div");
    banner.className = "reconnect-banner";
    const label = document.createElement("span");
    label.textContent = "Session closed.";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Reconnect";
    button.addEventListener("click", () => {
      void this.reconnect();
    });
    banner.append(label, button);
    this.container.appendChild(banner);
    this.reconnectBanner = banner;
  }

  /** A non-actionable banner (message only, no Reconnect button) — used for a
   *  permanent reconnect failure so the user isn't invited to retry blindly (W4). */
  private showNotice(text: string): void {
    this.clearReconnectBanner();
    const banner = document.createElement("div");
    banner.className = "reconnect-banner";
    const label = document.createElement("span");
    label.textContent = text;
    banner.append(label);
    this.container.appendChild(banner);
    this.reconnectBanner = banner;
  }

  private clearReconnectBanner(): void {
    if (this.reconnectBanner) {
      this.reconnectBanner.remove();
      this.reconnectBanner = null;
    }
  }

  /** Re-fit to the current container size (call after the layout moves us). */
  refit(): void {
    if (!this.closed && this.container.clientWidth > 0 && this.container.clientHeight > 0) {
      this.fit.fit();
      this.repaintAfterFit();
    }
  }

  focus(): void {
    this.term.focus();
  }

  /** The spawn config this pane was created with (read-only). Lets the file
   *  panel discover whether the focused pane is an ssh session + its params. */
  get config(): SpawnConfig {
    return this.spawnConfig;
  }

  setFontSize(size: number): void {
    const clamped = Math.min(Math.max(Math.round(size), FONT_MIN), FONT_MAX);
    if (clamped === this.fontSize) return;
    this.fontSize = clamped;
    this.term.options.fontSize = clamped;
    this.refit();
  }

  /** Apply a terminal font-family override (null = the default stack). The
   *  family is prepended to FONT_STACK_DEFAULT (kept as fallback), then the
   *  pane re-measures and rebuilds the glyph atlas via refit() — a family
   *  change invalidates both the cell metrics and the rasterized glyphs. */
  setFontFamily(family: string | null): void {
    const trimmed = (family ?? "").trim().replace(/['"]/g, "");
    const stack =
      trimmed && trimmed !== "D2Coding"
        ? `'${trimmed}', ${FONT_STACK_DEFAULT}`
        : FONT_STACK_DEFAULT;
    // xterm draws glyphs on canvas, so the active font is otherwise invisible
    // in the DOM — mirror it as a data attribute (inspectable in devtools, and
    // the source of truth a resurrected terminal reads back).
    this.container.dataset.terminalFont = stack;
    if (this.term.options.fontFamily === stack) return;
    this.term.options.fontFamily = stack;
    this.refit();
  }

  get currentFontSize(): number {
    return this.fontSize;
  }

  /** Tear down xterm + observer + backend session.
   *
   *  `reap` distinguishes the two teardown intents behind detach-on-quit,
   *  kill-on-close (Architecture §4.10): an EXPLICIT close (X / "Close pane" /
   *  project delete) passes `{ reap: true }` to also DESTROY the server-side
   *  tmux session, so persisted sessions don't pile up; a quit / project switch
   *  / transport drop just closes the channel, which DETACHES tmux (the remote
   *  session stays alive to re-attach). A no-op for non-persistent / local panes
   *  (`reapParamsFor` returns null). Best-effort — a reap never throws and never
   *  blocks the teardown. */
  dispose(opts: { reap?: boolean } = {}): void {
    this.closed = true; // unify the inactive flag so any deferred refit/recover no-ops
    this.observer.disconnect();
    this.disposeDprWatch?.();
    this.disposeDprWatch = null;
    if (this.watchdog !== null) {
      window.clearInterval(this.watchdog);
      this.watchdog = null;
    }
    errorWedgeChecks.delete(this.checkWedgeAfterError);
    if (opts.reap) {
      const params = reapParamsFor(this.spawnConfig);
      if (params) void invoke("reap_session", { params }).catch(() => {});
    }
    if (this.backendId !== null) {
      void invoke("close", { id: this.backendId }).catch(() => {});
      this.backendId = null;
    }
    this.clearReconnectBanner();
    this.pinnedTodos.clear();
    this.pinStrip?.remove();
    this.pinStrip = null;
    // Dispose the GPU addon before the terminal (null after a context loss, so
    // this is a no-op then — no double-dispose).
    this.webgl?.dispose();
    this.webgl = null;
    this.term.dispose();
  }
}

/** Invoke `cb` whenever the devicePixelRatio changes (display move / OS zoom).
 *  `matchMedia("(resolution: Xdppx)")` fires exactly once when the DPR leaves X,
 *  so the subscription re-arms against the NEW ratio after every hit. Returns an
 *  unsubscribe. */
function watchDpr(cb: () => void): () => void {
  let mql: MediaQueryList | null = null;
  let disposed = false;
  const onChange = (): void => {
    if (disposed) return;
    cb();
    arm();
  };
  const arm = (): void => {
    mql = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mql.addEventListener("change", onChange, { once: true });
  };
  arm();
  return () => {
    disposed = true;
    mql?.removeEventListener("change", onChange);
  };
}

// ── Global uncaught-error capture (parser-throw forensics) ────────────────────
// xterm 6.0's WriteBuffer runs the parser from a `setTimeout`/microtask, so a
// synchronous throw in a parse handler surfaces as an UNCAUGHT window error —
// not something a try/catch around `term.write()` can see. We keep a small ring
// of recent uncaught errors so the diagnostic dump carries the actual throw
// (message + stack) that wedged the buffer, turning a field freeze into a
// root-causable report. The ring is app-wide (one module singleton), so a
// pane's dump may include an error triggered by another pane — acceptable for
// forensics, but read `recentErrors` with that in mind.

interface CapturedError {
  at: number;
  message: string;
  stack?: string;
}

const GLOBAL_ERRORS: CapturedError[] = [];
const GLOBAL_ERR_CAP = 8;
const STACK_CAP = 2000;
let errorCaptureInstalled = false;

/** Panes register a post-error wedge check here. An uncaught parser throw is the
 *  fastest possible signal that the WriteBuffer just wedged, so recovery keys off
 *  it (confirmed after ERROR_WEDGE_CONFIRM_MS) rather than the ~2s poll. */
const errorWedgeChecks = new Set<() => void>();

function scheduleWedgeChecks(): void {
  setTimeout(() => {
    for (const cb of errorWedgeChecks) {
      try {
        cb();
      } catch {
        /* a wedge check must never break the error path */
      }
    }
  }, ERROR_WEDGE_CONFIRM_MS);
}

function installGlobalErrorCapture(): void {
  if (errorCaptureInstalled || typeof window === "undefined") return;
  errorCaptureInstalled = true;
  const push = (message: string, stack?: string): void => {
    GLOBAL_ERRORS.push({ at: Date.now(), message, stack: stack?.slice(0, STACK_CAP) });
    while (GLOBAL_ERRORS.length > GLOBAL_ERR_CAP) GLOBAL_ERRORS.shift();
  };
  window.addEventListener("error", (e: ErrorEvent) => {
    push(String(e.message || e.error || "error"), e.error?.stack);
    scheduleWedgeChecks();
  });
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const r = e.reason as { message?: string; stack?: string } | undefined;
    push(`unhandledrejection: ${String(r?.message ?? r)}`, r?.stack);
    scheduleWedgeChecks();
  });
}

/** The recent uncaught-error ring (newest last), for the diagnostic dump. */
function recentGlobalErrors(): CapturedError[] {
  return GLOBAL_ERRORS.slice();
}
