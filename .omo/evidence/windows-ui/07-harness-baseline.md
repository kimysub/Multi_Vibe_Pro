# Task 7 harness baseline

Captured: 2026-09-19 10:56:06–10:56:58 KST  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f` (detached)  
Tracked diff hash: `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`  
Staged diff hash: `e69de29bb2d1d6434b8b29ae775ad8c2e48c5391`  
Runtime: Node `v24.19.0`, npm `11.17.0`

This is a timestamped shared-worktree snapshot, not a claim that other implementation lanes had not started. At capture time the untracked set included root-owned `.omo/boulder.json`, `.omo/start-work/`, and concurrent `tests/shellLayout.test.ts`.

## Owned-file hashes before task 7 edits

| File | SHA-256 |
| --- | --- |
| `package.json` | `1CB85E627C2BBFAD69F1600309B7C5CD6E8AE8CDAA6E867B42239825C49B581B` |
| `package-lock.json` | `08D3DD10F334DBEF7A81A00FE953CEF295AD63019BA03DF368A8959EF23B2851` |
| `README.md` | `42F067A496D00442D61205F39BAC2DC0B3B506669BDFC02755123A9BE3B2600A` |
| `RUNNING_ON_WINDOWS.md` | `E4245490714430E1A4113C5DBC90AA558FDD0EA6FA4B199F450240180DB97946` |

## Baseline checks

| Scenario | Invocation | Exit | Binary observable |
| --- | --- | ---: | --- |
| dependencies absent | `npm run build` | 1 | `tsc` was not found; tooling failure, not product failure |
| lockfile install | `npm ci --ignore-scripts --no-audit --no-fund` | 0 | 43 packages installed, lockfile unchanged |
| unit after install | `npm run test:unit` | 1 | 161 tests: 159 pass, 1 fail, 1 skip; failure was missing concurrent `src/ui/shellLayout.ts` imported by `tests/shellLayout.test.ts` |
| build after install | `npm run build` | 0 | TypeScript and Vite completed; `752.68 kB` main chunk retained the existing >500 kB warning |

Cargo checks are intentionally deferred for root coordination with the backend lane. Native Windows WebView2, ConPTY, SSH/tmux, DPI, and real IME were not launched and are `UNEXECUTED`. macOS WKWebView, Unix PTY, SSH/tmux, Retina, VoiceOver, and native IME are `UNEXECUTED` because no Mac environment is present.
