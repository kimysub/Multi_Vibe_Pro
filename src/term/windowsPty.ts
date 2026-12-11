// The Windows ConPTY hint handed to xterm (`ITerminalOptions.windowsPty`).
//
// WHY THIS EXISTS
// A local pane on Windows does not talk to the shell directly: ConPTY sits in
// between, keeps its own copy of the screen, and on a resize REPRINTS it. xterm
// knows nothing about that unless told, so it also re-wraps its own buffer on
// the same resize. Two parties rearranging the same lines is a source of
// duplicated or left-over text after a split, a sidebar toggle or a window
// resize. With the hint xterm:
//   - keeps rows that a taller viewport would pull back out of scrollback where
//     ConPTY expects them (any build), and
//   - on builds before 21376 (all of Windows 10) switches its own reflow off and
//     infers wrapped lines the way ConPTY emits them.
// This is the same hint VS Code gives xterm for its Windows terminals.
//
// WHY THE BUILD COMES FROM CLIENT HINTS
// The webview is the one place that already knows the host version without a
// new backend command: WebView2 reports `platformVersion` through User-Agent
// Client Hints, and Microsoft documents the mapping (major >= 13 is Windows 11,
// 1..10 is Windows 10, 0 is Windows 7/8/8.1). xterm only compares the build to
// 21376, a threshold no released Windows 10 build reaches and every Windows 11
// build exceeds, so one representative build per generation is exact enough.
//
// WHY "UNKNOWN" MEANS NO HINT AT ALL
// A hint without a usable build makes xterm turn reflow off. On Windows 11,
// where ConPTY reflows itself, that would make things worse. So an unknown
// version (hints unavailable, a non-Windows host, a pre-ConPTY Windows) leaves
// xterm exactly as it was before this module existed.
//
// PURE (no DOM, no xterm instance; the navigator is injected) so the whole
// decision is unit-tested with `node --test`. `pane.ts` applies the result.

import type { IWindowsPty } from "@xterm/xterm";

/** Representative build for Windows 10 (22H2, its last release). */
export const WINDOWS_10_BUILD = 19045;
/** Representative build for Windows 11 (its first release). */
export const WINDOWS_11_BUILD = 22000;

/**
 * Map User-Agent Client Hints to a representative Windows build, or null when
 * the host is not a ConPTY-capable Windows or the version cannot be read.
 */
export function windowsBuildFromClientHints(
  platform: string | undefined,
  platformVersion: string | undefined,
): number | null {
  if (platform !== "Windows" || !platformVersion) return null;
  const major = Number.parseInt(platformVersion.split(".")[0] ?? "", 10);
  if (!Number.isFinite(major)) return null;
  if (major >= 13) return WINDOWS_11_BUILD;
  if (major >= 1) return WINDOWS_10_BUILD;
  return null; // 0.x = Windows 7/8/8.1: no ConPTY the app could be using
}

/**
 * The hint for a pane, or undefined to leave xterm's defaults.
 *
 * `kind` is the pane's spawn kind (absent means local). Only a LOCAL pane runs
 * behind ConPTY; an ssh pane talks to a remote pty even on a Windows host, and
 * the remote side expects ordinary reflow.
 */
export function windowsPtyFor(
  kind: "local" | "ssh" | undefined,
  build: number | null,
): IWindowsPty | undefined {
  if (kind === "ssh" || build === null) return undefined;
  return { backend: "conpty", buildNumber: build };
}

/** The slice of `navigator` this module reads. */
export interface ClientHintsSource {
  readonly userAgentData?: {
    getHighEntropyValues?: (
      hints: string[],
    ) => Promise<{ platform?: string; platformVersion?: string }>;
  };
}

/**
 * Ask the webview for the host's Windows build. Never rejects: any failure
 * resolves null, which means "no hint" (see the header).
 */
export async function detectWindowsBuild(
  source: ClientHintsSource | undefined,
): Promise<number | null> {
  try {
    const data = source?.userAgentData;
    if (!data || typeof data.getHighEntropyValues !== "function") return null;
    const hints = await data.getHighEntropyValues(["platformVersion"]);
    return windowsBuildFromClientHints(hints.platform, hints.platformVersion);
  } catch {
    return null;
  }
}
