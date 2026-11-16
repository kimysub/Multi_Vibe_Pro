export type RootKind = "windows" | "wsl" | "network" | "ssh" | "local" | "unknown";
export interface RootProject { kind?: string; host: string; shell?: string; root_directory: string }
export const ROOT_LABELS: Record<RootKind, string> = {
  windows: "Windows", wsl: "WSL", network: "Network", ssh: "SSH", local: "Local", unknown: "Unknown",
};
/** Connection context wins over a remote path that happens to look like a local drive. */
export async function resolveRootKind(project: RootProject, classify: (path: string) => Promise<string>): Promise<RootKind> {
  if (project.kind !== "local" && project.host) return "ssh";
  const path = project.root_directory.trim();
  if (project.shell === "wsl" && !/^[a-z]:[\\/]|^[\\/]{2}/i.test(path)) return "wsl";
  try {
    const result = await classify(path);
    return result === "windows" || result === "wsl" || result === "network" || result === "local" ? result : "unknown";
  } catch { return "unknown"; }
}
