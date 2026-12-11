// Pure-logic tests for the Windows ConPTY hint handed to xterm (windowsPty.ts).
// The rule that matters: a hint is only ever produced for a LOCAL pane on a
// Windows host whose version is KNOWN — anything else leaves xterm's defaults.
//
// Run: node --test tests/windowsPty.test.ts

import test from "node:test";
import assert from "node:assert/strict";

import {
  WINDOWS_10_BUILD,
  WINDOWS_11_BUILD,
  detectWindowsBuild,
  windowsBuildFromClientHints,
  windowsPtyFor,
} from "../src/term/windowsPty.ts";

test("Windows 11 reports platformVersion 13 or later", () => {
  assert.equal(windowsBuildFromClientHints("Windows", "13.0.0"), WINDOWS_11_BUILD);
  assert.equal(windowsBuildFromClientHints("Windows", "15.0.0"), WINDOWS_11_BUILD);
  assert.equal(windowsBuildFromClientHints("Windows", "19.0.0"), WINDOWS_11_BUILD);
});

test("Windows 10 reports platformVersion 1 through 10", () => {
  assert.equal(windowsBuildFromClientHints("Windows", "1.0.0"), WINDOWS_10_BUILD);
  assert.equal(windowsBuildFromClientHints("Windows", "10.0.0"), WINDOWS_10_BUILD);
});

test("the two representative builds sit on either side of xterm's reflow threshold", () => {
  assert.ok(WINDOWS_10_BUILD < 21376);
  assert.ok(WINDOWS_11_BUILD >= 21376);
});

test("unknown or pre-ConPTY versions and other platforms give no build", () => {
  assert.equal(windowsBuildFromClientHints("Windows", "0.3.0"), null); // Windows 8.1
  assert.equal(windowsBuildFromClientHints("Windows", ""), null);
  assert.equal(windowsBuildFromClientHints("Windows", undefined), null);
  assert.equal(windowsBuildFromClientHints("Windows", "garbage"), null);
  assert.equal(windowsBuildFromClientHints("macOS", "14.5.0"), null);
  assert.equal(windowsBuildFromClientHints("Linux", "6.8.0"), null);
  assert.equal(windowsBuildFromClientHints("Android", "14.0.0"), null);
  assert.equal(windowsBuildFromClientHints(undefined, "13.0.0"), null);
});

test("only a local pane with a known build gets a ConPTY hint", () => {
  assert.deepEqual(windowsPtyFor("local", WINDOWS_11_BUILD), {
    backend: "conpty",
    buildNumber: WINDOWS_11_BUILD,
  });
  assert.deepEqual(windowsPtyFor(undefined, WINDOWS_10_BUILD), {
    backend: "conpty",
    buildNumber: WINDOWS_10_BUILD,
  });
  // An ssh pane talks to a remote pty, never ConPTY, even on a Windows host.
  assert.equal(windowsPtyFor("ssh", WINDOWS_11_BUILD), undefined);
  // Unknown build: leave xterm's defaults rather than guess (a bare hint would
  // switch reflow off on Windows 11).
  assert.equal(windowsPtyFor("local", null), undefined);
});

test("detectWindowsBuild reads the high-entropy platformVersion", async () => {
  const asked: string[][] = [];
  const build = await detectWindowsBuild({
    userAgentData: {
      getHighEntropyValues: async (hints) => {
        asked.push([...hints]);
        return { platform: "Windows", platformVersion: "15.0.0" };
      },
    },
  });
  assert.equal(build, WINDOWS_11_BUILD);
  assert.deepEqual(asked, [["platformVersion"]]);
});

test("detectWindowsBuild resolves null when hints are missing or fail", async () => {
  assert.equal(await detectWindowsBuild(undefined), null);
  assert.equal(await detectWindowsBuild({}), null);
  assert.equal(
    await detectWindowsBuild({
      userAgentData: { getHighEntropyValues: async () => { throw new Error("denied"); } },
    }),
    null,
  );
  assert.equal(
    await detectWindowsBuild({
      userAgentData: { getHighEntropyValues: () => { throw new Error("sync throw"); } },
    }),
    null,
  );
});
