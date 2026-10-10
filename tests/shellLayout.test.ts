import test from "node:test";
import assert from "node:assert/strict";

import {
  clampFilePanelPreference,
  clampSidebarPreference,
  computeShellLayout,
  resizeFromKeyboard,
} from "../src/ui/shellLayout.ts";

test("desktop keeps preferred columns while preserving a 400px terminal", () => {
  const layout = computeShellLayout({
    viewportWidth: 1280,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 280,
    filePanelVisible: true,
    filePanelPreferredWidth: 460,
  });

  assert.deepEqual(layout, {
    sidebarMode: "column",
    sidebarWidth: 280,
    filePanelMode: "column",
    filePanelWidth: 460,
    terminalWidth: 540,
  });
});

test("files become a drawer before the terminal shrinks below 400px", () => {
  const layout = computeShellLayout({
    viewportWidth: 1024,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 280,
    filePanelVisible: true,
    filePanelPreferredWidth: 460,
  });

  assert.equal(layout.sidebarMode, "column");
  assert.equal(layout.filePanelMode, "drawer");
  assert.equal(layout.filePanelWidth, 460);
  assert.equal(layout.terminalWidth, 744);
});

test("the file-panel threshold is inclusive at preferred widths", () => {
  const exact = computeShellLayout({
    viewportWidth: 1140,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 280,
    filePanelVisible: true,
    filePanelPreferredWidth: 460,
  });
  const onePixelNarrower = computeShellLayout({
    viewportWidth: 1139,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 280,
    filePanelVisible: true,
    filePanelPreferredWidth: 460,
  });

  assert.equal(exact.filePanelMode, "column");
  assert.equal(exact.terminalWidth, 400);
  assert.equal(onePixelNarrower.filePanelMode, "drawer");
  assert.equal(onePixelNarrower.terminalWidth, 859);
});

test("an expanded sidebar temporarily collapses when it alone breaks the 400px rule", () => {
  const layout = computeShellLayout({
    viewportWidth: 600,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 280,
    filePanelVisible: false,
    filePanelPreferredWidth: 460,
  });

  assert.equal(layout.sidebarMode, "temporary-collapsed");
  assert.equal(layout.sidebarWidth, 0);
  assert.equal(layout.terminalWidth, 600);
});

test("narrow viewport clamping never mutates the stored preferences", () => {
  const input = {
    viewportWidth: 800,
    sidebarCollapsed: false,
    sidebarPreferredWidth: 560,
    filePanelVisible: true,
    filePanelPreferredWidth: 1000,
  } as const;
  const layout = computeShellLayout(input);

  assert.equal(layout.sidebarMode, "temporary-collapsed");
  assert.equal(layout.filePanelMode, "drawer");
  assert.equal(layout.filePanelWidth, 800);
  assert.equal(input.sidebarPreferredWidth, 560);
  assert.equal(input.filePanelPreferredWidth, 1000);
});

test("malformed and out-of-range preferences normalize to safe values", () => {
  assert.equal(clampSidebarPreference(Number.NaN), 280);
  assert.equal(clampSidebarPreference(-50), 200);
  assert.equal(clampSidebarPreference(9999), 560);
  assert.equal(clampFilePanelPreference(Number.POSITIVE_INFINITY), 460);
  assert.equal(clampFilePanelPreference(0), 300);
  assert.equal(clampFilePanelPreference(9999), 1000);
});

test("separator keyboard resizing uses 10px steps and bounded Home/End", () => {
  assert.equal(resizeFromKeyboard(280, "ArrowRight", 200, 560), 290);
  assert.equal(resizeFromKeyboard(280, "ArrowLeft", 200, 560), 270);
  assert.equal(resizeFromKeyboard(280, "Home", 200, 560), 200);
  assert.equal(resizeFromKeyboard(280, "End", 200, 560), 560);
  assert.equal(resizeFromKeyboard(280, "Enter", 200, 560), null);
});
