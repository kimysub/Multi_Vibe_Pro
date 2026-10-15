// Pure-logic tests for the transparent-tmux-persistence frontend switch
// (src/term/persistence.ts). The parser/DOM wiring lives in pane.ts /
// workstation.ts; here we lock the ENRICHMENT (persistent + stable tmux_id) and
// the REAP-params decision that drive the actual behavior.
//
// persistence.ts imports only TYPES from pane.ts (`import type`), which are
// erased at runtime, so this test never pulls in xterm/DOM.
//
// Run: node --test tests/persistence.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import { withSshPersistence, reapParamsFor } from "../src/term/persistence.ts";
import type { SpawnConfig } from "../src/term/pane.ts";

const SID = "550e8400-e29b-41d4-a716-446655440000";

test("plain SSH survives repeated adoption without a tmux session or reaper", () => {
  const input: SpawnConfig = {
    kind: "ssh",
    ssh: {
      host: "example.com", username: "me",
      auth: { method: "password", password: "pw" },
      persistent: false, tmux_id: "stale-session",
    },
  };
  const restored = withSshPersistence(withSshPersistence(input, SID), "second-pane");
  assert.equal(restored.kind, "ssh");
  if (restored.kind !== "ssh") return;
  assert.equal(restored.ssh.persistent, false);
  assert.equal(restored.ssh.tmux_id, undefined);
  assert.equal(reapParamsFor(input), null);
  assert.equal(reapParamsFor(restored), null);
  assert.equal(input.ssh.tmux_id, "stale-session");
});

const sshSpawn = (extra: Record<string, unknown> = {}): SpawnConfig =>
  ({
    kind: "ssh",
    ssh: {
      host: "example.com",
      port: 2222,
      username: "me",
      auth: { method: "password", password: "pw" },
      ...extra,
    },
  }) as SpawnConfig;

test("withSshPersistence: SSH gets persistent:true + tmux_id = sessionId", () => {
  const out = withSshPersistence(sshSpawn(), SID);
  assert.equal(out.kind, "ssh");
  if (out.kind !== "ssh") return; // narrow for the type checker
  assert.equal(out.ssh.persistent, true);
  assert.equal(out.ssh.tmux_id, SID);
  // Other fields are carried through untouched.
  assert.equal(out.ssh.host, "example.com");
  assert.equal(out.ssh.port, 2222);
});

test("withSshPersistence: an existing tmux_id is preserved (reconnect/restore reuse)", () => {
  const out = withSshPersistence(sshSpawn({ tmux_id: "kept-id" }), SID);
  if (out.kind !== "ssh") throw new Error("expected ssh");
  assert.equal(out.ssh.tmux_id, "kept-id");
  assert.equal(out.ssh.persistent, true);
});

test("withSshPersistence: does NOT mutate its input, returns a new object", () => {
  const input = sshSpawn();
  const out = withSshPersistence(input, SID);
  if (input.kind !== "ssh" || out.kind !== "ssh") throw new Error("expected ssh");
  assert.equal(input.ssh.persistent, undefined, "input must be untouched");
  assert.equal(input.ssh.tmux_id, undefined, "input must be untouched");
  assert.notEqual(out, input);
  assert.notEqual(out.ssh, input.ssh);
});

test("withSshPersistence: local config passes through unchanged (no tmux)", () => {
  const local: SpawnConfig = { kind: "local", cwd: "/home/me" };
  const out = withSshPersistence(local, SID);
  assert.deepEqual(out, local);
  assert.equal("ssh" in out, false);
});

test("reapParamsFor: persistent SSH with tmux_id → full reap params", () => {
  const enriched = withSshPersistence(sshSpawn(), SID);
  const params = reapParamsFor(enriched);
  assert.deepEqual(params, {
    host: "example.com",
    port: 2222,
    username: "me",
    auth: { method: "password", password: "pw" },
    tmux_id: SID,
  });
});

test("reapParamsFor: port defaults to 22 when absent", () => {
  const noPort = sshSpawn({ tmux_id: SID });
  if (noPort.kind === "ssh") delete (noPort.ssh as { port?: number }).port;
  const params = reapParamsFor(noPort);
  assert.equal(params?.port, 22);
});

test("reapParamsFor: null for local and for SSH without a tmux_id", () => {
  assert.equal(reapParamsFor({ kind: "local" }), null);
  // A plain (never-enriched) SSH config has no tmux_id → nothing to reap.
  assert.equal(reapParamsFor(sshSpawn()), null);
});
