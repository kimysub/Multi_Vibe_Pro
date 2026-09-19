import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import path from "node:path";

const directory = path.resolve(".omo/evidence/windows-ui/task1-frontend");
const mode = process.argv[2];
const npmCli = path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
const suites = {
  baseline: [["baseline-unit", ["--test", "tests/paneLifecycle.test.ts"]],
    ["baseline-typecheck", ["node_modules/typescript/bin/tsc", "--noEmit"]]],
  red: [["red-unit", ["--test", "tests/paneLifecycle.test.ts"]]],
  npm: [["npm-unit", [npmCli, "run", "test:unit"]],
    ["npm-build", [npmCli, "run", "build"]]],
  final: [["final-unit", ["--test", "tests/paneLifecycle.test.ts"]],
    ["final-full-unit", ["--test", "tests/**/*.test.ts"]],
    ["final-typecheck", ["node_modules/typescript/bin/tsc", "--noEmit"]],
    ["final-build", ["node_modules/vite/bin/vite.js", "build"]]],
};

await mkdir(directory, { recursive: true });

async function run(label, args) {
  const startedAt = new Date().toISOString();
  const sources = {};
  for (const file of ["src/term/lifecycle.ts", "src/term/pane.ts", "src/workstation.ts",
    "tests/paneLifecycle.test.ts", "tests/manual/close-lifecycle-fixture.ts",
    "tests/ui/close-lifecycle.spec.ts"]) {
    sources[file] = createHash("sha256").update(await readFile(file)).digest("hex");
  }
  const child = spawn(process.execPath, args, {
    cwd: process.cwd(), windowsHide: true,
    env: { ...process.env, UI_TEST_PORT: "41907", NO_COLOR: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  const exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", resolve);
  });
  const logPath = path.join(directory, `${label}.log`);
  await writeFile(logPath, `Invocation: ${[process.execPath, ...args].join(" ")}\nExit: ${exitCode}\n${stdout}\n${stderr}`, "utf8");
  const result = { label, startedAt, completedAt: new Date().toISOString(),
    invocation: [process.execPath, ...args], exitCode, pid: child.pid,
    port: 41907, logPath, sources };
  await writeFile(path.join(directory, `${label}.json`), JSON.stringify(result, null, 2), "utf8");
  console.log(JSON.stringify(result));
  console.log((stdout + stderr).split(/\r?\n/).slice(-12).join("\n"));
  return exitCode;
}

async function verifyEvidence() {
  const metadata = JSON.parse(await readFile(path.join(directory, "final-browser-viewport.json"), "utf8"));
  for (const [file, expected] of Object.entries(metadata.sources)) {
    const actual = createHash("sha256").update(await readFile(file)).digest("hex");
    if (actual !== expected) throw new Error(`Stale source evidence: ${file}`);
  }
  async function walk(folder) {
    const entries = await readdir(folder, { withFileTypes: true });
    const paths = await Promise.all(entries.map((entry) => entry.isDirectory()
      ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]));
    return paths.flat();
  }
  const files = await walk(path.join(directory, "final-browser-viewport"));
  const manifest = [];
  let screenshots = 0;
  let receipts = 0;
  let traces = 0;
  for (const file of files) {
    const data = await readFile(file);
    if (data.length === 0) throw new Error(`Empty artifact: ${file}`);
    if (file.endsWith(".png")) {
      if (data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
          data.readUInt32BE(16) !== 1024 || data.readUInt32BE(20) !== 850) {
        throw new Error(`Invalid screenshot signature or dimensions: ${file}`);
      }
      screenshots += 1;
    }
    if (file.endsWith("trace.zip")) traces += 1;
    if (file.endsWith("cleanup-receipt.json")) {
      const receipt = JSON.parse(data.toString("utf8"));
      if (!receipt.cleanupFinished || ["activeBackendIds", "remoteSessionIds", "routerIds", "domIds"]
        .some((key) => receipt[key].length !== 0)) throw new Error(`Incomplete cleanup: ${file}`);
      receipts += 1;
    }
    manifest.push({ path: path.relative(directory, file), bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex") });
  }
  if (screenshots !== 72 || receipts !== 28 || traces !== 28) throw new Error("Incomplete browser evidence set");
  const portOpen = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: 41907 });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", (error) => {
      if (error.code === "ECONNREFUSED") resolve(false); else reject(error);
    });
    socket.setTimeout(1000, () => { socket.destroy(); reject(new Error("QA port probe timed out")); });
  });
  if (portOpen) throw new Error("QA server still listening on port 41907");
  const verification = { checkedAt: new Date().toISOString(), sourcesMatch: true,
    screenshots, receipts, traces, portOpen, manifest };
  await writeFile(path.join(directory, "artifact-verification.json"), JSON.stringify(verification, null, 2));
  console.log(JSON.stringify({ sourcesMatch: true, screenshots, receipts, traces, portOpen }));
}

if (mode === "verify") {
  await verifyEvidence();
} else if (mode === "baseline-browser" || mode === "red-browser" || mode === "final-browser" || mode === "final-browser-viewport") {
  process.exitCode = await run(mode, ["node_modules/@playwright/test/cli.js", "test",
    "tests/ui/close-lifecycle.spec.ts", "--workers=1", "--trace=on",
    ...(mode.startsWith("final-browser") ? ["--repeat-each=2"] : []),
    `--output=${path.join(directory, mode)}`]);
} else {
  const commands = suites[mode];
  if (!commands) throw new Error(`Unknown task1 QA mode: ${mode}`);
  let failed = false;
  for (const [label, args] of commands) {
    if (await run(label, args) !== 0) failed = true;
  }
  process.exitCode = failed ? 1 : 0;
}
