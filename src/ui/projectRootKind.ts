export type RootKind = "windows" | "wsl" | "network" | "ssh" | "local" | "unknown";
export interface RootProject { kind?: string; host: string; shell?: string; root_directory: string }
export const ROOT_LABELS: Record<RootKind, string> = {
  windows: "WIN", wsl: "WSL", network: "Network", ssh: "SSH", local: "Local", unknown: "Unknown",
};
// Kinds resolved so far, keyed by everything the answer depends on. The sidebar
// rebuilds every row on each render (selecting a project is one), and asking the
// host again takes a round trip, so without this each badge fell back to its
// "…" placeholder and changed width for a frame: the rows flickered.
const known = new Map<string, RootKind>();
const key = (project: RootProject): string =>
  JSON.stringify([project.kind ?? "", project.host, project.shell ?? "", project.root_directory]);
/** The last resolved kind for this exact root, or undefined before the first answer. */
export function knownRootKind(project: RootProject): RootKind | undefined {
  return known.get(key(project));
}
/** Connection context wins over a remote path that happens to look like a local drive. */
export async function resolveRootKind(project: RootProject, classify: (path: string) => Promise<string>): Promise<RootKind> {
  const kind = await classifyRoot(project, classify);
  known.set(key(project), kind);
  return kind;
}
async function classifyRoot(project: RootProject, classify: (path: string) => Promise<string>): Promise<RootKind> {
  if (project.kind !== "local" && project.host) return "ssh";
  const path = project.root_directory.trim();
  if (project.shell === "wsl" && !/^[a-z]:[\\/]|^[\\/]{2}/i.test(path)) return "wsl";
  try {
    const result = await classify(path);
    return result === "windows" || result === "wsl" || result === "network" || result === "local" ? result : "unknown";
  } catch { return "unknown"; }
}
