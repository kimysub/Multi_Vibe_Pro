// Typed wrappers over the backend catalog commands (the SHARED IPC CONTRACT —
// these shapes must match `src-tauri` EXACTLY). `invoke()` is untyped at build
// time, so this compiles even before the backend `load_catalog`/`save_catalog`
// commands land; the calls just reject at runtime until they exist.

import { invoke } from "@tauri-apps/api/core";
import type { PaneLayoutJSON } from "./layout/paneLayout";

/** One persisted session inside a project (`order` is the visual sort key). */
export interface SessionRecord {
  id: string;
  title: string;
  tmux_id: string;
  order: number;
}

/** A persisted project: connection params + its sessions + saved pane layout. */
export interface Project {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  root_directory: string;
  sessions: SessionRecord[];
  pane_layout?: PaneLayoutJSON | null;
  focused_session_id?: string | null;
}

/** The whole persisted catalog. */
export interface Catalog {
  projects: Project[];
}

/** Load the persisted catalog from the backend (`%APPDATA%` JSON). */
export async function loadCatalog(): Promise<Catalog> {
  return invoke<Catalog>("load_catalog");
}

/** Persist the catalog to the backend. */
export async function saveCatalog(catalog: Catalog): Promise<void> {
  await invoke("save_catalog", { catalog });
}
