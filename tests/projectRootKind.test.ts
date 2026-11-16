import test from "node:test";
import assert from "node:assert/strict";
import { resolveRootKind } from "../src/ui/projectRootKind.ts";
const local = { kind: "local", host: "", root_directory: "Z:\\work" };
test("host drive classification is authoritative, including mapped drives", async () => {
  for (const kind of ["windows", "network", "wsl", "local", "unknown"]) {
    assert.equal(await resolveRootKind(local, async path => { assert.equal(path, local.root_directory); return kind; }), kind);
  }
});
test("SSH paths never query the client filesystem, including old catalogs", async () => {
  const probe = async () => { throw new Error("must not run"); };
  assert.equal(await resolveRootKind({ ...local, kind: "ssh", host: "remote" }, probe), "ssh");
  assert.equal(await resolveRootKind({ ...local, kind: undefined, host: "remote" }, probe), "ssh");
  assert.equal(await resolveRootKind({ ...local, shell: "wsl", root_directory: "/home/user" }, probe), "wsl");
});
test("failed, unavailable and unexpected results remain unknown", async () => {
  assert.equal(await resolveRootKind(local, async () => { throw new Error("offline"); }), "unknown");
  assert.equal(await resolveRootKind(local, async () => "ssh"), "unknown");
});

test("an explicit host path takes precedence over the selected WSL shell", async () => {
  assert.equal(await resolveRootKind({ ...local, shell: "wsl" }, async () => "network"), "network");
});
