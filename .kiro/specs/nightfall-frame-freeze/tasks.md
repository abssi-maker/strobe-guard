# Implementation Plan: Nightfall Frame Freeze

## Overview

Tasks follow the bugfix workflow: exploration tests first (Property 1), preservation tests (Property 2), then the fix in phases A (budget work off the frame path), B (animation loop resilience) and C (maximum-storm decision change, gated on user confirmation), then a checkpoint and a commit.

## Tasks

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Budget Work On The Frame Path, Dying Loop, Calm Maximum Storm
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: The freeze is deterministic. Scope the properties to the concrete scenarios: enter the manor (120 000 ms candle plus first storm events), default storm 35 steady state, and Storm 70
  - Add a counting wrapper (test-only) around effect rendering and `meter.sample()` so budget work units per `render()` call are measured without wall-clock time
  - Freeze test (core, `packages/strobe-guard/tests/`): for each of the three scenarios, drive `compositor.add()` and `compositor.render()` and assert work units per `render()` <= `FRAME_WORK_BOUND` (from isBugCondition: `budgetWorkUnits(registered, effectsAdded) > FRAME_WORK_BOUND`)
  - Add a guard that effects actually rendered (frames changed) before asserting bounds, so the property cannot pass vacuously
  - Loop test (Nightfall, `apps/nightfall/tests/`): mount `mountGameScreen` with a fake `requestAnimationFrame`, make `compositor.render` or `updateRoom` throw once, and assert another frame is scheduled (from isBugCondition: `renderThrows AND NOT nextFrameScheduled`)
  - Maximum storm test: 8 000 ms at storm 100 asserts `maxGeneralPerSecond >= 2` and `<= 3`, `maxRedPerSecond <= 3`, and that frames changed (from expectedBehavior: 2 to 3 general flashes per second). Extend `apps/nightfall/tests/stormBudgetRegression.test.ts` or add a sibling file
  - Add a profiling test that logs each effect's original and adjusted `startMs` at storm 100, and which constraint set each shift (`requiredShiftFrames`, candle block, boundary rule). Output is documentation for task 5, not an assertion
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Freeze test, loop test and maximum-storm test FAIL (this is correct - it proves the bug exists)
  - Document counterexamples found (for example "render() after adding the candle runs about 7 000 frame simulations", "no requestAnimationFrame after a throw", "storm 100 reports 1 general flash per second")
  - Mark task complete when tests are written, run, and failures are documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Budget Decisions, Notices, Determinism, Report Shape And Teardown
  - **IMPORTANT**: Follow observation-first methodology
  - Copy the current legacy budget (`createFlashBudget().adjust()` and its helpers, `adjustFull`, `scheduleEffects`, `appendScheduledEffects`, `simulateReport`) from `packages/strobe-guard/src/budget.ts` as of the unfixed commit (use git history) into `packages/strobe-guard/tests/legacyBudget.ts` as a test-only oracle. Nothing under `src/` may import it
  - Observe on UNFIXED code: the oracle and the real `adjust()` return the same list for random lightning, glitch and candle lists, including lists of 32 and 33 effects and lists registered in several batches
  - Observe: lists that pass the original check come back untouched with no Ghost notice
  - Observe: a real budget change gives one notice per `adjustmentId`, and an unchanged re-render gives none (existing `NF-R7-PT2` behavior)
  - Observe: two compositors fed the same list and timestamps give identical frames
  - Observe: `meter.report()` shape is `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`
  - Observe: escape, candle-out and `destroy()` cancel the animation frame, remove listeners, destroy the Ghost and compositor, and navigate to the matching result screen
  - Write property-based tests (shared arbitraries from `tests/arbitraries.ts`, `numRuns: 100`, 30 s timeout) for: decision equality with the oracle (same count, order, kinds, durations and `startMs`), never-removed (count and order preserved), never-exceed-limits (at most 3 general and 3 red flashes in any rolling second, with a guard that frames changed), pass-through, determinism and report shape
  - Add a pinned case for the 32 to 33 effect threshold
  - Add Nightfall tests for teardown and notice semantics where existing tests do not already cover them
  - Verify these tests PASS on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [ ] 3. Fix for budget work on the frame path (Phase A, core, decision-preserving)
  - **Not done (deferred):** The Nightfall-side fix (4 s candle segments plus the guarded frame loop) brought measured frame gaps from up to 2.9 s down to 350 ms or less, and the core rewrite (3.1-3.6) was deferred.

  - [ ] 3.1 Add meter snapshot and restore, and reuse luminance buffers
    - In `packages/strobe-guard/src/meter.ts`, add internal `snapshot()` and `restore()` for the general, red and area detector state. Keep them off the public `Meter` interface and off `index.ts`
    - Replace the per-sample `Float64Array(5184)` allocation in `MeterEngineImpl.sample()` with two preallocated buffers that swap. Reported values must stay bit-identical
    - Add unit tests: restore then continue equals an uninterrupted run, on synthetic luminance sequences at 30, 60 and 120 fps, including pairs that straddle a one-second boundary, for the general, red and area trackers
    - _Bug_Condition: isBugCondition(input) where budgetWorkUnits(registered, effectsAdded) > FRAME_WORK_BOUND_
    - _Expected_Behavior: expectedBehavior(result) from design, work per render() <= FRAME_WORK_BOUND_
    - _Preservation: reported values and the report shape are unchanged_
    - _Requirements: 2.2, 3.4, 3.5_

  - [ ] 3.2 Memoize segment luminance and stream placement state in the budget
    - In `packages/strobe-guard/src/budget.ts`, cache the per-frame mean-luminance array from `renderSegment()` per `(effect, startMs)` in a `WeakMap`, so the 7 200-frame candle renders once
    - Replace `flashTimesOf(candidateTrace)` over the whole trace and the `trace.slice()` copy with a detector snapshot at the end of the placed trace, continued over padding, segment and trailing black frame
    - Add unit tests: same `(effect, startMs)` returns the same array, different start times do not collide, and streaming placement equals whole-trace placement
    - _Bug_Condition: isBugCondition(input) where budgetWorkUnits(registered, effectsAdded) > FRAME_WORK_BOUND_
    - _Expected_Behavior: expectedBehavior(result) from design_
    - _Preservation: adjusted list equals the legacy oracle for the same list and configuration_
    - _Requirements: 2.2, 3.2, 3.4_

  - [ ] 3.3 Add the checkpointed, resumable, work-bounded simulation session
    - Replace the from-zero `simulateReport()` with a session that keeps checkpoints every K frames (K around 30), restores the checkpoint at or before the earliest new start, and simulates forward
    - Stop early at the first checkpoint whose meter state equals the stored one with no new effect ahead, and reuse cached tail maxima. If convergence does not occur, continue to the horizon in chunks. Idle stretches feed one black frame
    - Expose `advance(maxWorkUnits)` returning whether the epoch finished, `forceComplete()`, and an `@internal` work-unit counter for tests
    - Add unit tests: convergence early-out returns the same report as simulating to the horizon, `advance(n)` never exceeds `n` work units, `forceComplete()` finishes the epoch
    - _Bug_Condition: isBugCondition(input) where budgetWorkUnits(registered, effectsAdded) > FRAME_WORK_BOUND_
    - _Expected_Behavior: expectedBehavior(result) from design, bounded work per advance()_
    - _Preservation: drained result equals the legacy oracle_
    - _Requirements: 2.1, 2.2, 3.2, 3.4_

  - [ ] 3.4 Move budget work out of `compositor.add()` into bounded steps in `render()`
    - In `packages/strobe-guard/src/compositor.ts`, make `add()` append to `registered` and a pending list and record an epoch request, with no budget work
    - Make `render()` call `session.advance(FRAME_WORK_BOUND)` before painting. Paint the adjusted list from the last finished epoch, plus pending effects that cannot wait
    - Hold pending effects until their epoch finishes. If `timestampMs` reaches a pending effect's `startMs` first, call `forceComplete()` so the effect is never missing
    - Compute `changedByBudget` and the `lastEmittedAdjusted` comparison only when an epoch finishes, using `sameEffect()`. A real change yields one notice with an increasing `adjustmentId`. Unchanged effects yield none
    - Coalesce epochs: effects that arrive mid-epoch start the next epoch from the checkpoint, not from zero
    - Add unit tests: a held effect is visible no later than its start frame, and every effect is rendered exactly once through `compositor.add`
    - _Bug_Condition: isBugCondition(input) where effectsAdded.length > 0 AND budgetWorkUnits > FRAME_WORK_BOUND_
    - _Expected_Behavior: expectedBehavior(result) from design_
    - _Preservation: Ghost notice semantics, determinism, report shape, public API of five exports_
    - _Requirements: 2.1, 2.2, 3.1, 3.3, 3.4, 3.5_

  - [ ] 3.5 Verify bug condition exploration test (freeze part) now passes
    - **Property 1: Expected Behavior** - Budget Work Stays Off The Frame Path
    - **IMPORTANT**: Re-run the SAME freeze test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior for enter-the-manor, default storm 35 and Storm 70
    - **EXPECTED OUTCOME**: Freeze test PASSES (confirms the freeze is fixed). The loop test and the maximum-storm test stay as they are until their own tasks
    - _Requirements: 2.1, 2.2, 2.4_

  - [ ] 3.6 Verify preservation tests still pass
    - **Property 2: Preservation** - Budget Decisions, Notices, Determinism, Report Shape And Teardown
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - The differential test against `tests/legacyBudget.ts` must pass after the epoch is drained
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [ ] 4. Fix for the unprotected animation loop (Phase B, Nightfall)

  - [x] 4.1 Schedule the next frame first and guard the fallible work
    - In `apps/nightfall/src/screens/game.ts`, inside `frame()`, call `requestAnimationFrame(frame)` right after the `destroyed` and `released` checks and store the id in `rafId`
    - Wrap the reducer, `registerEvents`, `compositor.render()` and `updateRoom()` in `try`/`catch`. On error, skip the rest of that frame and count it. After a fixed number of consecutive failures, log once and stop retrying the failing call, but keep the loop and the candle clock running
    - Keep the session-end check (`escaped` or `candleOut`) outside the `catch`, still calling `finish()` and returning without rescheduling, so cancel and cleanup are unchanged
    - Add tests: frames N + 1 onward still run after a throw on frame N, the candle timer keeps updating, and escape, candle-out and destroy still cancel `rafId`
    - _Bug_Condition: isBugCondition(input) where input.renderThrows AND NOT nextFrameScheduled(input)_
    - _Expected_Behavior: expectedBehavior(result) from design, next frame scheduled and the failing frame skipped_
    - _Preservation: teardown behavior and result-screen navigation_
    - _Requirements: 2.5, 3.6_

  - [ ] 4.2 Verify bug condition exploration test (loop part) now passes
    - **Property 1: Expected Behavior** - The Animation Loop Survives A Failing Frame
    - **IMPORTANT**: Re-run the SAME loop test from task 1 - do NOT write a new test
    - **EXPECTED OUTCOME**: Loop test PASSES (confirms the loop survives a throw)
    - _Requirements: 2.5_

  - [ ] 4.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Teardown And Routing
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 3.6, 3.7_

- [ ] 5. Phase C gate: decide the maximum-storm change (needs user confirmation)
  - **Not done (deferred):** The Nightfall-side fix (4 s candle segments plus the guarded frame loop) brought measured frame gaps from up to 2.9 s down to 350 ms or less, and the core rewrite was deferred. Phase C and the max-storm 2-3 flashes/s change were deferred as well.
  - Phase C is separate from Phases A and B because it may change what the budget decides, which bugfix.md 2.2 otherwise forbids
  - Run the profiling test from task 1 against the Phase A and B code and record which mechanism limits maximum storm to 1 general flash per second: candle blocking, serial slots, overlap merge, or the boundary rule
  - Present the finding and the proposed change to the user, with the affected decisions and the expected flashes per second, and **wait for the user's explicit confirmation** before writing any decision-changing code. Use the `user_input` tool for this
  - If the profile shows the cause is outside the budget (for example strike spacing in `apps/nightfall/src/logic/storm.ts`), propose that change instead and keep budget decisions frozen
  - If neither change reaches 2 flashes per second, leave decisions alone, set the lower bound in the maximum-storm test to the value the profile proves reachable, and record the reason in the test file
  - _Requirements: 2.2, 2.3_

  - [ ] 5.1 Implement the confirmed Phase C change
    - Only start after the user has confirmed task 5. Skip this sub-task if the user declines or the profile shows nothing to change
    - Apply the confirmed option only: treat a solo-flash-free ambient effect (the candle) as non-serialized and keep its original start, or align `requiredShiftFrames()` with the meter's rolling-window condition, or change the strike spacing in `storm.ts`. The verification step must still measure the combined output, and any verification failure falls back to the current placement
    - Document the decision change in a comment next to the code and in the maximum-storm test, and update the differential test from task 2 so it covers only lists outside the Phase C scope
    - Never remove or dim an effect. Preserve effect count and order. Keep combined output at or below 3 general and 3 red flashes in any rolling one-second window, or within the area exception
    - _Bug_Condition: isBugCondition(input) where stormValue = STORM_MAX AND measuredGeneralPerSecond < 2 AND budgetCouldAllow(registered, 2)_
    - _Expected_Behavior: expectedBehavior(result) from design, 2 to 3 general flashes per second at maximum storm_
    - _Preservation: limits, effect count and order, notice semantics, determinism_
    - _Requirements: 2.3, 3.2, 3.3, 3.4_

  - [ ] 5.2 Verify bug condition exploration test (maximum storm part) now passes
    - **Property 1: Expected Behavior** - Maximum Storm Uses The Budget The Limit Allows
    - **IMPORTANT**: Re-run the SAME maximum-storm test from task 1 - do NOT write a new test
    - **EXPECTED OUTCOME**: Test PASSES with `maxGeneralPerSecond` in 2 to 3 (or the documented reachable value from task 5), `maxRedPerSecond <= 3`, and frames changed
    - _Requirements: 2.3, 2.4_

  - [ ] 5.3 Verify preservation tests still pass
    - **Property 2: Preservation** - Limits, Order, Notices And Determinism
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions outside the confirmed Phase C scope)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.7_

- [x] 6. Checkpoint - Ensure all tests pass
  - Run `pnpm test` from the repo root and `pnpm typecheck` in `packages/strobe-guard`. All core tests (15 files, 111 tests at last count, plus new ones) and all Nightfall tests must pass, including `tests/combined.property.test.ts` and the maximum-storm regression tests
  - Run `pnpm build` and confirm `packages/strobe-guard/src/index.ts` still exports only `createCompositor`, `effects`, `createMeter`, `checkMedia` and `Ghost`
  - Confirm nothing under `src/` imports `tests/legacyBudget.ts`
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 2.4, 3.7_

- [-] 7. Commit the changes with explicit paths
  - Run `git status` and review the changed files. Do not stage unrelated files
  - Stage with `git add <path> <path> ...` listing each changed file explicitly. Expected paths: `packages/strobe-guard/src/budget.ts`, `packages/strobe-guard/src/meter.ts`, `packages/strobe-guard/src/compositor.ts`, `packages/strobe-guard/tests/legacyBudget.ts`, the new and changed core tests, `apps/nightfall/src/screens/game.ts`, the new and changed Nightfall tests, `apps/nightfall/src/logic/storm.ts` only if task 5.1 changed it, and `.kiro/specs/nightfall-frame-freeze/` spec files
  - Do NOT use `git add -A` or `git add .`
  - Commit with a message that names the three fixes (budget work off the frame path, loop resilience, and Phase C only if it shipped)
  - Do NOT push
  - _Requirements: 3.7_

## Notes

- Work units, not wall-clock time, are the primary bound in tests. Wall-clock checks are secondary and loose.
- Every effect keeps going through `compositor.add(effect)`. Do not export anything new from `packages/strobe-guard/src/index.ts`. The public API stays at the five exports.
- Phase C changes budget decisions. It is separate from Phases A and B and needs the user's explicit confirmation before any decision-changing code is written (see task 5).
- Use "checks against the WCAG 2.3.1 flash limits" wording in any user-facing text or test names. Never claim output is harmless.
- `tests/combined.property.test.ts` passes today per bugfix.md 3.7. Any failure in it is a real regression.
