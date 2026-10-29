import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { isolateCompiledClipboard } from "../scripts/clipboard-test-isolation.mjs";

const bundle = `const invoke=window.__TAURI_INTERNALS__.invoke;
globalThis.copy=text=>invoke("plugin:clipboard-manager|write_text",{text});
globalThis.paste=()=>invoke("plugin:clipboard-manager|read_text");`;

test("native fixture isolates the actual call sites even when Tauri invoke is immutable", async () => {
  let nativeCalls = 0;
  const internal = Object.create(null);
  Object.defineProperty(internal, "invoke", {
    configurable: false, writable: false,
    value: () => { nativeCalls++; throw new Error("Native clipboard must never be called"); },
  });
  const operations: unknown[] = [];
  const context = vm.createContext({window: {
    __TAURI_INTERNALS__: internal,
    __clipboardTestInvoke: async (command: string, args?: {text: string}) => {
      operations.push({command, text: args?.text});
      return command.endsWith("read_text") ? "synthetic" : undefined;
    },
  }});
  // Reproduce the original false assumption without a real clipboard endpoint.
  assert.equal(Reflect.set(internal, "invoke", () => {}), false);
  vm.runInContext(isolateCompiledClipboard(bundle), context);
  await context.copy("synthetic");
  assert.equal(await context.paste(), "synthetic");
  assert.equal(nativeCalls, 0);
  assert.equal(operations.length, 2);
});

test("native fixture refuses missing, duplicate or unrecognized clipboard call sites", () => {
  for (const source of ["", bundle.replace("read_text", "read_html"), bundle + bundle,
    bundle + ';const hidden="plugin:clipboard-manager|read_html";']) {
    assert.throws(() => isolateCompiledClipboard(source));
  }
});
