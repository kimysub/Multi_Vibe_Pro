// Drives the real TransferDialog against two in-memory file systems. The
// backend follows the Rust contract (`remote::sftp_transfer`): a transfer emits
// `started`, `progress`…, then exactly one `finished`; Skip leaves existing
// files alone; a cancel stops between steps and leaves no partial file.

import "../../src/styles.css";
import { openTransferDialog, type TransferBackend, type TransferDialog } from "../../src/transfer/transferDialog";
import type {
  TransferEvent,
  TransferListing,
  TransferSide,
  TransferStartRequest,
  TransferStatus,
} from "../../src/ipc";

type Node = { dir: true } | { dir: false; data: string };
type Fs = Map<string, Node>;

const LOCAL_HOME = "/Users/me";
const REMOTE_HOME = "/home/tester";

function seed(entries: Record<string, string | null>): Fs {
  const fs: Fs = new Map([["/", { dir: true }]]);
  for (const [path, data] of Object.entries(entries)) {
    const parts = path.split("/").filter(Boolean);
    for (let i = 1; i < parts.length; i += 1) fs.set(`/${parts.slice(0, i).join("/")}`, { dir: true });
    fs.set(path, data === null ? { dir: true } : { dir: false, data });
  }
  return fs;
}

const state = {
  local: seed({
    [LOCAL_HOME]: null,
    [`${LOCAL_HOME}/report.pdf`]: "x".repeat(2048),
    [`${LOCAL_HOME}/notes.txt`]: "hello",
    [`${LOCAL_HOME}/photos/cat.png`]: "c".repeat(300),
    [`${LOCAL_HOME}/photos/dog.png`]: "d".repeat(500),
    [`${LOCAL_HOME}/한글 문서.txt`]: "안녕",
  }),
  remote: seed({
    [REMOTE_HOME]: null,
    [`${REMOTE_HOME}/proj/main.rs`]: "fn main() {}",
    [`${REMOTE_HOME}/proj/README.md`]: "# proj",
    [`${REMOTE_HOME}/notes.txt`]: "remote notes",
    [`${REMOTE_HOME}/server.log`]: "l".repeat(4096),
  }),
  starts: [] as TransferStartRequest[],
  cancels: [] as string[],
  lists: [] as string[],
  gated: false,
  failNext: null as string | null,
  pendingSteps: [] as Array<() => void>,
  cancelled: new Set<string>(),
  dialog: null as TransferDialog | null,
};

const join = (dir: string, name: string): string => (dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`);
const base = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

function fsOf(side: TransferSide | "local" | "remote"): Fs {
  const kind = typeof side === "string" ? side : side.kind === "local" ? "local" : "remote";
  return kind === "local" ? state.local : state.remote;
}

function resolve(side: TransferSide): string {
  const home = side.kind === "local" ? LOCAL_HOME : REMOTE_HOME;
  const path = side.path.trim();
  if (path === "" || path === "~") return home;
  if (path.startsWith("~/")) return join(home, path.slice(2));
  return path.startsWith("/") ? path : join(home, path);
}

function children(fs: Fs, dir: string): string[] {
  const prefix = dir === "/" ? "/" : `${dir}/`;
  return [...fs.keys()].filter((p) => p !== dir && p.startsWith(prefix) && !p.slice(prefix.length).includes("/"));
}

function walk(fs: Fs, path: string, out: string[]): void {
  out.push(path);
  if (fs.get(path)?.dir) for (const child of children(fs, path).sort()) walk(fs, child, out);
}

function waitStep(): Promise<void> {
  if (!state.gated) return Promise.resolve();
  return new Promise((resolve) => state.pendingSteps.push(resolve));
}

const backend: TransferBackend = {
  async list(side: TransferSide): Promise<TransferListing> {
    const path = resolve(side);
    state.lists.push(`${side.kind}:${path}`);
    const fs = fsOf(side);
    if (!fs.get(path)?.dir) throw new Error(`cannot read ${path}: No such file`);
    const entries = children(fs, path).map((p) => {
      const node = fs.get(p)!;
      return { name: base(p), is_dir: node.dir, size: node.dir ? null : node.data.length };
    });
    entries.sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
    return { path, entries };
  },

  async mkdir(side: TransferSide, name: string): Promise<string> {
    const path = join(resolve(side), name.trim());
    const fs = fsOf(side);
    if (fs.has(path)) throw new Error(`cannot create ${path}: File exists`);
    fs.set(path, { dir: true });
    return path;
  },

  async start(request: TransferStartRequest, onEvent: (event: TransferEvent) => void): Promise<TransferStatus> {
    state.starts.push(structuredClone(request));
    const src = fsOf(request.direction === "upload" ? "local" : "remote");
    const dst = fsOf(request.direction === "upload" ? "remote" : "local");
    const finish = (status: TransferStatus, counts: { bytes: number; files: number; skipped: number }, error: string | null = null) => {
      onEvent({ kind: "finished", status, bytes_done: counts.bytes, files_done: counts.files, skipped: counts.skipped, error });
      return status;
    };
    const counts = { bytes: 0, files: 0, skipped: 0 };
    const plan: Array<{ from: string; to: string }> = [];
    for (const source of request.sources) {
      if (!src.has(source)) return finish("error", counts, `cannot read ${source}: No such file`);
      const all: string[] = [];
      walk(src, source, all);
      const parent = source.slice(0, source.lastIndexOf("/")) || "/";
      for (const path of all) plan.push({ from: path, to: join(request.destDir, path.slice(parent.length + (parent === "/" ? 0 : 1))) });
    }
    const files = plan.filter((p) => !src.get(p.from)!.dir);
    const total = files.reduce((n, p) => n + (src.get(p.from) as { data: string }).data.length, 0);
    onEvent({ kind: "started", total_bytes: total, total_files: files.length });
    for (const step of plan) {
      await waitStep();
      if (state.cancelled.has(request.transferId)) return finish("cancelled", counts);
      if (state.failNext !== null) {
        const error = state.failNext;
        state.failNext = null;
        return finish("error", counts, error);
      }
      const node = src.get(step.from)!;
      if (node.dir) {
        if (!dst.has(step.to)) dst.set(step.to, { dir: true });
        continue;
      }
      if (request.conflict === "skip" && dst.has(step.to)) {
        counts.skipped += 1;
        counts.bytes += node.data.length;
        continue;
      }
      dst.set(step.to, { dir: false, data: node.data });
      counts.files += 1;
      counts.bytes += node.data.length;
      onEvent({ kind: "progress", bytes_done: counts.bytes, files_done: counts.files, current: step.to });
    }
    return finish("done", counts);
  },

  async cancel(transferId: string): Promise<void> {
    state.cancels.push(transferId);
    state.cancelled.add(transferId);
    // Let a gated transfer observe the cancel.
    for (const step of state.pendingSteps.splice(0)) step();
  },
};

function read(side: "local" | "remote", path: string): string | null {
  const node = fsOf(side).get(path);
  if (node === undefined) return null;
  return node.dir ? "<dir>" : node.data;
}

declare global {
  interface Window {
    __transferFixture: {
      open(remoteStart?: string): void;
      read(side: "local" | "remote", path: string): string | null;
      starts(): TransferStartRequest[];
      cancels(): string[];
      lists(): string[];
      gate(on: boolean): void;
      step(): Promise<void>;
      failNext(error: string): void;
      isOpen(): boolean;
      remoteHome: string;
      localHome: string;
    };
  }
}

window.__transferFixture = {
  open(remoteStart = "~/proj") {
    document.getElementById("fixture-focus-target")?.focus();
    state.dialog = openTransferDialog({
      ssh: { host: "devbox", username: "tester", auth: { method: "password", password: "pw" } },
      remoteStart,
      backend,
    });
  },
  read,
  starts: () => structuredClone(state.starts),
  cancels: () => [...state.cancels],
  lists: () => [...state.lists],
  gate(on) {
    state.gated = on;
    if (!on) for (const step of state.pendingSteps.splice(0)) step();
  },
  async step() {
    // Wait for the transfer to reach its next step, then let it through.
    while (state.pendingSteps.length === 0) await new Promise((r) => setTimeout(r, 5));
    state.pendingSteps.shift()?.();
  },
  failNext(error) {
    state.failNext = error;
  },
  isOpen: () => state.dialog?.isOpen ?? false,
  remoteHome: REMOTE_HOME,
  localHome: LOCAL_HOME,
};
