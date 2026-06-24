// PURE parsers for the lazygit panel's branch / commit-log / stash listings.
//
// Each consumes the raw text the backend returns from a machine-readable git
// command (the same `2>&1`-folded, `\r`-stripped capture the status/diff path
// uses) and turns it into a small structured model the panel renders. No DOM, no
// IPC — unit-tested in tests/gitRefs.test.ts. A line that doesn't match the
// expected shape (e.g. a folded `fatal:` error, a blank line) is skipped, so a
// non-repo / error simply yields an empty list rather than throwing.
//
// Wire formats (must match the Rust builders in `fsops`/`remote::git`):
//   branches: `%(HEAD)\t%(refname:short)\t%(upstream:short)\t%(upstream:track,nobracket)`
//             — TAB is illegal in a refname, so it is an unambiguous separator.
//   log:      `%H\x1f%h\x1f%an\x1f%ar\x1f%s` — 0x1f (unit separator) between fields.
//   stash:    git's default `stash@{N}: <message>` lines.

/** The unit separator (0x1f) git emits for `%x1f` in the log format. */
const US = "\u001f";

/** One local branch (from `git branch --list --format=…`). */
export interface GitBranch {
  /** True for the checked-out branch (porcelain `%(HEAD)` = "*"). */
  current: boolean;
  /** Short branch name (`refname:short`). */
  name: string;
  /** Upstream tracking ref (`upstream:short`), or null when none. */
  upstream: string | null;
  /** Commits ahead of upstream (0 when no upstream / in sync). */
  ahead: number;
  /** Commits behind upstream (0 when no upstream / in sync). */
  behind: number;
}

/** One commit (from `git log --pretty=format:…`). */
export interface GitCommit {
  /** Full 40-char object id. */
  hash: string;
  /** Abbreviated id (for display). */
  short: string;
  /** Author name. */
  author: string;
  /** Relative author date ("2 hours ago"). */
  date: string;
  /** First line of the commit message. */
  subject: string;
}

/** One stash entry (from `git stash list`). */
export interface GitStashEntry {
  /** N in `stash@{N}` (0 = most recent). */
  index: number;
  /** The full ref `stash@{N}` (what `git stash apply/pop/drop` and `show` take). */
  ref: string;
  /** The human description after the `stash@{N}: ` prefix. */
  message: string;
}

/** Parse `git branch --list --format=…` output (TAB-separated fields). */
export function parseBranches(raw: string): GitBranch[] {
  const out: GitBranch[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.trim() === "") continue;
    const fields = line.split("\t");
    // Need at least the HEAD marker + a name; skip anything else (e.g. an error).
    const name = (fields[1] ?? "").trim();
    if (fields.length < 2 || name === "") continue;
    const current = (fields[0] ?? "").trim() === "*";
    const upstream = (fields[2] ?? "").trim() || null;
    const track = fields[3] ?? "";
    out.push({
      current,
      name,
      upstream,
      ahead: matchCount(track, /ahead (\d+)/),
      behind: matchCount(track, /behind (\d+)/),
    });
  }
  return out;
}

/** Parse `git log --pretty=format:%H\x1f%h\x1f%an\x1f%ar\x1f%s` output. */
export function parseLog(raw: string): GitCommit[] {
  const out: GitCommit[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "") continue;
    const f = line.split(US);
    if (f.length < 5 || f[0] === "") continue;
    out.push({
      hash: f[0],
      short: f[1],
      author: f[2],
      date: f[3],
      // A subject can't contain 0x1f, but rejoin defensively in case it ever does.
      subject: f.slice(4).join(US),
    });
  }
  return out;
}

/** Parse `git stash list` output (`stash@{N}: <message>` lines). */
export function parseStash(raw: string): GitStashEntry[] {
  const out: GitStashEntry[] = [];
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    const m = /^stash@\{(\d+)\}:\s?(.*)$/.exec(line);
    if (!m) continue;
    const index = Number.parseInt(m[1], 10);
    out.push({ index, ref: `stash@{${index}}`, message: m[2] });
  }
  return out;
}

/** First capture group of `re` against `s` as a number, or 0 when absent. */
function matchCount(s: string, re: RegExp): number {
  const m = re.exec(s);
  if (!m) return 0;
  const n = Number.parseInt(m[1], 10);
  return Number.isNaN(n) ? 0 : n;
}
