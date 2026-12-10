import type { Catalog, Project } from "../ipc.ts";

export function startupProject(catalog: Catalog): Project | undefined {
  const active = catalog.projects.filter(project => project.archived !== true);
  return active.find(project => project.id === catalog.last_project_id) ?? active[0];
}

export function startupFontSize(catalog: Catalog, fallback: number, min: number, max: number): number {
  const size = catalog.terminal_font_size;
  return typeof size === "number" && Number.isFinite(size)
    ? Math.min(max, Math.max(min, Math.round(size))) : fallback;
}
