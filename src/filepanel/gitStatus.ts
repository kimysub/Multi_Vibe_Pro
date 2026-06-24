// PURE parser for `git status --porcelain=v2 --branch` output (W9-4 file panel).
//
// The backend (`git_status`) returns the raw porcelain-v2 text verbatim (newline
// separated, NOT NUL — the runner pipes through `head -c`, see git.rs). This
// module turns that text into a small structured model the panel renders: the
// branch header plus one entry per changed/untracked path, each carrying a
// repo-relative path and a single-letter status the viewer can show + click to
// diff. No DOM, no IPC — unit-tested in tests/gitStatus.test.ts.
//
// Porcelain v2 line shapes we consume (git-status(1)):
//   # branch.head <name>            → header (also branch.oid / .upstream / .ab)
//   1 <XY> <sub> <…> <path>         → ordinary changed entry (8 fields then path)
//   2 <XY> <sub> <…> <X###> <path>\t<orig>  → renamed/copied (path before TAB)
//   u <xy> <sub> <…> <path>         → unmerged
//   ? <path>                        → untracked
//   ! <path>                        → ignored (skipped — not actionable)

/** A single changed path in a git working tree. */
export interface GitStatusEntry {
  /** Repo-relative path (for a rename: the NEW path — what the diff scopes to). */
  path: string;
  /**
   * One-letter status for display: M(odified), A(dded), D(eleted), R(enamed),
   * C(opied), U(nmerged), ?(untracked). Derived from the porcelain XY field
   * (the more meaningful of the two columns) or the entry kind.
   */
  status: string;
  /** True for an untracked file (no committed blob → diff won't show content). */
  untracked: boolean;
  /** The porcelain X (index/staged) column char, or "." when unchanged there. */
  index: string;
  /** The porcelain Y (worktree/unstaged) column char, or "." when unchanged. */
  worktree: string;
  /** True when there is a staged (index) change — the file belongs to the Staged group. */
  staged: boolean;
  /**
   * True when there is an UNstaged change (worktree column set, untracked, or
   * unmerged) — the file belongs to the Unstaged group. A file can be BOTH staged
   * and unstaged (e.g. porcelain "MM": staged edits plus newer worktree edits).
   */
  unstaged: boolean;
}

/** Parsed `git status --porcelain=v2 --branch` model. */
export interface GitStatus {
  /** Current branch name, or null when detached / not reported. */
  branch: string | null;
  /** Upstream tracking branch (`# branch.upstream`), or null. */
  upstream: string | null;
  /** Commits ahead of upstream (`# branch.ab +A -B`), or null when unreported. */
  ahead: number | null;
  /** Commits behind upstream, or null when unreported. */
  behind: number | null;
  /** Changed / untracked entries, in the order git reported them. */
  entries: GitStatusEntry[];
  /**
   * When git itself errored (e.g. "fatal: not a git repository"), the folded
   * stderr line, so the panel can show it instead of an empty clean state. The
   * backend pipes stderr into the same stream (`2>&1`), so we detect it here.
   */
  error: string | null;
}

/** True when a porcelain line is actually a git error folded in via `2>&1`. */
function looksLikeGitError(line: string): boolean {
  return /^(fatal|error|warning):/i.test(line) || /not a git repository/i.test(line);
}

/**
 * Map a porcelain v2 XY status field (two chars: index, worktree) to one display
 * letter. We prefer the worktree column when it carries a change, else the index
 * column; a deletion/add/rename wins over a plain modification.
 */
function statusLetter(xy: string): string {
  const index = xy[0] ?? ".";
  const worktree = xy[1] ?? ".";
  // Pick the non-"." column, preferring the worktree (unstaged) view.
  const c = worktree !== "." ? worktree : index !== "." ? index : "M";
  // Porcelain uses these single letters directly; normalize "." to "M".
  return c === "." ? "M" : c;
}

/**
 * Parse the raw porcelain-v2 (+ --branch) text. Tolerant of a trailing newline,
 * blank lines, and a folded git error. Never throws.
 */
export function parseGitStatus(raw: string): GitStatus {
  const status: GitStatus = {
    branch: null,
    upstream: null,
    ahead: null,
    behind: null,
    entries: [],
    error: null,
  };

  const lines = raw.split("\n");
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "") continue;

    if (line.startsWith("# ")) {
      parseHeader(line.slice(2), status);
      continue;
    }

    const kind = line[0];
    if (kind === "1" || kind === "2") {
      const entry = parseChangedEntry(line, kind);
      if (entry) status.entries.push(entry);
    } else if (kind === "u") {
      const path = unmergedPath(line);
      if (path) {
        // A conflict needs resolution → treat it as an unstaged change.
        status.entries.push({
          path,
          status: "U",
          untracked: false,
          index: "U",
          worktree: "U",
          staged: false,
          unstaged: true,
        });
      }
    } else if (kind === "?") {
      const path = line.slice(2);
      if (path) {
        status.entries.push({
          path,
          status: "?",
          untracked: true,
          index: ".",
          worktree: "?",
          staged: false,
          unstaged: true,
        });
      }
    } else if (kind === "!") {
      // Ignored — not actionable in the viewer; skip.
      continue;
    } else if (status.error === null && looksLikeGitError(line)) {
      status.error = line;
    }
  }

  return status;
}

/** Parse a `# branch.*` header line (without the leading "# "). */
function parseHeader(rest: string, status: GitStatus): void {
  if (rest.startsWith("branch.head ")) {
    const name = rest.slice("branch.head ".length).trim();
    status.branch = name === "(detached)" ? null : name;
  } else if (rest.startsWith("branch.upstream ")) {
    status.upstream = rest.slice("branch.upstream ".length).trim() || null;
  } else if (rest.startsWith("branch.ab ")) {
    // Format: "+<ahead> -<behind>".
    const ab = rest.slice("branch.ab ".length).trim().split(/\s+/);
    for (const token of ab) {
      const n = Number.parseInt(token.slice(1), 10);
      if (Number.isNaN(n)) continue;
      if (token.startsWith("+")) status.ahead = n;
      else if (token.startsWith("-")) status.behind = n;
    }
  }
}

/**
 * Parse an ordinary ("1") or rename/copy ("2") changed entry. The path is the
 * 9th whitespace-delimited field; for kind "2" the new path precedes a TAB then
 * the original path, and there is an extra `<X###>` rename-score field before it.
 */
function parseChangedEntry(line: string, kind: string): GitStatusEntry | null {
  // Fields before the path: kind, XY, sub, mH, mI, mW, hH, hI (8), plus the
  // rename score for kind "2" (9). Split off exactly that many, keep the rest.
  const fieldCount = kind === "2" ? 9 : 8;
  const fields = splitFirstN(line, fieldCount);
  if (fields.length <= fieldCount) return null;
  const xy = fields[1] ?? "..";
  let path = fields[fieldCount];
  if (kind === "2") {
    // Path is "<new>\t<orig>" — keep the new path (what a diff scopes to).
    const tab = path.indexOf("\t");
    if (tab !== -1) path = path.slice(0, tab);
  }
  if (!path) return null;
  const status = kind === "2" ? "R" : statusLetter(xy);
  const index = xy[0] ?? ".";
  const worktree = xy[1] ?? ".";
  return {
    path,
    status,
    untracked: false,
    index,
    worktree,
    staged: index !== ".",
    unstaged: worktree !== ".",
  };
}

/** Parse the path out of an unmerged ("u") entry: 10 fields then the path. */
function unmergedPath(line: string): string | null {
  // u <xy> <sub> <m1> <m2> <m3> <mW> <h1> <h2> <h3> <path> → 10 fields then path.
  const fields = splitFirstN(line, 10);
  const path = fields[10];
  return path && path !== "" ? path : null;
}

/**
 * Split `line` into the first `n` whitespace-delimited fields plus one final
 * field holding the entire remainder (which may itself contain spaces / a TAB,
 * as a path can). Returns an array of length up to `n + 1`.
 */
function splitFirstN(line: string, n: number): string[] {
  const out: string[] = [];
  let i = 0;
  const len = line.length;
  for (let f = 0; f < n; f++) {
    while (i < len && line[i] === " ") i++;
    const start = i;
    while (i < len && line[i] !== " ") i++;
    out.push(line.slice(start, i));
  }
  while (i < len && line[i] === " ") i++;
  out.push(line.slice(i));
  return out;
}
