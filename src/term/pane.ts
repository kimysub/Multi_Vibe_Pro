// One terminal pane: an xterm.js Terminal wired to a Rust-backed session over
// Tauri IPC (≙ Swift `TerminalSessionViewModel` + `TerminalView`, plan §2.2).
//
//   Rust -> JS : a per-session Channel<SessionEvent>; base64 output -> term.write
//   JS  -> Rust: term.onData (UTF-8) / term.onBinary (latin1) -> invoke("write")
//                term.onResize -> invoke("resize")
//
// WebGL renderer with a DOM fallback on context loss. The xterm IME path handles
// Hangul/CJK composition for free (the hard Mac problem); on-device validation
// is W8.

import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { invoke, Channel } from "@tauri-apps/api/core";

/** Mirrors the Rust `SessionEvent` (serde tag = "kind", content = "data"). */
type SessionEvent =
  | { kind: "output"; data: string } // base64-encoded bytes
  | { kind: "closed"; data: { error: string | null } };

/**
 * How an SSH session authenticates — mirrors the Rust `commands::SshAuth`
 * (serde `tag = "method"`, lowercased). W1 wires password + key import; a full
 * connect UI lands later.
 */
export type SshAuth =
  | { method: "password"; password: string }
  | { method: "key"; pem: string; passphrase?: string };

/**
 * SSH connection parameters — mirrors the Rust `commands::SshSpawnParams`.
 * Field names are snake_case to match serde deserialization of the nested
 * `config` object (Tauri only camel→snake-cases top-level command args).
 */
export interface SshSpawnParams {
  host: string;
  port?: number; // defaults to 22 in the backend
  username: string;
  auth: SshAuth;
  launch_command?: string;
}

/**
 * Spawn configuration sent to the `spawn` command — mirrors the Rust
 * `commands::SpawnConfig`. Omitting `kind` (or `kind: "local"`) spawns the local
 * shell; `kind: "ssh"` requires `ssh`.
 */
export type SpawnConfig =
  | { kind?: "local"; cwd?: string }
  | { kind: "ssh"; ssh: SshSpawnParams };

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Creates a terminal in `container` and connects it to a session. Defaults to a
 * local shell; pass an SSH `SpawnConfig` to open a russh-backed session (W1).
 */
export async function createPane(
  container: HTMLElement,
  spawn: SpawnConfig = { kind: "local" },
): Promise<void> {
  const term = new Terminal({
    fontFamily: "'D2Coding', 'Menlo', 'Consolas', 'DejaVu Sans Mono', monospace",
    fontSize: 13,
    cursorBlink: true,
    allowProposedApi: true,
    theme: { background: "#1e1e1e", foreground: "#e6e6e6" },
  });

  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);

  // GPU rendering with a graceful DOM fallback (plan W0 AC2).
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose());
    term.loadAddon(webgl);
  } catch (err) {
    console.warn("WebGL renderer unavailable; falling back to DOM:", err);
  }

  fit.fit();

  // Output stream from Rust.
  const channel = new Channel<SessionEvent>();
  channel.onmessage = (msg) => {
    if (msg.kind === "output") {
      term.write(base64ToBytes(msg.data));
    } else if (msg.kind === "closed") {
      const suffix = msg.data.error ? `: ${msg.data.error}` : "";
      term.write(`\r\n\x1b[90m[session closed${suffix}]\x1b[0m\r\n`);
    }
  };

  const id = await invoke<number>("spawn", {
    config: { cols: term.cols, rows: term.rows, ...spawn },
    onEvent: channel,
  });

  // Input: UTF-8 keystrokes.
  term.onData((data) => {
    void invoke("write", { id, data: Array.from(new TextEncoder().encode(data)) });
  });

  // Binary input (mouse reports, some paste modes) is latin1/8-bit — do NOT
  // re-encode as UTF-8 (plan finding m3).
  term.onBinary((data) => {
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      bytes[i] = data.charCodeAt(i) & 0xff;
    }
    void invoke("write", { id, data: Array.from(bytes) });
  });

  term.onResize(({ cols, rows }) => {
    void invoke("resize", { id, cols, rows });
  });

  // Keep the PTY size in lockstep with the container (drives window_change).
  const observer = new ResizeObserver(() => fit.fit());
  observer.observe(container);

  term.focus();
}
