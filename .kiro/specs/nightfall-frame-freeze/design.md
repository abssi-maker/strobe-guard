# Nightfall Frame Freeze Bugfix Design

## Overview

Nightfall freezes for 1.5 to 2.9 s whenever the shared flash budget recalculates. The cause is in `packages/strobe-guard/src/budget.ts` and `compositor.ts`: `compositor.add()` marks the budget dirty, and the next `compositor.render()` runs `budget.adjust()` synchronously. For any list of 32 effects or fewer, `adjust()` re-simulates the whole timeline from t = 0 to the end of the latest effect plus one second. Nightfall registers a 120 000 ms candle flicker on its first frame, so every re-simulation covers about 7 260 frames of 96 x 54 pixels. That is far more than one frame interval.

A second, separate defect is in `apps/nightfall/src/screens/game.ts`. The animation loop requests the next frame only after `compositor.render()` and `updateRoom()` succeed, so any throw leaves the canvas frozen for good.

A third symptom is that maximum storm reports 1 general flash per second where up to 3 are allowed. Reading the code did not prove a cause. The design therefore treats it as a profile-first task and keeps it apart from the decision-preserving performance fix.

The fix has three parts, in this order:

1. **Phase A, decision-preserving performance fix (core).** Replace the from-zero re-simulation with memoized, checkpointed, resumable budget work. Cap the work done per `render()` call and hold back effects whose schedule is not final yet. The budget returns the same adjusted effect list it returns today for the same effect list and configuration.
2. **Phase B, loop resilience (Nightfall).** Schedule the next frame before doing fallible work, and recover or skip a failing frame.
3. **Phase C, over-softening at maximum storm (core, profile-gated).** Change a budget decision only where a profile shows the current decision is more conservative than the limit requires. The combined output still checks against the WCAG 2.3.1 flash limits.

Every effect still goes through `compositor.add(effect)`. The public API stays at the five exports. All new code is `@internal` and is not re-exported from `src/index.ts`.

## Hypothesis Check Against the Code

| Hypothesis | Verdict | Evidence |
|---|---|---|
| H1: full re-simulation on each add | **Confirmed** | `compositor.add()` sets `budgetDirty = true`. `render()` then calls `budget.adjust()` on the whole list. For 32 effects or fewer, `adjust()` calls `adjustFull()`. That runs `simulateReport()` over the original list, `scheduleEffects()` if it is over the limit, then `simulateReport()` again on the result. `simulateReport()` loops `grid.at(index)` from 0 to `lastEndMs + 1000`, renders every effect and calls `meter.sample()` on each frame. The horizon is 121 000 ms, which is about 7 260 frames of 5 184 pixels. `MeterEngineImpl.sample()` allocates a new `Float64Array(5184)` and linearises three channels per pixel on every frame. |
| H1, extra cost sources | **Confirmed** | `scheduleEffects()` calls `renderSegment()` for the candle once per placement attempt, which is a 7 200-frame render each time. It also calls `flashTimesOf(candidateTrace)` over the whole trace on every iteration and copies the trace with `trace.slice()`. The incremental path for more than 32 effects (`appendScheduledEffects`) avoids some of this, but it still calls `simulateReport()` over the whole list on every add until the list is first found over the limit. |
| H2: unprotected animation loop | **Confirmed in the code, reachability unproven** | In `frame()` in `game.ts`, `rafId = requestAnimationFrame(frame)` is the last statement. `compositor.render()`, the meter sampling it triggers (a listener called inside `render()`) and `updateRoom()` have no `try` or `catch` around them. `render()` throws `RangeError` on a non-finite or decreasing timestamp, and an exception in a meter listener aborts the rest of `render()`. Normal `requestAnimationFrame` timestamps are monotonic, so this path is probably not the cause of the measured 1.5 to 2.9 s gaps. Those are long tasks, not a stopped loop. |
| H3: over-softening at maximum storm | **Not confirmed by reading, plausible mechanisms found** | See Hypothesized Root Cause 3. A profile of the placements at maximum storm decides it. |

At default storm (35) strikes are 720 ms apart and at 70 they are 360 ms apart. Each strike lasts 340 ms. Both lists pass the original check, so the scheduler is not used. The freeze at those settings is the simulation cost alone. At maximum (gap 180 ms) strikes overlap and the original list is over the limit, so the earliest-fit scheduler runs.

## Glossary

- **Bug_Condition (C)**: A frame path on which budget work, or an exception, stops the animation loop for 100 ms or more, or a maximum-storm session where the budget reports fewer general flashes per second than the limit allows.
- **Property (P)**: Every gap between animation frames is under 100 ms, budget work per `render()` stays under a fixed bound, the loop survives a throwing frame, and maximum storm reaches 2 to 3 general flashes per second.
- **Preservation**: Existing budget decisions, determinism, Ghost notice semantics, the report shape and teardown behaviour that must not change.
- **Legacy budget**: The current `createFlashBudget().adjust()` in `budget.ts`. It is kept as a test-only oracle.
- **Epoch**: One run of budget work for one snapshot of the registered effect list. An epoch ends when the adjusted list for that snapshot is complete.
- **Held effect**: An effect that has been registered but whose epoch has not finished. The compositor does not render it until the epoch finishes or its start time arrives.
- **Work unit**: One simulated frame (one effect-composite pass plus one meter sample), or one candidate-placement render of one frame. Work units are the deterministic bound used by tests.
- **Checkpoint**: A snapshot of meter detector state (general, red and area state) and the time-grid index at a frame boundary.
- **Convergence**: Resumed simulation reaches a frame whose meter state equals the cached state at the same frame. Everything after it matches the cached result, so the rest is reused.
- **Frontier**: The latest frame index the budget has simulated for the current epoch.
- **`compositor.render()`**: The per-frame entry point in `compositor.ts`.
- **`createFlashBudget().adjust()`**: The budget entry point in `budget.ts`.
- **`frame()`**: The `requestAnimationFrame` callback in `apps/nightfall/src/screens/game.ts`.

## Bug Details

### Bug Condition

The bug manifests in three places. First, `render()` runs `budget.adjust()` synchronously, and that call costs time proportional to the whole schedule length, not to the newly added effect. Second, `frame()` in `game.ts` leaves the loop unscheduled if any call before the final `requestAnimationFrame` throws. Third, at maximum storm the scheduled output stays below the number of flashes the limit allows.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type FrameInput
         { effectsAdded: Effect[]       // registered since the last render
           registered: Effect[]         // full list including the 120000 ms candle
           stormValue: number
           renderThrows: boolean }
  OUTPUT: boolean

  freeze  := input.effectsAdded.length > 0
             AND budgetWorkUnits(input.registered, input.effectsAdded) > FRAME_WORK_BOUND
  loopDies := input.renderThrows AND NOT nextFrameScheduled(input)
  calm    := input.stormValue = STORM_MAX
             AND measuredGeneralPerSecond(input.registered) < 2
             AND budgetCouldAllow(input.registered, 2)

  RETURN freeze OR loopDies OR calm
END FUNCTION
```

`budgetWorkUnits` for the legacy budget is roughly `(lastEndMs + 1000) / frameDurationMs` per simulation, so about 7 260 frames per `adjustFull()` simulation, run up to twice per dirty render.

### Examples

- **Enter the manor.** The first frame registers the storm events plus a candle effect with `startMs: 0, durationMs: 120000`. The next `render()` simulates 7 260 frames and the screen freezes for about 1.6 s. Expected: the first paint completes in under 100 ms.
- **Default storm (35), steady state.** A new lightning is added every 720 ms. Each add dirties the budget and the next render re-simulates the whole list. The screen freezes for about 1.5 s again and again. Expected: no frame gap of 100 ms or more.
- **Storm slider to 70.** Strikes are now 360 ms apart, so more effects are pending and the simulation is longer. The screen freezes for about 2.9 s. Expected: no frame gap of 100 ms or more.
- **Maximum storm (100).** The page stays smooth, but the meter shows 1 general flash per second. Expected: 2 to 3, never more than 3, in any rolling one-second window.
- **Throwing frame.** `updateRoom()` or `compositor.render()` throws once. Today no further frame is scheduled and the canvas stays frozen. Expected: the loop keeps running and the failing frame is skipped.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Every effect is registered through `compositor.add(effect)`, and the compositor owns the only canvas that reaches the screen. No app code draws to the canvas.
- For a given effect list and configuration, the budget returns the same adjusted list as today. It preserves effect count and order and only moves start times. It never removes or dims an effect.
- The Ghost shows its one-sentence message once per real budget change, and shows nothing when effects pass unchanged.
- The same effect list and configuration render identical frames. There is no `Math.random` and no wall-clock input to any decision.
- `meter.report()` keeps the shape `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`.
- Ending a session by escape or candle-out, or destroying the screen, cancels the animation frame, removes listeners, destroys the Ghost and compositor, and navigates to the matching result screen.
- The public API of `strobe-guard` stays at `createCompositor`, `effects`, `createMeter`, `checkMedia` and `Ghost`.
- All existing core tests (15 files, 111 tests at last count) and Nightfall tests keep passing.

**Scope:**
All inputs where a frame completes within the work bound and no exception occurs are unaffected, and the budget's adjusted list for them is identical to the legacy result. This includes:
- Lists that pass the original check (effects returned untouched).
- Lists the legacy scheduler adjusts, once the epoch has finished.
- Media checking, Banshee Chat and the lightning, glitch and candle renderers.

Phase C is the one deliberate exception. It may change decisions only for lists where a profile shows the legacy placement is more conservative than needed, and it has its own property and its own tests.

## Hypothesized Root Cause

1. **Full re-simulation on every add (H1, confirmed).** `adjustFull()` and the `<= 32` branch of `adjust()` simulate from t = 0 to the horizon on every dirty render. Cost grows with the longest effect (the 120 s candle), not with the size of the change. Contributing costs:
   - `MeterEngineImpl.sample()` allocates a `Float64Array` per frame and runs per-pixel linearisation.
   - `scheduleEffects()` re-renders the 7 200-frame candle on each placement and re-runs `flashTimesOf()` over the whole trace on each iteration.
   - The decision runs inside `render()`, so it sits on the frame path.

2. **No guard around the frame (H2, confirmed in code).** `frame()` reschedules only on the success path. The exception sources are `render()` range checks, a throwing meter listener, `updateMeterPanel()` DOM work, and a budget error such as an effect that lacks the retarget hook.

3. **Over-softening at maximum storm (H3, to be confirmed by profile).** Candidate mechanisms from reading `scheduleEffects()`:
   - **Blocking candle.** The scheduler places effects in `startMs` order and treats each as a non-overlapping segment, so `candidateFrame = max(originalFirstFrame, trace.length)`. The candle has `startMs: 0` and a 120 000 ms duration. It sorts ahead of every strike after the first one, and its trace segment pushes later strikes behind its end. The non-overlap assumption is wrong for a layer that runs underneath everything else.
   - **Serial slots.** Even without the candle, each lightning occupies 340 ms plus one trailing black frame, so serial placement cannot exceed about 2.9 flashes per second. Any extra spacing from frame quantisation or the one-second boundary lowers that.
   - **Overlap merge.** `compositeLightning` takes the brightest envelope, so overlapping strikes at 180 ms gaps merge into fewer luminance reversals than the scheduler's per-effect trace assumes. The verification step then measures a different trace than the one the scheduler planned against.
   - **Boundary rule.** `requiredShiftFrames()` demands `flash[i + 3] - flash[i] > 1000`, which is stricter than the meter's rolling-window check by up to one frame per flash group.

   The first mechanism is the leading suspect. It must be confirmed by logging the placements for the maximum-storm scenario before any decision is changed.

4. **Tension between requirements 2.2 and 2.3.** Requirement 2.2 says the fix must not change what the budget decides. Requirement 2.3 asks for more flashes at maximum storm, which is a decision change if H3 holds. The design resolves this by splitting the work: Phase A proves decision equality against the legacy oracle, and Phase C is a separate, explicit change with its own property and tests. If the profile shows that H3 is caused by something outside the budget (for example the strike spacing in `storm.ts`), Phase C changes that instead and the budget decisions stay frozen.

## Correctness Properties

Property 1: Bug Condition - Budget work stays off the frame path

_For any_ sequence of `compositor.add()` and `compositor.render()` calls in the enter-the-manor, default-storm (35) and Storm-70 scenarios, including the 120 000 ms candle, the fixed compositor SHALL do at most `FRAME_WORK_BOUND` work units of budget work in each `render()` call, and every gap between animation frames SHALL be under 100 ms.

**Validates: Requirements 2.1, 2.2**

Property 2: Preservation - Budget decisions are unchanged by the incremental budget

_For any_ effect list and configuration, once the incremental budget has finished its epoch for that list, its adjusted list SHALL equal the legacy budget's adjusted list: the same count, the same order, the same kinds and durations, and the same `startMs` for every effect. A held effect SHALL never be left unrendered once its start time is reached.

**Validates: Requirements 2.2, 3.2, 3.4**

Property 3: Bug Condition - Maximum storm uses the budget the limit allows

_For any_ maximum-storm session of at least 8 000 ms, the combined composited output SHALL reach at least 2 general flashes in some rolling one-second window whenever the limit allows it, and SHALL never exceed 3 general flashes or 3 red flashes in any rolling one-second window, or exceed the area exception.

**Validates: Requirements 2.3, 2.4, 3.2**

Property 4: Bug Condition - The animation loop survives a failing frame

_For any_ frame in which `compositor.render()`, the meter sampling, or `updateRoom()` throws, the fixed `frame()` SHALL still schedule the next animation frame (unless the session has ended) and SHALL skip or recover the failing frame, so the loop keeps running.

**Validates: Requirements 2.5**

Property 5: Preservation - Routing, notices, determinism and teardown

_For any_ input where no frame-path overrun and no exception occurs, the fixed code SHALL route every effect through `compositor.add`, emit exactly one Ghost notice per real budget change and none for unchanged effects, return identical output for identical lists, keep the report shape `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`, and clean up on escape, candle-out and destroy exactly as before.

**Validates: Requirements 3.1, 3.3, 3.4, 3.5, 3.6, 3.7**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct. None of this changes the five exports.

**File**: `packages/strobe-guard/src/budget.ts`

**Function**: `createFlashBudget`, `adjustFull`, `scheduleEffects`, `appendScheduledEffects`, `simulateReport`

**Specific Changes**:
1. **Memoize segment luminance.** Cache the per-frame mean-luminance array of `renderSegment()` per `(effect, startMs)` in a `WeakMap`. Rendering is deterministic, so a cached value equals a fresh one. The 7 200-frame candle is rendered once per session instead of once per placement attempt.
2. **Streaming placement state.** Replace `flashTimesOf(candidateTrace)` over the whole trace with a detector snapshot taken at the end of the placed trace. A candidate continues the detector from the snapshot over the padding, segment and trailing black frame. The check `maxInAnyWindow(...) <= 3` only needs the last three previous flash times plus the new ones, because earlier windows were already accepted. This removes the `trace.slice()` copy and the whole-trace rescans.
3. **Checkpointed, resumable simulation.** Replace the from-zero `simulateReport()` with a session that keeps checkpoints every K frames (K around 30). When effects are appended with earliest start S, it restores the checkpoint at or before S and simulates forward. It stops early at the first checkpoint where the meter state equals the stored one and no new effect remains ahead. The cached tail maxima then supply the rest of the report. If convergence does not occur, it continues to the horizon in chunks. Idle stretches with no active effect feed one black frame, which is exact because black is constant.
4. **Work-bounded stepping.** Give the session `advance(maxWorkUnits)`, returning whether the epoch finished, plus `forceComplete()`. Work units are counted in the session and exposed on an `@internal` counter for tests.
5. **Reuse the meter allocation.** Stop allocating a `Float64Array` per frame in the budget's own simulation path (see the `meter.ts` change below). The values must stay bit-identical to the current ones.
6. **Keep the legacy functions.** Move the current `adjustFull` path to `tests/legacyBudget.ts` as a test-only oracle, copied from git history. Nothing in `src/` depends on it.

**File**: `packages/strobe-guard/src/meter.ts`

**Function**: `MeterEngineImpl`, `AreaTracker`, `RedFlashTracker`, `createMeterEngine`

**Specific Changes**:
1. **Snapshot and restore.** Add internal `snapshot()` and `restore()` for the general, red and area detector state. Keep them off the public `Meter` interface and off `index.ts`.
2. **Reuse luminance buffers.** Keep two preallocated `Float64Array` buffers and swap them, instead of allocating one per sample, so the budget's simulation produces no per-frame garbage. Reported values stay the same.

**File**: `packages/strobe-guard/src/compositor.ts`

**Function**: `createCompositor` (`add`, `render`)

**Specific Changes**:
1. **Move budget work out of `add` and into bounded steps.** `add()` appends to `registered` and to a pending list, and records a new epoch request. It does no budget work.
2. **Step per render.** `render()` calls `session.advance(FRAME_WORK_BOUND)` before painting. It paints `adjustedEffects` from the last finished epoch, plus any pending effect that cannot wait.
3. **Hold pending effects.** A pending effect is not rendered until its epoch finishes. If `timestampMs` reaches a pending effect's `startMs` first, `render()` calls `forceComplete()` so the effect is never silently missing. Nightfall schedules strikes 1 000 ms ahead, so forced completion is rare and cheap after changes 1 to 3.
4. **Keep notice semantics.** Compute `changedByBudget` and the `lastEmittedAdjusted` comparison only when an epoch finishes, using the existing `sameEffect()` rule. A real change still yields one notice with an increasing `adjustmentId`, and unchanged effects yield none.
5. **Coalesce epochs.** If more effects arrive during an epoch, finish the current epoch and start the next one from its checkpoint instead of restarting from zero.

**File**: `apps/nightfall/src/screens/game.ts`

**Function**: `frame` inside `mountGameScreen`

**Specific Changes**:
1. **Schedule first.** Call `requestAnimationFrame(frame)` at the top of `frame()`, after the `destroyed` and `released` checks, and store the id in `rafId`. `finish()` and `release()` already cancel `rafId`.
2. **Guard the fallible work.** Wrap the reducer, `registerEvents`, `compositor.render()` and `updateRoom()` in `try`/`catch`. On error, skip the rest of that frame and count it. After a fixed number of consecutive failures, log once and stop retrying the same call, but keep the loop and the clock running.
3. **Keep teardown intact.** The session-end check (`escaped` or `candleOut`) runs outside the `catch` and still calls `finish()` and returns without rescheduling, so the cancel and cleanup behaviour is unchanged.

**File**: `apps/nightfall/src/logic/storm.ts` or `packages/strobe-guard/src/budget.ts` (Phase C only, chosen by profile)

**Specific Changes**:
1. **Profile first.** Add a test-only script that logs the placements and the flash timestamps for the maximum-storm scenario, and which constraint (`requiredShiftFrames`, candle block, boundary rule) set each shift.
2. **If the candle blocks strikes.** Treat an effect whose solo trace has no general flashes and does not exceed the area limit as an ambient layer. Do not serialize it, and keep it at its original start. The verification step still measures the combined output, and any failure falls back to the current placement. This changes budget decisions, so it ships only with Property 3's tests and a documented note.
3. **If the boundary rule is stricter than the meter.** Align `requiredShiftFrames()` with the meter's rolling-window condition, as long as the verification step still passes.
4. **If neither changes the result.** Leave decisions alone and record the finding in the test file. Property 3 then stays at the limit the profile proves reachable.

## Testing Strategy

### Validation Approach

The strategy is two-phase: first reproduce the freeze and the low flash rate on unfixed code with deterministic work counters, then check the fix against the legacy budget and the limits. Wall-clock timing is a secondary, generous check only, because it varies by machine. The primary bound is work units. Property tests use shared arbitraries, `numRuns: 100`, a 30 s timeout and a fixed seed where a failure must be reproducible, and each test names its requirement id. Each test asserts that the effect actually rendered before it asserts a flash count.

### Exploratory Bug Condition Checking

**Goal**: Surface counterexamples that demonstrate the bug BEFORE implementing the fix. Confirm or refute the root cause analysis. If we refute, we will need to re-hypothesize.

**Test Plan**: Count work units in the legacy budget (a counting wrapper around `EFFECT_RENDER` calls and `meter.sample()` calls) for the three Nightfall scenarios, and log placements at maximum storm. Run on the UNFIXED code.

**Test Cases**:
1. **Enter the manor**: add the candle (`0`, `120000`) and the first storm events, call `render()` once, and count work units (will exceed the bound on unfixed code).
2. **Default storm steady state**: simulate 30 s at storm 35, add one strike per 720 ms, render each frame, and record the per-render maximum (will exceed the bound on unfixed code).
3. **Storm 70**: set the slider to 70 after 5 s and record the per-render maximum (will exceed the bound on unfixed code).
4. **Maximum storm placements**: run 8 000 ms at storm 100 and print each effect's original and adjusted `startMs` (expected to show strikes held behind the candle, or serial slots, if H3 is right).
5. **Throwing frame**: stub `updateRoom` or `compositor.render` to throw once and check whether another `requestAnimationFrame` is registered (will fail on unfixed code).

**Expected Counterexamples**:
- Budget work in one `render()` of about 7 000 frame simulations (H1).
- No further `requestAnimationFrame` call after a throw (H2).
- Maximum-storm strikes delayed far past their original start times, or measured at 1 flash per second (H3).
- Possible causes: whole-horizon simulation, candle re-rendering per placement, whole-trace flash rescans, candle serialization, the strict boundary rule.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed code produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := fixedFrame(input)
  ASSERT budgetWorkUnits(result) <= FRAME_WORK_BOUND
  ASSERT nextFrameScheduled(result)
  ASSERT stormValue(input) != STORM_MAX OR generalPerSecond(result) IN [2, 3]
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does NOT hold, the fixed code produces the same result as the original code.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT legacyBudget.adjust(input.registered) = fixedBudgetDrained(input.registered)
END FOR
```

**Testing Approach**: Property-based testing is recommended for preservation checking because:
- It generates many effect lists automatically across lengths, start times, kinds and overlaps.
- It catches boundary cases, such as strikes exactly 1 000 ms apart or on the 32-effect threshold, that hand-written examples miss.
- It gives a strong guarantee that decisions are unchanged outside Phase C.

**Test Plan**: Observe the legacy budget on lists of lightning, glitch and candle effects first, then assert that the drained incremental budget returns the identical list.

**Test Cases**:
1. **Differential decision test**: for random lists of lightning, glitch and candle effects (including lists longer than 32 and lists registered in several batches), the drained fixed budget equals the legacy result field by field.
2. **Pass-through test**: lists that pass the original check come back untouched, with no notice.
3. **Notice test**: a real change yields one Ghost message per distinct `adjustmentId`, and an unchanged re-render yields none (the existing `NF-R7-PT2` behaviour).
4. **Determinism test**: two compositors fed the same list and timestamps produce identical frames.
5. **Teardown test**: escape, candle-out and `destroy()` cancel the frame and remove listeners as before.

### Unit Tests

- Segment-luminance cache: same `(effect, startMs)` returns the same array, and different start times do not collide.
- Detector snapshot and restore: restore then continue equals an uninterrupted run, on synthetic luminance sequences at 30, 60 and 120 fps, including pairs that straddle a one-second boundary.
- Meter engine snapshot and restore for the general, red and area trackers, on hand-computed sequences.
- Convergence early-out returns the same report as simulating to the horizon.
- `advance(n)` never exceeds `n` work units, and `forceComplete()` finishes the epoch.
- A held effect becomes visible no later than its start frame.
- `frame()` keeps scheduling after a throw, and stops after escape or candle-out.

### Property-Based Tests

- Decision equality with the legacy oracle over random effect lists (Property 2), with numRuns 100 and the existing shared arbitraries, plus a pinned case for the 32 to 33 effect threshold.
- Per-render work bound over random add/render interleavings that include the 120 000 ms candle (Property 1). Assert `workUnitsInRender <= FRAME_WORK_BOUND` for every render, and assert the schedule is complete after draining.
- Never-exceed-limits over random lists at any storm value: combined output stays at or below 3 general and 3 red flashes per rolling second (Property 3, upper bound), with a guard that frames actually changed.
- Never-removed: effect count and order are preserved for every adjusted list.

### Integration Tests

- **Frame-gap regression, three scenarios (R2.4).** Enter the manor, default storm (35) and Storm 70, each driven through the real `mountGameScreen` with a fake `requestAnimationFrame` clock. Assert the work-unit bound per frame. Also assert a loose wall-clock bound (for example under 50 ms per frame) as a secondary signal, marked as machine dependent.
- **Maximum-storm regression (R2.4).** Extend `stormBudgetRegression.test.ts` with an 8 000 ms run at storm 100 that asserts `maxGeneralPerSecond >= 2` and `<= 3`, `maxRedPerSecond <= 3`, `isWithinFlashLimits(report)`, and that frames changed. If Phase C only reaches the limit the profile proves reachable, the lower bound is set to that value and the reason is noted in the test.
- **Loop resilience.** Mount the game screen, make `compositor.render` throw on frame N, and assert that frames N + 1 onward still run and the candle timer keeps updating.
- **Full suites.** `pnpm test` keeps all core and Nightfall tests green, including `tests/combined.property.test.ts`, which passes today and is now a real regression guard.
- **Wording.** User-facing text keeps saying that Nightfall "checks against the WCAG 2.3.1 flash limits". It never claims output is harmless.
