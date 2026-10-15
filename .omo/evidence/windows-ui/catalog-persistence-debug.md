# Catalog persistence implementation journal

Lane: tasks 4 and 6 catalog preferences and persistence contracts  
Workspace: `C:/Users/magne/.codex/worktrees/9bfa/Multi_Vibe_Pro`  
Starting HEAD: `73d357f7f8b51a0946130c3545c334f18e07015f`  
Root session: `01a0b75a-1e61-7a82-a52d-196f10575459`

## Artifact policy

- Real user catalog and sessions: forbidden and not used.
- Test catalog resources: temporary directories created by unit tests only.
- Shared `.debug-journal.md`: not read or modified by this lane.
- Native Windows/macOS/SSH/IME evidence: remains unexecuted unless a real matching runtime is exercised.

## Baseline hypotheses

- H1: optional layout preference fields are absent from the TypeScript and Rust catalog contracts, so legacy defaults and range clamping are not represented at the shared store boundary.
- H2: `CatalogStore.save()` launches each save independently, so an earlier slow completion can overwrite or report success after a newer snapshot.
- H3: backend catalog loading maps malformed/unreadable input to an error without a structured recovery contract, while a caller can subsequently save a blank catalog over the original.
- H4: backend saving writes the destination directly, so interruption can expose a partial file and concurrent saves are not serialized by the frontend contract.

## Artifacts to clean

- None. Test-owned temporary directories must self-clean.

## Confirmed findings

- H1 confirmed by failing-first TypeScript tests: preference getters/setters did not exist. Green tests now cover defaults and clamps.
- H2 confirmed by source and deferred-promise reproduction: the previous store launched independent best-effort saves. The queue now serializes and reports success only after the latest snapshot.
- H3 confirmed by source: backend load converted all read/parse failures to `Catalog::default()`. Load now distinguishes missing, corrupt, and unreadable; native invoke rejection also blocks frontend persistence.
- H4 confirmed by source: backend wrote the destination directly. Storage now writes and syncs a same-directory temporary file, uses platform replacement with Windows backup restoration, and preserves every readable existing original before confirmed recovery, including valid bytes after a transient native load failure.

## Validation

- Red targeted tests: exit 1 with three expected missing-contract failures.
- Green targeted tests: exit 0, 8/8 pass.
- Full unit: final exit 0, 188/188 pass.
- Scoped build: exit 0, 68 modules transformed. Final shared build: exit 2 on concurrent `main.ts` and `term/lifecycle.ts` type errors outside this lane.
- Repeated targeted run: 20 runs, zero failures.
- Rust/runtime/native checks: UNEXECUTED as detailed in `04-catalog-preferences.md` and `06-persistence.md`.
