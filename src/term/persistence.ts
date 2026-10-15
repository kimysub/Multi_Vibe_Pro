// Transparent tmux persistence — the frontend "switch" for the backend engine
// (launcher W5 / provisioner W6 / reaper / reconnect W4). These are the PURE
// decisions kept out of the DOM-bound `pane.ts`/`workstation.ts` so they are
// node-testable:
//
//   withSshPersistence — enrich a spawn config so an SSH pane is tmux-backed and
//     carries a STABLE session name (its frontend session id, which is persisted
//     in `pane_layout` and therefore identical across an app restart). That
//     stable id is what makes `tmux new-session -A -s <id>` RE-ATTACH the still-
//     running remote session instead of creating a fresh one every launch.
//   reapParamsFor — the `reap_session` argument for KILLING a persisted session
//     on an explicit close (detach-on-quit, kill-on-close — Architecture §4.10).
//
// Local shells are never tmux-wrapped (no tmux on the Windows host / ConPTY), so
// both helpers pass non-SSH configs through untouched.

import type { SpawnConfig, SshAuth } from "./pane";

/** The `reap_session` command payload — mirrors the Rust `commands::ReapParams`
 *  (SHARED IPC contract; field names must match `src-tauri` exactly). */
export interface ReapParams {
  host: string;
  port: number;
  username: string;
  auth: SshAuth;
  tmux_id: string;
}

/**
 * Return a spawn config that requests transparent tmux persistence for an SSH
 * pane, naming the tmux session after the pane's STABLE `sessionId`. PURE —
 * returns a NEW object (never mutates `spawn`); a non-SSH config is returned
 * unchanged. An already-set `tmux_id` is preserved (a reconnect/restore re-uses
 * the persisted name); otherwise the session id becomes the name.
 */
export function withSshPersistence(spawn: SpawnConfig, sessionId: string): SpawnConfig {
  if (spawn.kind !== "ssh") return spawn;
  if (spawn.ssh.persistent === false) {
    const { tmux_id: _tmuxId, ...ssh } = spawn.ssh;
    return { ...spawn, ssh };
  }
  return {
    ...spawn,
    ssh: {
      ...spawn.ssh,
      persistent: true,
      tmux_id: spawn.ssh.tmux_id ?? sessionId,
    },
  };
}

/**
 * Build the `reap_session` params to KILL the server-side tmux session on an
 * explicit close, or `null` when there is nothing persisted to reap (a non-SSH
 * pane, or an SSH pane that never got a tmux_id). PURE. Callers fire the reap
 * best-effort — a missing session is a no-op on the backend.
 */
export function reapParamsFor(spawn: SpawnConfig): ReapParams | null {
  if (spawn.kind !== "ssh") return null;
  const s = spawn.ssh;
  if (s.persistent === false || !s.tmux_id) return null;
  return {
    host: s.host,
    port: s.port ?? 22,
    username: s.username,
    auth: s.auth,
    tmux_id: s.tmux_id,
  };
}
