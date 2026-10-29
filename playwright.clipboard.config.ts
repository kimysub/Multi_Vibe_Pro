import { defineConfig } from "@playwright/test";
const port = Number(process.env.CLIPBOARD_TEST_PORT ?? "1429");
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid CLIPBOARD_TEST_PORT");
const baseURL = `http://127.0.0.1:${port}`;
export default defineConfig({
  testDir: "./tests/ui",
  testMatch: "**/terminal-clipboard.spec.ts",
  workers: 1,
  timeout: 60000,
  reporter: "list",
  outputDir: "validation/clipboard/browser",
  use: {
    browserName: "chromium",
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    headless: true,
    baseURL,
    screenshot: "only-on-failure",
  },
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/tests/browser/clipboard.html`,
    reuseExistingServer: false,
  },
});
