# Timer Type Integration Evidence

## Task Summary
Resolved timer handle conversion TS2352 in `src/term/lifecycle.ts` (line 108) by properly isolating injected `scheduleDelay`/`cancelDelay` handles from default runtime timer APIs (`globalThis.setTimeout` / `globalThis.clearTimeout`).

## Root Cause Analysis
When Node.js ambient types are present alongside DOM types, `globalThis.setTimeout` can resolve to `NodeJS.Timeout` while DOM `clearTimeout` expects `number`. Attempting to cast `handle as number` fails with `TS2352` because `DelayHandle` includes `() => void` which has no overlap with `number`. Unsafe double-casting (`as unknown as number`) or `as any` violates type safety invariants.

## Solution
In `src/term/lifecycle.ts` around line 108:
- Injected branch: When `this.dependencies.scheduleDelay` is defined, the returned `handle` (`DelayHandle`) is retained and cancelled via `this.dependencies.cancelDelay?.(handle)`.
- Default branch: When `scheduleDelay` is not defined, `globalThis.setTimeout(delayed, 5_000)` is used and cancelled via `globalThis.clearTimeout(handle)`. No casts, double-casts, `as any`, or `@ts-ignore` / `@ts-expect-error` are used.
- Preserves injectable `scheduleDelay`/`cancelDelay` and the default 5-second delay behavior.

## Verification
- `npx tsc --noEmit`: exit 0 (0 errors)
- `node --test tests/paneLifecycle.test.ts`: exit 0 (6 passed, 0 failed, 0 skipped, 6 total)

## Source Snapshot
- `src/term/lifecycle.ts` SHA-256: `1E3172B809AEFFD18056330F2A48713B79F257DD176CBB83431F6330292729C0`
- Source State: FROZEN

## DoneClaim
Task scope completed: `src/term/lifecycle.ts` timer integration verified clean under `npx tsc --noEmit` and `node --test tests/paneLifecycle.test.ts` with 6/6 tests passing.
