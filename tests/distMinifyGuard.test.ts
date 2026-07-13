// Regression guard for the production minify bug behind the ssh+vim freeze:
// the app's minifier compiled xterm's `requestMode` `const enum` self-init
// `V || (V = {})` to `void 0 || (t = {})` with the `var t` DECLARATION dropped,
// so strict-mode ESM threw `ReferenceError: t is not defined` and wedged the
// parser (see src/term/decrqm.ts). We bypass requestMode, so that ONE known
// occurrence is neutralized — but a NEW occurrence (another function-local
// `const enum` miscompiled the same way) would be an UNbypassed landmine.
//
// This scans the built bundle and fails if the broken pattern count rises above
// the known-neutralized baseline. Skips when dist/ is absent (no build yet), so
// a fresh checkout without `npm run build` doesn't fail vacuously.
//
// Run: npm run build && node --test tests/distMinifyGuard.test.ts

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const DIST = "dist/assets";
/** xterm's `requestMode` `t` — miscompiled but neutralized by the DECRQM bypass. */
const KNOWN_BROKEN = 1;
/** `(g=>(...))(void 0||(X={}))` — an enum self-init whose var declaration was dropped. */
const BROKEN_ENUM_INIT = /\)\)\(void 0\|\|\([a-zA-Z_$][\w$]*=\{\}\)\)/g;

test("built bundle has no NEW minify-broken enum self-inits", (t) => {
  if (!fs.existsSync(DIST)) {
    t.skip("no dist/assets — run `npm run build` first");
    return;
  }
  let count = 0;
  for (const f of fs.readdirSync(DIST)) {
    if (!f.endsWith(".js")) continue;
    const src = fs.readFileSync(`${DIST}/${f}`, "utf8");
    count += (src.match(BROKEN_ENUM_INIT) ?? []).length;
  }
  assert.ok(
    count <= KNOWN_BROKEN,
    `broken enum self-init count is ${count} (baseline ${KNOWN_BROKEN}); a new xterm/dep ` +
      `handler is likely miscompiled and UNbypassed — locate it and register a bypass ` +
      `(or fix the minify config).`,
  );
});
