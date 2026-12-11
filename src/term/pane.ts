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
import { installClipboardMenu } from "./contextMenu";
import { TerminalClipboard, clipboardMessage, type ClipboardResult } from "./clipboard";
import { openCopyTextDialog } from "../ui/copyTextDialog";
import { hasVisibleDialog } from "../ui/dialogVisibility";
import { ImeTrace } from "./imeTrace";
import { shouldDetachWebgl } from "./webglPolicy";
import { shouldDeferRebuild } from "./rebuildDefer";
import { buildTerminalOptions } from "./terminalOptions";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { detectWindowsBuild, windowsPtyFor, type ClientHintsSource } from "./windowsPty";
import { FindBar } from "./findBar";
import { cellRange, findPathLinks, parseCwdOsc, rowText, type CellInfo, type PathMatch } from "./fileLinks";
import { Osc99Assembler, parseOsc777, parseOsc9, type AttentionSignal } from "./attention";
import { DECRQM_ANSI, DECRQM_DEC, decrqmMode, decrqmReply } from "./decrqm";
import { reapParamsFor } from "./persistence";
import { blocksMobileGesture, MobileKeyState, type MobileModifier, type MobileModifiers } from "./mobileKeys";
import { PaneLifecycle, type PaneLifecycleState } from "./lifecycle";
import { installImeCommit } from "./imeCommit";

/** Mirrors the Rust `SessionEvent` (serde tag = "kind", content = "data"). */
export type SessionEvent =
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

export interface PaneBackend {
  spawn: (
    config: SpawnConfig & { cols: number; rows: number },
    onEvent: (event: SessionEvent) => void,
  ) => Promise<number>;
  close: (id: number) => Promise<void>;
  reap: (params: NonNullable<ReturnType<typeof reapParamsFor>>) => Promise<void>;
}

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
// The IME-deferral bound (COMPOSITION_DEFER_MAX_MS) and its policy live in
// `rebuildDefer.ts`, where they are pure and unit-tested.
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

/** Construction-time options. `webglEnabled` must be passed here rather than
 *  applied afterwards — see the constructor for why a post-hoc toggle causes GPU
 *  context churn on every launch and split. */
export interface PaneOptions {
  webglEnabled?: boolean;
  backend?: PaneBackend;
}

/** Callbacks the layout supplies so a pane can report focus + lifecycle. */
export interface PaneCallbacks {
  /** Called on user interaction (click / keystroke) so the layout focuses us. */
  onRequestFocus: (sessionId: string) => void;
  onStateChange?: (sessionId: string, state: PaneLifecycleState) => void;
  onCloseDelayed?: (sessionId: string) => void;
  isActive?: () => boolean;
  /** A program in this pane asked for the person (OSC 9/777/99 notification or
   *  BEL). The layout decides whether that marks the pane (see attention.ts). */
  onAttention?: (sessionId: string, signal: AttentionSignal) => void;
  /** Ctrl/Cmd+click on a file path printed in this pane (see fileLinks.ts). */
  onOpenPath?: (sessionId: string, match: PathMatch) => void;
}

const LINK_HINT = /Mac|iPhone|iPad/.test(navigator.platform)
  ? "⌘+click to open in Files"
  : "Ctrl+click to open in Files";

/**
 * A live terminal pane. Created ONCE per frontend session id; the layout moves
 * its `container` element around the DOM and resizes it, but never recreates it.
 * The xterm `Terminal` inside CAN be rebuilt in place (resurrectTerminal) to
 * recover from a wedged parser — the container, backend session, and observers
 * are stable across that.
 */
export class Pane {
  private readonly mobileKeys = new MobileKeyState();
  private mobileCompositionEndedAt = Number.NEGATIVE_INFINITY;
  readonly sessionId: string;
  readonly container: HTMLElement;
  /** The xterm terminal. NOT readonly: `resurrectTerminal` swaps in a fresh one
   *  to recover from a wedged WriteBuffer. */
  private term!: Terminal;
  private fit!: FitAddon;
  private readonly spawnConfig: SpawnConfig;
  private readonly observer: ResizeObserver;
  private readonly onRequestFocus: (sessionId: string) => void;
  private readonly onAttention: ((sessionId: string, signal: AttentionSignal) => void) | undefined;
  /** Joins chunked kitty notifications; lives on the pane so a rebuild keeps it. */
  private readonly osc99 = new Osc99Assembler();
  private readonly onOpenPath: ((sessionId: string, match: PathMatch) => void) | undefined;
  /** The working folder the shell last reported (OSC 7 / OSC 9;9), if any. */
  private reportedCwd: string | null = null;
  /** Rebuilt with the terminal (buildTerminal); the bar is created on first use. */
  private search!: SearchAddon;
  private findBar: FindBar | null = null;
  private readonly backend: PaneBackend;
  private readonly hasInjectedBackend: boolean;
  private readonly isActive: () => boolean;
  private readonly clipboard: TerminalClipboard;
  private clipboardEpoch = 0;
  private clipboardStatus: HTMLElement | null = null;
  private clipboardStatusTimer: number | null = null;
  private closeCopyDialog: (() => void) | null = null;

  private readonly lifecycle: PaneLifecycle;
  private fontSize: number = FONT_DEFAULT;
  private closed = false;
  /** The pane object was torn down (`dispose`) — the xterm Terminal is gone.
   *
   *  SEPARATE from `closed` on purpose. `dispose()` sets both (it deliberately
   *  unifies the inactive flag so every deferred refit/recover path no-ops), so
   *  `closed` alone conflates "the ssh session ended but the pane is still on
   *  screen showing scrollback" with "the pane no longer exists". Every existing
   *  consumer keeps reading `closed` and keeps its current behavior; this flag is
   *  read where those two states must be told apart: `detachWebgl` (a renderer
   *  swap must reach a disconnected pane that is still on screen, but never a
   *  disposed terminal), `recoverFromWebglLoss` (a disconnected pane must still
   *  escalate a context loss), and `refit()` + the ResizeObserver (a pane still
   *  on screen must still track its container's geometry). */
  private disposed = false;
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
  /** User/app preference for GPU rendering (`setWebglEnabled`). Independent of
   *  `webglLost`: a loss forces the DOM renderer regardless of this flag, and
   *  the app-wide latch (`webglPermanentlyDisabled`) outranks both. */
  private webglEnabled = true;
  /** Per-pane IME/keyboard/data trace. Declared HERE (not in `buildTerminal`)
   *  so it SURVIVES a resurrection — the whole point is to show that a
   *  resurrection happened mid-composition, which a per-terminal ring would
   *  erase at exactly the moment of interest. */
  private readonly imeTrace = new ImeTrace();
  /** A terminal rebuild requested while an IME composition was in flight,
   *  deferred until `compositionend` (see `resurrectTerminal`). Only the LATEST
   *  request is kept: a watchdog that still sees a wedge will just re-request.
   *  `counted` records which entry point asked, so the deferred run keeps the
   *  same rate-limiting semantics it would have had if it ran immediately. */
  private pendingRebuild: { reason: string; counted: boolean; at: number } | null = null;
  /** Unsubscribe for the devicePixelRatio watcher (null after dispose). */
  private disposeDprWatch: (() => void) | null = null;
  /** Unsubscribe for the window-level gesture-reset listeners (null after dispose). */
  private disposeGestureWatch: (() => void) | null = null;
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
  /** App-wide WebGL-loss escalation hook (module-level registry below). Arrow
   *  field = stable identity for add/delete, same pattern as
   *  `checkWedgeAfterError`. Applies the SAME policy as the user toggle: a pane
   *  whose session ended is still mounted and still painting, so skipping it
   *  would leave exactly the dead-black canvas this cascade exists to repaint
   *  (`shouldDetachWebgl`). */
  private readonly dropToDomRenderer = (label: string): void => {
    this.detachWebgl(label);
  };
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
    opts: PaneOptions = {},
  ) {
    this.sessionId = sessionId;
    this.container = container;
    this.spawnConfig = spawn;
    this.onRequestFocus = callbacks.onRequestFocus;
    this.onAttention = callbacks.onAttention;
    this.onOpenPath = callbacks.onOpenPath;
    this.hasInjectedBackend = opts.backend !== undefined;
    this.backend = opts.backend ?? {
      spawn: async (config, onEvent) => {
        const channel = new Channel<SessionEvent>();
        channel.onmessage = onEvent;
        return invoke<number>("spawn", { config, onEvent: channel });
      },
      close: (id) => invoke<void>("close", { id }),
      reap: (params) => invoke<void>("reap_session", { params }),
    };
    this.lifecycle = new PaneLifecycle({
      closeBackend: (id) => this.backend.close(id),
      reapBackend: async () => {
        const params = reapParamsFor(this.spawnConfig);
        if (params) await this.backend.reap(params);
      },
      onStateChange: (state) => {
        this.closed = state !== "connecting" && state !== "open";
        callbacks.onStateChange?.(this.sessionId, state);
      },
      onCloseDelayed: () => callbacks.onCloseDelayed?.(this.sessionId),
    });
    this.isActive = callbacks.isActive ?? (() => true);
    this.clipboard = new TerminalClipboard(
      { write: clipboardWriteText, read: clipboardReadText },
      () => {
        const term = this.term, backend = this.lifecycle.backendId;
        const epoch = this.clipboardEpoch;
        const focusOwner = document.activeElement;
        const isCurrent = () => !this.disposed && !this.closed && !this.isComposing &&
          this.isActive() && this.lifecycle.state === "open" && backend !== null &&
          this.lifecycle.backendId === backend && this.term === term &&
          this.clipboardEpoch === epoch &&
          (document.activeElement === focusOwner || document.activeElement === term.textarea) &&
          !hasVisibleDialog();
        return { isCurrent, paste: text => {
          this.resetMobileModifiers();
          term.paste(text);
          term.focus();
        } };
      },
    );
    // Set BEFORE buildTerminal: otherwise every pane attaches a WebGL context and
    // a post-construction `setWebglEnabled(false)` immediately destroys it. A user
    // who turned GPU rendering off BECAUSE the window blanks would then get one
    // acquire+destroy cycle per restored pane on every launch and every split —
    // exactly the GPU-context churn the escape hatch exists to avoid, during
    // initial layout, which is itself a candidate trigger.
    this.webglEnabled = opts.webglEnabled ?? true;

    installGlobalErrorCapture(); // captures the parser throw for the diagnostic dump
    errorWedgeChecks.add(this.checkWedgeAfterError); // fast recovery on the throw
    // A GPU context loss in ANY pane blanks the shared WebView2 surface, so every
    // pane has to leave WebGL — not just the one that noticed (see escalateWebglLoss).
    webglLossListeners.add(this.dropToDomRenderer);

    this.lastParsedAt = Date.now();
    this.buildTerminal();

    // Focus the pane on any interaction with its surface. The mousedown listener
    // is on the STABLE container (added once); the textarea listener is per-term
    // (re-added by buildTerminal, since the textarea is recreated).
    container.addEventListener("mousedown", () => this.onRequestFocus(this.sessionId));

    this.disposeGestureWatch = installClipboardMenu(container, {
      isActive: () => !this.disposed && this.isActive(),
      tracking: () => this.term.modes.mouseTrackingMode !== "none",
      focus: () => { this.onRequestFocus(this.sessionId); this.term.focus(); },
      copy: () => { void this.copySelection(true); },
      paste: () => { void this.pasteFromClipboard(); },
      nativePaste: text => { void this.pasteFromClipboard(text); },
      cancel: () => this.cancelPendingPaste(),
    });

    // Keep the PTY size in lockstep with the container (drives window_change).
    // References `this.fit` late-bound, so it follows a resurrected terminal.
    // `disposed`, not `closed` — same reasoning as `refit()`: a pane whose
    // session ended is still on screen and must still track its container.
    this.observer = new ResizeObserver(() => {
      if (!this.disposed && this.container.clientWidth > 0 && this.container.clientHeight > 0) {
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
    this.search = new SearchAddon();
    term.loadAddon(this.search);
    // Count cell widths the way the programs printing into this pane do. xterm's
    // built-in table is Unicode 6, where every emoji is ONE cell; ConPTY, tmux
    // and the agent CLIs lay them out as TWO. With the tables disagreeing, each
    // redraw of a line holding an emoji lands a cell short and the old text
    // stays on screen. Re-applied on every rebuild (fresh Terminal).
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    this.applyWindowsPty(term);
    this.search.onDidChangeResults(({ resultIndex, resultCount }) =>
      this.findBar?.showResults(resultIndex, resultCount),
    );
    term.open(this.container);
    // Commit IME syllables from `compositionend.data`, synchronously and in
    // order, instead of xterm's timer-based textarea diff, which drops Hangul
    // syllables under fast or busy input (see imeCommit.ts). Re-applied on every
    // rebuild because each Terminal owns a fresh CompositionHelper.
    if (!installImeCommit(term, term.textarea)) {
      console.warn(`[pane ${this.sessionId}] IME commit patch unavailable; using xterm default`);
    }

    // GPU rendering with a graceful DOM fallback (plan W0 AC2). On a GPU-context
    // loss we permanently switch to the DOM renderer (recoverFromWebglLoss).
    // Skipped entirely when the user turned GPU rendering off (setWebglEnabled)
    // or when the app-wide latch fired after repeated losses — otherwise every
    // resurrection would silently re-acquire a context we already decided to
    // stop using.
    this.webgl = null;
    this.webglLost = false;
    if (this.webglEnabled && !webglPermanentlyDisabled()) {
      this.attachWebgl(term);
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

    // Agent attention: terminal notifications and BEL. xterm has no handler of
    // its own for OSC 9/777/99, so consuming them changes nothing on screen.
    // Re-registered per buildTerminal (fresh parser).
    const raise = (signal: AttentionSignal | null): boolean => {
      if (signal) this.onAttention?.(this.sessionId, signal);
      return true;
    };
    term.parser.registerOscHandler(9, (data) => {
      const cwd = parseCwdOsc(9, data); // OSC 9;9 — Windows Terminal cwd
      if (cwd !== null) {
        this.reportedCwd = cwd;
        return true;
      }
      return raise(parseOsc9(data));
    });
    term.parser.registerOscHandler(7, (data) => {
      const cwd = parseCwdOsc(7, data);
      if (cwd !== null) this.reportedCwd = cwd;
      return true;
    });
    term.parser.registerOscHandler(777, (data) => raise(parseOsc777(data)));
    term.parser.registerOscHandler(99, (data) => raise(this.osc99.feed(data)));
    term.onBell(() => raise({ source: "bell", message: "" }));
    this.findBar?.refresh(); // a rebuild dropped the old highlights
    this.registerFileLinks(term);

    // Input: UTF-8 keystrokes. Traced so the dump shows what actually reached
    // the PTY next to the composition events that produced it — the only way to
    // tell "the syllable was never emitted" from "it was emitted twice".
    term.onData((data) => {
      const input = this.mobileKeys.transformInput(data, this.isComposing);
      this.notifyMobileModifiers();
      this.imeTrace.push("data", input);
      this.writeBytes(new TextEncoder().encode(input));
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
      if (this.lifecycle.backendId !== null) {
        void invoke("resize", { id: this.lifecycle.backendId, cols, rows }).catch(() => {});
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
    this.traceImeEvents(term);
  }

  /** Tell xterm when this pane runs behind Windows ConPTY (see windowsPty.ts).
   *  The host build is read once per app run and arrives asynchronously, so the
   *  first terminal built gets the hint a moment after it opens — before any
   *  resize that the hint governs. A no-op off Windows and for ssh panes. */
  private applyWindowsPty(term: Terminal): void {
    void windowsBuild.then((build) => {
      // A rebuild may have replaced `term` while the answer was in flight; the
      // replacement applied its own hint.
      if (this.disposed || this.term !== term) return;
      const hint = windowsPtyFor(this.spawnConfig.kind, build);
      if (hint) term.options.windowsPty = hint;
    });
  }

  /** Load the WebGL renderer onto `term`, with the two independent context-loss
   *  paths. Extracted from `buildTerminal` only so the "GPU rendering is off"
   *  branch there stays one line; the behavior is unchanged. */
  private attachWebgl(term: Terminal): void {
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
  }

  /** Record IME composition + raw keydown events into the per-pane trace ring.
   *
   *  `term.textarea` is RECREATED by every `buildTerminal`, so these listeners
   *  are re-attached per terminal while the ring itself (a Pane field) persists
   *  — that asymmetry is deliberate: it is precisely a rebuild landing between a
   *  `compositionstart` and its `compositionend` that we need the ring to show.
   *
   *  `compositionend` is also where a resurrection deferred by
   *  `resurrectTerminal` gets released (see `flushDeferredResurrect`). */
  private traceImeEvents(term: Terminal): void {
    const ta = term.textarea;
    if (!ta) return;
    ta.addEventListener("compositionstart", (e) => {
      this.cancelPendingPaste();
      this.resetMobileModifiers();
      this.imeTrace.push("compositionstart", (e as CompositionEvent).data ?? "");
    });
    ta.addEventListener("compositionupdate", (e) => {
      this.imeTrace.push("compositionupdate", (e as CompositionEvent).data ?? "");
    });
    ta.addEventListener("compositionend", (e) => {
      this.mobileCompositionEndedAt = e.timeStamp;
      this.imeTrace.push("compositionend", (e as CompositionEvent).data ?? "");
      this.flushDeferredResurrect();
    });
    // SAFETY VALVE. An IME can abandon a composition without ever emitting
    // `compositionend` — losing focus is the common way. Synthesize one so the
    // composing flag clears, any deferred rebuild is released, and (the
    // diagnostic win) the abandoned composition is VISIBLE in the ring rather
    // than looking like a composition that never ended.
    ta.addEventListener("blur", () => {
      this.cancelPendingPaste();
      this.resetMobileModifiers();
      if (!this.imeTrace.composing) return;
      this.imeTrace.push("compositionend", "<synthetic: textarea blurred>");
      this.flushDeferredResurrect();
    });
    ta.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) this.resetMobileModifiers();
      // `keyCode === 229` is the Windows IME's "the key belongs to the
      // composition" marker; `isComposing` is the standard flag. Both are
      // recorded verbatim because the suspected defect is an ORDERING one —
      // Enter arriving at the PTY before `compositionend` — which is only
      // visible by comparing these timestamps against the `data` entries.
      this.imeTrace.push(
        "keydown",
        `${e.key} code=${e.code} keyCode=${e.keyCode} isComposing=${e.isComposing}`,
      );
    });
  }

  /** True while an IME composition is in flight (Hangul/Kana/Pinyin mid-syllable).
   *  Callers use it to postpone anything that would destroy `term.textarea`. */
  get isComposing(): boolean {
    return this.imeTrace.composing;
  }

  get mobileModifiers(): MobileModifiers {
    return this.mobileKeys.modifiers;
  }

  blocksMobileGesture(timestamp: number): boolean {
    // Android may commit the IME immediately BEFORE dispatching pointerdown.
    // Remember that boundary so the same tap cannot also inject Esc/Ctrl into
    // the PTY after isComposing has already become false.
    return blocksMobileGesture(this.isComposing, timestamp - this.mobileCompositionEndedAt);
  }

  private notifyMobileModifiers(): void {
    this.container.dispatchEvent(new Event("mobile-modifiers", { bubbles: true }));
  }

  resetMobileModifiers(): void {
    this.mobileKeys.reset();
    this.notifyMobileModifiers();
  }

  toggleMobileModifier(modifier: MobileModifier): void {
    if (this.isComposing || this.lifecycle.backendId === null) return;
    this.mobileKeys.toggle(modifier);
    this.notifyMobileModifiers();
  }

  sendMobileKey(key: string): void {
    if (this.isComposing || this.lifecycle.backendId === null) return;
    // Consume before term.input emits onData: applying the sticky modifier in
    // both places would double-prefix Alt. input() keeps xterm's user-input
    // scroll behavior and the existing traced UTF-8 -> PTY sink in one path.
    const data = this.mobileKeys.consume(key, this.term.modes.applicationCursorKeysMode);
    this.notifyMobileModifiers();
    if (data !== null) this.term.input(data, true);
  }

  /**
   * Postpone a rebuild behind an in-flight IME composition, recording (or
   * keeping) the pending request. Returns true when the caller must return
   * without rebuilding.
   *
   * The policy — including the bound that stops a stuck composing flag from
   * disarming parser-wedge recovery forever — lives in the pure
   * `shouldDeferRebuild`. The age is measured from when the deferral CHAIN
   * began, so a watchdog re-requesting every couple of seconds cannot keep
   * resetting the clock.
   *
   * NOTE the deliberate narrowing: `refit()` and `clearTextureAtlas()` are NOT
   * deferred. They re-measure and repaint but never recreate the textarea, so
   * they cannot break a composition — deferring them would only delay legitimate
   * layout fixes (and the sidebar-collapse repaint path depends on them being
   * immediate).
   */
  private deferForComposition(reason: string, counted: boolean): boolean {
    const pendingSince = this.pendingRebuild?.at ?? null;
    if (
      !shouldDeferRebuild({ composing: this.isComposing, pendingSince, now: Date.now() })
    ) {
      return false;
    }
    // Keep the ORIGINAL chain start; only the reason/kind is refreshed.
    this.pendingRebuild = { reason, counted, at: pendingSince ?? Date.now() };
    return true;
  }

  /** Run a resurrection that was postponed because an IME composition was in
   *  flight. Deferred one macrotask past the `compositionend` listener: xterm's
   *  own CompositionHelper finalizes the syllable from a `setTimeout(0)` armed
   *  inside ITS compositionend handler (registered first, in `term.open`), so a
   *  synchronous rebuild here would dispose the terminal before the composed
   *  text was ever emitted — re-creating the exact bug this defers around. */
  private flushDeferredResurrect(): void {
    const pending = this.pendingRebuild;
    if (pending === null) return;
    this.pendingRebuild = null;
    setTimeout(() => {
      if (this.closed) return;
      const reason = `${pending.reason} (deferred past IME composition)`;
      if (pending.counted) this.resurrectTerminal(reason);
      else this.rebuildForRendererChange(reason);
    }, 0);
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

    // IME GUARD. Rebuilding disposes `term.textarea`, and an in-flight Hangul
    // syllable lives ENTIRELY in that element until `compositionend` commits it.
    // A watchdog tick landing mid-composition therefore evaporates the syllable
    // (or, if the IME re-commits against the new textarea, duplicates it) —
    // exactly the reported "the last character disappears or is doubled".
    // Postpone instead: `flushDeferredResurrect` runs it just after the
    // composition ends. Only the LATEST reason is kept, and nothing here is
    // unbounded — a composition that somehow never ends simply means the next
    // watchdog tick re-requests, overwriting the pending reason.
    //
    // NOTE the deliberate narrowing: `refit()` and `clearTextureAtlas()` are NOT
    // deferred. They re-measure and repaint but never recreate the textarea, so
    // they cannot break a composition — deferring them would only delay
    // legitimate layout fixes (and the sidebar-collapse repaint path depends on
    // them being immediate).
    if (this.deferForComposition(reason, true)) return;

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
    console.warn(
      `[pane ${this.sessionId}] resurrecting terminal (${reason}); count=${this.resurrections}`,
    );
    this.rebuildTerminal(now);
  }

  /**
   * Rebuild the terminal in place for a NON-failure reason (a renderer switch).
   *
   * Kept separate from `resurrectTerminal` so a user toggling GPU rendering a
   * few times cannot burn the parser-wedge rate-limit budget — which would trip
   * `parserRecoveryGaveUp`, pop the "Terminal wedged repeatedly" notice, and
   * disarm the real recovery path. It still honours the IME guard and the
   * `resurrecting` re-entry latch.
   */
  private rebuildForRendererChange(reason: string): void {
    if (this.closed || this.resurrecting) return;
    if (this.deferForComposition(reason, false)) return;
    console.warn(`[pane ${this.sessionId}] rebuilding terminal (${reason})`);
    this.rebuildTerminal(Date.now());
  }

  /** The actual teardown + rebuild, shared by both entry points above. `now`
   *  seeds the liveness timers so the fresh terminal is not instantly re-flagged. */
  private rebuildTerminal(now: number): void {
    this.resurrecting = true;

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
      if (this.lifecycle.backendId !== null && this.term.rows > 1) {
        const id = this.lifecycle.backendId;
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

  /** Detach the WebGL addon so xterm reinstalls its built-in DOM renderer, then
   *  repaint. Idempotent, and in scope for a pane whose session has closed but
   *  which is still mounted — see `shouldDetachWebgl` for why that must be true
   *  for BOTH callers (the user toggle and the context-loss cascade).
   *
   *  On a closed-session pane `refit()` short-circuits on its own `closed`
   *  guard, so the unconditional `refresh` below is what actually repaints the
   *  swapped-in renderer — it is load-bearing here, not belt-and-braces. */
  private detachWebgl(label: string): void {
    if (
      !shouldDetachWebgl({
        disposed: this.disposed,
        webglAttached: this.webgl !== null,
      })
    ) {
      return;
    }
    const addon = this.webgl;
    this.webgl = null;
    console.warn(`[pane ${this.sessionId}] dropping to DOM renderer (${label})`);
    try {
      addon?.dispose(); // reinstalls xterm's built-in DOM renderer; idempotent
    } catch {
      /* the addon may already be half-torn-down after a context loss */
    }
    this.refit(); // re-fit + repaint (repaintAfterFit skips clearTextureAtlas now webgl is null)
    this.term.refresh(0, this.term.rows - 1);
  }

  /** Recover from a WebGL GPU-context loss EXACTLY ONCE — whichever of the raw
   *  `webglcontextlost` event (instant) or the addon's onContextLoss (~3s later)
   *  fires first. `label` distinguishes the triggering path in the log so an
   *  on-device report is unambiguous.
   *
   *  The recovery is APP-WIDE, not pane-local. WebView2 shares one GPU process
   *  across the whole webview, so a context loss during the sidebar-collapse
   *  resize blanks the ENTIRE window (toolbar and status bar included) — which is
   *  what the user reports. NOTE this is the SUSPECTED mechanism, not an
   *  established one: the user's report is of the symptom, and the causal link to
   *  a GPU context loss is exactly what the instrumentation exists to settle.
   *  So the losing pane escalates: every pane drops to the DOM renderer, and
   *  after WEBGL_LOSS_LATCH_COUNT losses the app stops using WebGL for the rest
   *  of the session (re-acquiring just re-loses it — VS Code precedent). */
  private recoverFromWebglLoss(label: string): void {
    // Idempotent per pane: the raw event fires first, onContextLoss ~3s later.
    // The guard is `disposed`, NOT `closed`: that check's only documented job was
    // disposal safety ("never refit a disposed terminal"), and `disposed` now
    // serves it precisely. A pane whose ssh session ended is still mounted and
    // still painting scrollback — bailing here would mean it never escalates, so
    // it keeps a dead GPU context that nothing repaints, no other pane learns of
    // the loss, and the latch is starved. That is the dead-black canvas this path
    // exists to prevent.
    //
    // De-duplication across panes is NOT done here (this flag is per-pane, and a
    // pane dropped by someone else's cascade still has it false) — it is done in
    // `escalateWebglLoss`, which counts cascades rather than panes.
    if (this.disposed || this.webglLost) return;
    this.webglLost = true;
    console.warn(`[pane ${this.sessionId}] WebGL lost (${label})`);
    escalateWebglLoss(`${label} @ pane ${this.sessionId}`);
  }

  /**
   * Turn GPU (WebGL) rendering on or off for this pane at runtime.
   *
   * The escape hatch for the "whole window goes black" report: WebGL on/off is
   * the single switch that tells a GPU-compositing failure apart from a layout
   * one, in five seconds, on the user's own machine. It is also the mitigation
   * for the Hangul column drift if that turns out to be the WebGL renderer's
   * integer-rounded cell width.
   *
   * Idempotent, and safe before or after a resurrection. It never fights
   * `recoverFromWebglLoss`: once the app-wide latch has fired, re-enabling is a
   * no-op rather than a re-acquire.
   *
   * ASYMMETRY, deliberate: turning GPU rendering OFF reaches a pane whose
   * session has closed (it is still on screen, still painting through WebGL, and
   * the toggle is the field falsifier for the blackout hypothesis — it must not
   * lie). Turning it back ON does NOT: re-attaching requires a fresh Terminal,
   * and rebuilding a pane with no live backend would discard the scrollback it
   * is showing with nothing able to redraw it.
   */
  setWebglEnabled(enabled: boolean): void {
    if (this.webglEnabled === enabled) return;
    this.webglEnabled = enabled;
    if (!enabled) {
      this.detachWebgl("GPU rendering disabled");
      return;
    }
    if (this.closed || webglPermanentlyDisabled()) return;
    // Re-attaching WebGL means a fresh terminal: xterm installs the renderer at
    // `open()` time and the DOM renderer it fell back to cannot be swapped out
    // in place. Route through the resurrection path so the IME guard, the
    // container cleanup, and the post-rebuild refit all apply.
    this.webglLost = false; // an explicit user opt-in re-arms this pane
    this.rebuildForRendererChange("GPU rendering re-enabled");
  }

  /** Spawn the backend session and begin streaming. Call once after construction.
   *  A spawn failure (bad ssh creds, backend error) is surfaced inline in the
   *  pane rather than rejecting — the workstation never sees a crash. */
  async start(): Promise<void> {
    try {
      await this.spawn();
    } catch (err) {
      if (this.disposed || this.lifecycle.state !== "exited") return;
      this.closed = true;
      const msg = String(err);
      this.term.write(`\r\n\x1b[91m[failed to start session: ${msg}]\x1b[0m\r\n`);
      this.showReconnectBanner();
    }
  }

  private async spawn(): Promise<void> {
    if (this.disposed) return;
    this.clearReconnectBanner();
    // Without the Tauri backend (e.g. a plain `vite` browser preview) there is
    // no session to spawn: show an inline notice instead of crashing the shell.
    if (!isTauriAvailable() && !this.hasInjectedBackend) {
      this.closed = true;
      this.lifecycle.sessionExited(0);
      this.showNotice("Terminal backend unavailable (run inside the desktop app).");
      return;
    }
    await this.lifecycle.connect((generation) =>
      this.backend.spawn(
        { cols: this.term.cols, rows: this.term.rows, ...this.spawnConfig },
        (msg) => this.handleEvent(generation, msg),
      ),
    );
    const id = this.lifecycle.backendId;
    if (id === null || !this.lifecycle.acceptsEvents()) return;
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
    if (this.lifecycle.backendId === null) return;
    const id = this.lifecycle.backendId;
    this.bytesInCount += bytes.length; // counted at the attempt: "the UI sent this"
    invoke("write", { id, data: Array.from(bytes) }).catch((err) => {
      // A silently-dropped keystroke is undebuggable from the UI ("input feels
      // dead" with zero evidence). Surface the failure — unless the pane
      // already moved on (closed / reconnected under a new backend id).
      if (!this.closed && this.lifecycle.backendId === id) {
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
      // Cell-width table in use, and the ConPTY hint if one applies: the two
      // settings that decide whether this pane and the program printing into
      // it agree on where text sits.
      unicode: this.term.unicode.activeVersion,
      windowsPty: this.term.options.windowsPty ?? null,
      // ── Windows-only forensics (the dev box is macOS; this dump is the ONLY
      // evidence channel for the black-window and Hangul-alignment reports) ──
      layout: this.layoutSnapshot(),
      canvas: this.canvasSnapshot(),
      dpr: typeof window === "undefined" ? null : window.devicePixelRatio,
      cell: this.cellSnapshot(),
      ime: this.imeTrace.entries(),
      gpu: {
        webgl: this.webgl !== null,
        webglLost: this.webglLost,
        // Without these two, `webgl: false` is ambiguous between "the user opted
        // out", "the app latched off after repeated losses", and "attaching threw
        // at startup" — three very different conclusions to draw from a field dump.
        webglEnabled: this.webglEnabled,
        webglLatched: webglPermanentlyDisabled(),
        contextLossCount: webglContextLossCount,
        lastLossAt: webglLastLossAt,
      },
      recentErrors: recentGlobalErrors(),
      tailBase64: btoa(bin),
    });
  }

  /** Shell geometry at dump time. Every lookup is guarded: a dump that throws is
   *  worse than a dump with holes, because the throw is what the user reports
   *  instead of the bug. `gridTemplateColumns` is the direct test for "the grid
   *  track collapsed"; `sidebarDisplay` shows whether the sidebar is still in
   *  the flow or was removed with `display:none`. */
  private layoutSnapshot(): Record<string, unknown> {
    const rectOf = (el: Element | null): Record<string, number> | null => {
      try {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      } catch {
        return null;
      }
    };
    const pick = (selector: string): Element | null => {
      try {
        return typeof document === "undefined" ? null : document.querySelector(selector);
      } catch {
        return null;
      }
    };
    const styleOf = (el: Element | null, prop: string): string | null => {
      try {
        if (!el || typeof window === "undefined") return null;
        return window.getComputedStyle(el).getPropertyValue(prop);
      } catch {
        return null;
      }
    };
    const shell = pick("#shell");
    const sidebar = pick("#sidebar");
    return {
      shell: rectOf(shell),
      sidebar: rectOf(sidebar),
      center: rectOf(pick("#center")),
      terminal: rectOf(pick("#terminal")),
      pane: rectOf(this.container),
      viewport:
        typeof window === "undefined"
          ? null
          : { width: window.innerWidth, height: window.innerHeight },
      gridTemplateColumns: styleOf(shell, "grid-template-columns"),
      sidebarDisplay: styleOf(sidebar, "display"),
    };
  }

  /** The render target vs the CSS box. `width`/`height` are the canvas ATTRIBUTES
   *  — the actual pixel grid the renderer draws into. If they disagree with
   *  `rect × dpr`, the fault is in the renderer, not the layout: the canvas is
   *  being stretched, which is exactly how a pane goes black or blurry after a
   *  resize. */
  private canvasSnapshot(): Record<string, unknown> | null {
    try {
      const canvas = this.container.querySelector<HTMLCanvasElement>(".xterm-screen canvas");
      if (!canvas) return null;
      const r = canvas.getBoundingClientRect();
      return {
        rect: { width: r.width, height: r.height },
        width: canvas.width,
        height: canvas.height,
      };
    } catch {
      return null;
    }
  }

  /** Measured cell size, at FULL precision — a NON-INTEGER cell width is the
   *  leading hypothesis for the reported Hangul column drift. At Windows 125% /
   *  150% display scaling the cell width lands on a fraction; the WebGL renderer
   *  rasterizes its glyph atlas on an integer pixel grid, so a double-width
   *  (Hangul) cell accumulates the rounding error across the row and columns
   *  visibly walk. Derived from the SCREEN element rather than the container so
   *  padding/scrollbar are excluded. */
  private cellSnapshot(): Record<string, number> | null {
    try {
      const screen = this.container.querySelector<HTMLElement>(".xterm-screen");
      if (!screen) return null;
      const r = screen.getBoundingClientRect();
      const cols = this.term.cols;
      const rows = this.term.rows;
      if (!cols || !rows) return null;
      return { width: r.width / cols, height: r.height / rows };
    } catch {
      return null;
    }
  }

  /** Force a full repaint: re-fit, rebuild the glyph atlas, refresh every row.
   *  A field probe (and workaround) for silent renderer wedges. */
  forceRepaint(): void {
    this.refit();
  }

  /** Called on pane/project focus changes, including switching away and back. */
  cancelPendingPaste(): void { this.clipboardEpoch += 1; }

  private reportClipboard(result: ClipboardResult): void {
    if (this.disposed) return;
    this.clipboardStatus ??= document.createElement("div");
    this.clipboardStatus.className = "terminal-clipboard-status";
    this.clipboardStatus.setAttribute("role", "status");
    this.clipboardStatus.setAttribute("aria-live", "polite");
    this.clipboardStatus.textContent = clipboardMessage(result);
    this.container.append(this.clipboardStatus);
    if (this.clipboardStatusTimer !== null) window.clearTimeout(this.clipboardStatusTimer);
    this.clipboardStatusTimer = window.setTimeout(() => {
      this.clipboardStatus?.remove(); this.clipboardStatus = null; this.clipboardStatusTimer = null;
    }, 6000);
  }

  async copySelection(chooseText = false): Promise<boolean> {
    if (this.disposed || this.isComposing) return false;
    const selection = this.term.getSelection();
    if (!selection && chooseText) {
      if (hasVisibleDialog()) return false;
      // Snapshot only the active buffer, including retained scrollback. Joining
      // soft-wrapped rows avoids inserting newlines into copied commands.
      const buffer = this.term.buffer.active;
      let text = "";
      for (let i = 0; i < buffer.length; i++) {
        const line = buffer.getLine(i);
        if (!line) continue;
        text += (i && !line.isWrapped ? "\n" : "") + line.translateToString(!buffer.getLine(i + 1)?.isWrapped);
      }
      this.closeCopyDialog?.();
      this.closeCopyDialog = openCopyTextDialog(text.trimEnd(),
        async text => clipboardMessage(await this.clipboard.copy(text)),
        () => { if (!this.disposed && this.isActive()) this.term.focus(); });
      return false;
    }
    const result = await this.clipboard.copy(selection);
    this.reportClipboard(result);
    return result.kind === "copied";
  }

  /** One owner for button/shortcut and OS paste; xterm retains bracketed paste. */
  async pasteFromClipboard(nativeText?: string): Promise<number> {
    const result = await this.clipboard.paste(nativeText === undefined ? undefined : async () => nativeText);
    this.reportClipboard(result);
    return result.kind === "pasted" ? result.lines : 0;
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
    if (this.lifecycle.backendId === null) return false;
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

  private handleEvent(generation: number, msg: SessionEvent): void {
    if (!this.lifecycle.acceptsEvents(generation)) return;
    if (msg.kind === "output") {
      const bytes = base64ToBytes(msg.data);
      this.bytesOutCount += bytes.length;
      this.lastWriteAt = Date.now();
      this.rememberOutput(bytes);
      this.term.write(bytes);
    } else if (msg.kind === "closed") {
      if (!this.lifecycle.sessionExited(generation)) return;
      const suffix = msg.data.error ? `: ${msg.data.error}` : "";
      this.term.write(`\r\n\x1b[90m[session closed${suffix}]\x1b[0m\r\n`);
      this.showReconnectBanner();
    }
  }

  /** Re-attaches by re-spawning with the SAME ssh params + tmux_id (plan W4). */
  private async reconnect(): Promise<void> {
    if (this.disposed || this.lifecycle.state !== "exited") return;
    try {
      await this.spawn();
      if (this.disposed || !this.lifecycle.acceptsEvents()) return;
      this.clearReconnectBanner();
      this.term.focus();
    } catch (err) {
      if (this.disposed || this.lifecycle.state !== "exited") return;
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
    // Guarded on `disposed`, not `closed`. Geometry maintenance is "the pane is
    // on screen" work: a pane whose session dropped still shows scrollback, and
    // it is `relayout()` -> `refit()` that makes a pane's xterm follow a shell
    // geometry change. Bailing on `closed` meant a disconnected pane kept its
    // pre-collapse cols/rows while its container grew, letting the shell
    // background show through the newly uncovered area — the exact black-band
    // symptom the ResizeObserver above was added to prevent, from a different
    // cause. (`fit.fit()` fires `onResize`, which no-ops when `backendId` is
    // null — a closed session has already nulled it.)
    if (!this.disposed && this.container.clientWidth > 0 && this.container.clientHeight > 0) {
      this.fit.fit();
      this.repaintAfterFit();
    }
  }

  focus(): void {
    this.term.focus();
  }

  /** The shell's last reported working folder (OSC 7 / 9;9), or null. */
  get cwd(): string | null {
    return this.reportedCwd;
  }

  /** Underline file paths on hover; Ctrl/Cmd+click asks the host to open one.
   *  Columns come from the cells, so wide (CJK) glyphs before a path do not
   *  shift its range. One row at a time: a path that wraps is not joined. */
  private registerFileLinks(term: Terminal): void {
    term.registerLinkProvider({
      provideLinks: (y, callback) => {
        const row = term.buffer.active.getLine(y - 1);
        if (!row || !this.onOpenPath) {
          callback(undefined);
          return;
        }
        const cells: CellInfo[] = [];
        let cell = row.getCell(0);
        for (let x = 0; x < row.length; x++) {
          cell = row.getCell(x, cell);
          cells.push(cell ? { chars: cell.getChars(), width: cell.getWidth() } : { chars: " ", width: 1 });
        }
        const { text, colOf, widthOf } = rowText(cells);
        const links = findPathLinks(text).map((match) => {
          const { startX, endX } = cellRange(match, colOf, widthOf);
          return {
            range: { start: { x: startX, y }, end: { x: endX, y } },
            text: text.slice(match.start, match.end),
            decorations: { underline: true, pointerCursor: true },
            activate: (event: MouseEvent) => {
              if (!(event.ctrlKey || event.metaKey)) return;
              this.onOpenPath?.(this.sessionId, match);
            },
            hover: () => {
              this.container.title = LINK_HINT;
            },
            leave: () => {
              this.container.removeAttribute("title");
            },
          };
        });
        callback(links.length > 0 ? links : undefined);
      },
    });
  }

  /** Open (or re-focus) the find bar, seeded with a one-line selection. */
  openFind(): void {
    if (this.disposed) return;
    const decorations = {
      matchBackground: "#5a4a1a",
      matchOverviewRuler: "#d29922",
      activeMatchBackground: "#b07d1a",
      activeMatchColorOverviewRuler: "#e3b341",
    };
    this.findBar ??= new FindBar(this.container, {
      findNext: (query, opts) => this.search.findNext(query, { ...opts, decorations }),
      findPrevious: (query, opts) => this.search.findPrevious(query, { ...opts, decorations }),
      clear: () => this.search.clearDecorations(),
      focusTerminal: () => {
        if (!this.disposed && this.isActive()) this.term.focus();
      },
    });
    this.findBar.open(this.term.getSelection());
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
   *  (`reapParamsFor` returns null). The returned promise rejects when backend
   *  close or reap fails, so explicit-close callers can retain a retry tile. */
  get state(): PaneLifecycleState {
    return this.lifecycle.state;
  }

  get closeRequest(): Promise<void> | null {
    return this.lifecycle.closeRequest;
  }

  async close(opts: { reap?: boolean } = {}): Promise<void> {
    await this.lifecycle.close({ reap: opts.reap ?? false });
    this.teardownRenderer();
  }

  dispose(opts: { reap?: boolean } = {}): Promise<void> {
    const closeRequest = this.lifecycle.close({ reap: opts.reap ?? false });
    this.teardownRenderer();
    return closeRequest;
  }

  private teardownRenderer(): void {
    if (this.disposed) return;
    this.closed = true;
    this.disposed = true;
    this.observer.disconnect();
    this.disposeDprWatch?.();
    this.disposeDprWatch = null;
    this.disposeGestureWatch?.();
    this.disposeGestureWatch = null;
    this.closeCopyDialog?.();
    this.findBar?.dispose();
    this.findBar = null;
    this.clipboardStatus?.remove();
    if (this.clipboardStatusTimer !== null) window.clearTimeout(this.clipboardStatusTimer);
    if (this.watchdog !== null) {
      window.clearInterval(this.watchdog);
      this.watchdog = null;
    }
    errorWedgeChecks.delete(this.checkWedgeAfterError);
    webglLossListeners.delete(this.dropToDomRenderer);
    this.clearReconnectBanner();
    this.pinnedTodos.clear();
    this.pinStrip?.remove();
    this.pinStrip = null;
    // Dispose the GPU addon before the terminal (null after a context loss, so
    // this is a no-op then — no double-dispose).
    try {
      this.webgl?.dispose();
    } catch (error) {
      console.error("terminal renderer disposal failed:", error);
    }
    this.webgl = null;
    try {
      this.term.dispose();
    } catch (error) {
      console.error("terminal disposal failed:", error);
    }
  }
}

/** The host's Windows build (null off Windows or when unknown), read once. */
const windowsBuild: Promise<number | null> = detectWindowsBuild(
  // lib.dom has no `userAgentData` yet; the module reads it defensively.
  typeof navigator === "undefined" ? undefined : (navigator as ClientHintsSource),
);

// ── App-wide WebGL context-loss escalation ───────────────────────────────────
// WebView2 runs ONE GPU process for the whole webview. When a context is lost —
// the sidebar-collapse resize is the suspected trigger, since it resizes every
// pane's canvas at once — the blank surface is not confined to the pane that
// noticed: the user reports the WHOLE window going black, toolbar and status bar
// included. A pane-local repaint therefore cannot be a complete fix, so any
// pane's loss drops EVERY pane to the DOM renderer.
//
// Same module-singleton pattern as `errorWedgeChecks` below: panes register an
// arrow-field callback in the constructor and remove it in `dispose`.

/** Distinct loss cascades after which the app stops using WebGL entirely for
 *  the rest of the session. Re-acquiring a context under the same GPU pressure
 *  just loses it again (VS Code precedent), and each cycle is a visible black
 *  flash — after the second one the churn costs more than the GPU renderer is
 *  worth. */
const WEBGL_LOSS_LATCH_COUNT = 2;
/** Loss events landing within this window of each other are ONE cascade (see
 *  `escalateWebglLoss`). Every pane reacts to a single GPU-process death within
 *  a few frames, so this only needs to outlast the rAF hop the raw
 *  `webglcontextlost` listeners defer through. */
const WEBGL_CASCADE_WINDOW_MS = 1000;

const webglLossListeners = new Set<(label: string) => void>();
let webglContextLossCount = 0;
let webglLastLossAt: number | null = null;

/** True once WebGL is permanently off for this session. Consulted by
 *  `buildTerminal` (so a resurrection does not re-acquire) and by
 *  `setWebglEnabled` (so a user toggle does not fight the latch). */
function webglPermanentlyDisabled(): boolean {
  return webglContextLossCount >= WEBGL_LOSS_LATCH_COUNT;
}

/** The latch, for UI that must not offer a switch the app will ignore (the
 *  toolbar GPU toggle). Exported as a function, not a value: it is module-level
 *  mutable state and a snapshot would go stale the moment a loss lands. */
export function isWebglLatched(): boolean {
  return webglPermanentlyDisabled();
}

/** Record one loss cascade and drop every live pane to the DOM renderer. */
function escalateWebglLoss(label: string): void {
  // COUNT CASCADES, NOT PANES. One GPU-process death fires a loss event in every
  // pane within a few frames, and each arrives here independently (a pane dropped
  // by someone else's escalation still has its own `webglLost` false until its own
  // event lands). Counting each would multiply the tally by the pane count: with
  // two panes the two-loss latch would fire on the FIRST loss, and the dump's
  // `contextLossCount` — the one field that says whether a blackout correlates
  // with context loss at all — would be inflated by a factor nobody can see.
  const now = Date.now();
  const sameCascade =
    webglLastLossAt !== null && now - webglLastLossAt <= WEBGL_CASCADE_WINDOW_MS;
  if (!sameCascade) webglContextLossCount += 1;
  webglLastLossAt = now;
  if (webglPermanentlyDisabled()) {
    console.warn(
      `[webgl] ${webglContextLossCount} context losses — DOM renderer latched for this session`,
    );
  }
  // Snapshot the set: a listener disposing its pane would otherwise mutate the
  // collection mid-iteration.
  for (const drop of [...webglLossListeners]) {
    try {
      drop(label);
    } catch {
      /* one pane failing to drop must not strand the others on a dead context */
    }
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
