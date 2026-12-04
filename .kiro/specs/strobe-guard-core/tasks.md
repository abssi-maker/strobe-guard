# Implementation Plan: Strobe Guard Core

## Overview

Implement the browser-only shared core in ten top-level tasks, using one source module per concern and one test file per module. TypeScript is the implementation language throughout. The public surface is assembled incrementally so every non-deferred step can compile, and `src/index.ts` ends with exactly the five public values: `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`.

The meter is verified against an independently written `tests/referenceMeter.ts`, not against itself. Property tests use `fast-check` with `numRuns: 100`, a 30 s timeout, requirement ids in their names, and `Feature: strobe-guard-core, Property N: ...` tags. Every property that asserts a flash count on rendered output first asserts that consecutive frames actually changed.

Requirement 4 is deliberately not implemented by Tasks 1-9. `tests/combined.property.test.ts` remains unchanged and is the one expected failure, with fixed seed `1547233070` and the shrunk counterexample lightning at 0/414 ms plus glitch at 0/400/800 ms (4 general flashes). Task 10 is the handoff to the separate Bugfix Spec. A test run before Task 10 is healthy only when that file is the sole failure.

## Tasks

- [x] 1. Add effect values and the incremental public barrel
  - [x] 1.1 Create `src/effects.ts` with the opaque `Effect`/`EffectKind` types, internal symbol-keyed renderer hooks, frozen `effects.lightning({ startMs })` and `effects.glitch({ startMs, durationMs })` factories, and argument validation. Delegate to the existing `renderLightning` and `renderGlitch`; preserve seeded determinism and do not alter either existing renderer.
    - Verify: effects with the same options render identically; invalid options throw `RangeError`; rendered frames change.
    - _Requirements: 2.3, 9.2_
  - [x] 1.2 Reshape `src/index.ts` to remove legacy runtime exports of internal luminance, frame, flash-meter, and renderer modules. Export the available `effects` value and its public types now; later tasks add their own named exports as each module lands. Existing tests keep importing internals directly.
    - Verify: `pnpm build` and `pnpm typecheck` succeed and no app-facing paint or meter internals are exported.
    - _Requirements: 2.4, 9.1, 9.2_
  - [x]* 1.3 Create `tests/effects.test.ts` for factory validation, frozen values, delegation, non-vacuous effect rendering, and determinism across repeated renders.
    - Verify: the new unit tests pass; the existing effect property tests remain unchanged and passing.
    - _Requirements: 2.3, 9.2_

- [x] 2. Implement compositor-owned output and shared-frame rendering
  - [x] 2.1 Create `tests/fakeCanvas.ts` with a deterministic `HTMLCanvasElement`/`OffscreenCanvas` test double supporting `getContext('2d')`, `createImageData`, `putImageData`, and `getImageData`. Store real RGBA bytes and count paint/read calls so tests can prove one composite paint and one meter read per frame.
    - _Requirements: 2.1, 2.2_
  - [x] 2.2 Create `src/compositor.ts`: validate canvas/config, own the only screen-canvas paint path, reset one shared `RgbaFrame`, apply effects in registration order, reject invalid/decreasing timestamps before paint, and implement `add`, `render`, and `destroy`. Create the module-private canvas frame-session `WeakMap` and internal `subscribeToFrames` hook for Task 3; include the reserved config `budget` field but perform no budgeting. Keep the `RgbaFrame` type out of the public API.
    - Verify: construction failures leave the canvas unmodified; forged effects throw `TypeError`; effect order matches a manual left-to-right frame model.
    - _Requirements: 1.3, 2.1, 2.2, 2.3, 2.4, 8.3_
  - [x] 2.3 Export `createCompositor` and the `Compositor`/`StrobeConfig` types from `src/index.ts`.
    - _Requirements: 9.1, 9.2_
  - [x]* 2.4 Create `tests/compositor.test.ts` with Property 3 and exact error-path cases.
    - **Property 3: Composition is one shared frame in registration order, painted once.** Generate ordered effect lists and timestamps; compare canvas bytes with the manual shared-frame model, assert changed pixels for non-vacuity where effects render, and assert exactly one paint per `render` independent of effect count.
    - **Validates: Requirements 2.2, 2.3**
    - Verify: this test file passes and uses the `R2` requirement id in the property name.
    - _Requirements: 2.1, 2.2, 2.3, 10.3_

- [x] 3. Implement the shared meter engine, report, reference oracle, and budget boundary
  - [x] 3.1 Extend `src/flashMeter.ts` without changing transition/pairing semantics: track the earliest-occurring worst rolling one-second window when a new maximum is reached, do not replace it on later equal-count windows, initialise the first window on the first sample, and restore all window state on `reset()`. Preserve the existing public counter behaviour and tests.
    - Verify: hand-computed tie sequences select the earliest window; existing `flashMeter` tests still pass.
    - _Requirements: 3.2, 3.5, 3.6_
  - [x] 3.2 Create `src/meter.ts` with `createMeter`, the public `Meter`/`MeterReport`/`FlashWindow` types, and an internal `MeterEngine` shared with media. Implement automatic frame-session subscription plus manual `sample(timestampMs)`, one `getImageData` read per sample, general counting via `FlashMeter`, red-flash pairing using the 0.8 red-ratio and 0.2 CIE 1976 UCS edges, per-pixel flashing-area accounting against the scaled 341 x 256 rectangle, report assembly, and `reset()`. Use the clarified earliest-window tie rule and the shared pass predicate `(general <= 3 && red <= 3) || !areaExceeded`.
    - Verify: reports before any sample and after reset match the design's initial shape; one sample has zero flashes; canvas dimensions fix area scaling.
    - _Requirements: 1.2, 1.3, 2.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - [x] 3.3 Reserve the internal `src/budget.ts` boundary only: the `BudgetContext` and `FlashBudget.adjust` type contract using `Effect`, dimensions, and the internal meter engine. Export no runtime implementation and do not add it to the barrel. `tests/budget.test.ts` and all adjustment logic belong to Task 10.
    - Verify: the file contains types only and no effect is timed, softened, or removed.
    - _Requirements: 4.2_
  - [x] 3.4 Export `createMeter` and meter types from `src/index.ts`.
    - _Requirements: 9.1, 9.2_
  - [x] 3.5 Create the independent oracle `tests/referenceMeter.ts`. It must not import anything from `src/`: restate WCAG constants and geometry, compute luminance/red state/UCS distance/non-overlapping pairs/area directly, and use a naive scan of every closed 1000 ms interval. Resolve equal maxima to the earliest-occurring window, matching clarified Requirement 3.5.
    - Verify: the oracle accepts structural frame/sample objects only and shares no production constants or state.
    - _Requirements: 3.5, 10.2_
  - [x]* 3.6 Create `tests/meter.test.ts` with Properties 2, 4, 5, and 6 plus hand-computed threshold examples.
    - **Property 2: The area exception is a report-level pass rule.** Compare `areaExceeded` with the oracle and assert `withinLimits(report) === ((maxGeneralPerSecond <= 3 && maxRedPerSecond <= 3) || !areaExceeded)`.
    - **Validates: Requirements 1.2, 3.4**
    - **Property 4: The meter samples the composited canvas once per rendered frame.** Vary effect and render counts; prove sample count equals render count, independent of effect count, and each sample reads the composited canvas.
    - **Validates: Requirements 2.1, 2.2**
    - **Property 5: The meter report equals the independent reference model.** Compare all four report fields on generated frame sequences at 30/60/120 fps, including 0.10/0.80 luminance edges, 0.8 red-ratio and 0.2 UCS edges, flashes inside/outside the scaled rectangle, pairs straddling one-second boundaries, and multiple windows tied for the maximum. Assert the earliest tied window wins.
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 10.2, 10.4**
    - **Property 6: Reset restores a fresh meter.** After arbitrary sampled history, `reset()` must restore the initial report and subsequent samples must match a newly created meter.
    - **Validates: Requirements 3.6**
    - Include exact known-count sequences such as dark-light-dark pulses and threshold cases at 0.09/0.10/0.11, 0.79/0.80/0.81, red ratios 0.79/0.80/0.81, and UCS distances 0.19/0.20/0.21. Use the non-vacuous rendering guard before every rendered-output flash-count assertion.
    - _Requirements: 1.2, 2.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 10.3, 10.4_
  - [x]* 3.7 Create `tests/referenceMeter.test.ts` with Property 19 and hand-computed oracle examples.
    - **Property 19: The reference model's rolling maximum is correct.** Compare its maximum count and earliest worst window against a second brute-force scan of every closed 1000 ms interval over arbitrary flash timestamps.
    - **Validates: Requirements 10.2**
    - _Requirements: 10.2, 10.4_

- [x] 4. Add reduced-motion static rendering and live preference changes
  - [x] 4.1 Extend `src/effects.ts` with the internal static-render hook. Each effect uses the same deterministic renderer at fixed time `startMs + durationMs / 2`; do not use wall-clock time or `Math.random`.
    - Verify: each effect's static frame is byte-identical across repeated calls and normal rendering remains non-vacuous.
    - _Requirements: 8.1, 8.2_
  - [x] 4.2 Extend `src/compositor.ts` with `config.reducedMotion` override and `matchMedia('(prefers-reduced-motion: reduce)')` support, including legacy listeners where needed. A change only updates state; the next `render` uses the new mode without reconstruction. Reduced mode calls every effect's static renderer and still paints/samples once per render.
    - Verify: unavailable `matchMedia` defaults to false; preference toggles apply on the immediately following frame; `destroy()` removes listeners.
    - _Requirements: 8.1, 8.2, 8.3_
  - [x]* 4.3 Extend `tests/compositor.test.ts` with Properties 15 and 16.
    - **Property 15: Reduced-motion output is a static frame.** For arbitrary effect lists and sample times, assert all reduced-motion frames are byte-identical and the meter reports zero general/red flashes. First render the same effects normally and assert changed pixels so the property cannot pass on blank output.
    - **Validates: Requirements 8.1, 8.2, 10.3**
    - **Property 16: A preference change applies on the next frame.** Toggle a fake media query in both directions and assert the first frame after each toggle equals the corresponding static or animated frame without recreating the compositor.
    - **Validates: Requirements 8.3**
    - _Requirements: 8.1, 8.2, 8.3, 10.3_

- [~] 5. Checkpoint - verify the pre-media baseline
  - Run `pnpm typecheck`, `pnpm build`, and the test suite. Every test must pass except `tests/combined.property.test.ts`, whose fixed-seed 4-flash counterexample remains expected. Confirm no budget/softening implementation has been added. Ask the user if questions arise.

- [ ] 6. Add local GIF decoding and media reporting
  - [~] 6.1 Add pinned development-only tooling for GIF decode/fixtures (`gifuct-js` for the bundled fallback and `gifenc` for test fixtures). Configure Vite so the fallback is bundled into the library output; `package.json` must still ship no runtime dependencies.
    - Verify: lockfile and offline install remain consistent; built output contains the fallback without an external runtime import.
    - _Requirements: 5.3, 9.3, 9.4_
  - [~] 6.2 Create `src/media.ts` with `checkMedia(file)` and the decode stage. Select `ImageDecoder` when GIF is supported, otherwise the fallback decoder, and retry once through fallback if ImageDecoder fails. Preserve frame order, RGBA content, and durations; normalise zero/absent delays to 100 ms. Composite fallback patches with GIF disposal methods 0-3 and binary transparency. Feed decoded frames to the shared `MeterEngine` at cumulative frame-start timestamps and return the source `{ report }`. Release decoder/frame resources and use no network API.
    - Verify: empty/invalid/non-GIF inputs reject with the designed errors; Node tests can exercise the fallback without a canvas.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 9.3_
  - [~] 6.3 Export `checkMedia` and `MediaCheckResult` from `src/index.ts`.
    - _Requirements: 9.1, 9.2_
  - [~] 6.4 Create `tests/gifFixtures.ts` to generate small palette-safe GIFs with known frames and explicit durations, plus a fake `ImageDecoder` that replays the same known sequence for WebCodecs-path tests.
    - _Requirements: 5.3, 10.4_
  - [ ]* 6.5 Create `tests/media.test.ts` with Properties 9 and 10 and decode/error examples.
    - **Property 9: Media reports match the reference model.** For generated GIFs with known content and durations, compare `checkMedia(file).report` field-by-field with `tests/referenceMeter.ts` at cumulative frame-start timestamps.
    - **Validates: Requirements 5.1, 5.2, 10.2**
    - **Property 10: Both decode paths preserve frames and durations.** For generated GIFs, fake ImageDecoder and fallback decoding must return the same frame count, order, full-frame pixels, and per-frame durations.
    - **Validates: Requirements 5.3**
    - Replace `fetch` and `XMLHttpRequest` with throwing spies during checks; cover unsupported MIME, undecodable data, empty frames, and decoder-resource cleanup.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 10.2_

- [ ] 7. Add verified slowed GIF versions
  - [~] 7.1 Extend `src/media.ts` with the deterministic duration-rewrite stage. Parse GIF blocks, change/insert only GCE delays, preserve image descriptors, palettes, LZW data, frame count, order, and content, and retry with increasing factors up to the GIF duration cap. Skip slowdown when counters pass or the area exception applies. Every candidate returned as `slowedVersion` must first be re-decoded and re-measured; never return an unverified or still-over-limit blob. Return the source report alongside a verified slowed blob and throw `MediaSlowdownError` if no verified result is possible.
    - Verify: non-GCE bytes remain intact; a report-only result carries no frame-preservation claim.
    - _Requirements: 6.1, 6.2, 6.3_
  - [ ]* 7.2 Extend `tests/media.test.ts` with Properties 11 and 12.
    - **Property 11: A returned slowed version passes and preserves every frame.** Generate over-limit GIFs for which the area exception does not apply and assert a `slowedVersion` is returned. Conditional on `slowed_version_returned`, re-decode the blob and assert source frame count, order, pixels, durations each greater than or equal to source with at least one strictly greater, and a measured report within the limits or area exception. Do not apply these guarantees to report-only results.
    - **Validates: Requirements 6.1, 6.2**
    - **Property 12: Within-limit media has no slowed version.** For GIFs already within limits or covered by the area exception, assert `slowedVersion` is omitted.
    - **Validates: Requirements 6.3**
    - Include a case proving the returned blob itself was re-decoded and verified rather than trusting the slowdown calculation.
    - _Requirements: 6.1, 6.2, 6.3_

- [ ] 8. Add the theme-neutral Ghost guide
  - [~] 8.1 Add `happy-dom` as a pinned development-only dependency for the Ghost test file's DOM environment; keep the default Vitest environment as Node and keep library imports DOM-safe.
    - Verify: non-DOM test files still run in Node and importing `src/index.ts` does not touch `document`.
    - _Requirements: 7.5, 9.3_
  - [~] 8.2 Create `src/ghost.ts` with a pure internal `buildGhostMessage(report)` and the public `Ghost` class. Produce exactly one sentence and one action, include counters, worst window and area status, and use the wording "checks against the WCAG 2.3.1 flash limits". Fail guidance must say to lengthen attack, lower peak, or shorten pulses, never remove content or claim medical harmlessness. Render an open shadow root with `role="status"`, `aria-live="polite"`, `part="container"/"sentence"/"action"`, `data-strobe-ghost`, and `data-status`; expose the documented CSS custom properties and `::part` hooks. Implement `update()` and `destroy()`.
    - Verify: latest report wins after repeated updates; no DOM access occurs at module scope; construction without a usable Document throws `GhostEnvironmentError`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [~] 8.3 Export `Ghost` and `GhostOptions`/`GhostMessage` types from `src/index.ts`.
    - _Requirements: 9.1, 9.2_
  - [ ]* 8.4 Create `tests/ghost.test.ts` using the per-file DOM pragma, with Properties 13 and 14.
    - **Property 13: Ghost messages have one sentence, one action, required wording, and safe guidance.** For arbitrary reports assert the phrase, counters, window and area status are present; wording contains no absolute harmlessness/medical claim; and a failing report with `areaExceeded` directs lengthening attack, lowering peak, or shortening pulses rather than removal.
    - **Validates: Requirements 7.1, 7.2, 7.4**
    - **Property 14: Ghost renders the latest report and exposes styling hooks.** Apply arbitrary report sequences and assert text/action/`data-status` correspond to the last report, while the shadow root exposes all documented parts and CSS custom properties.
    - **Validates: Requirements 7.3, 7.5**
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

- [ ] 9. Finalise the five-export package and traceability checks
  - [~] 9.1 Audit `src/index.ts` and `vite.config.ts` so the final runtime surface is exactly `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`, with supporting types exported using `type`. Keep all renderers, frame helpers, luminance maths, `FlashMeter`, random, meter engine, and budget internals out of the barrel. Build one browser-compatible ES module plus declarations with no runtime dependencies or network calls.
    - Verify: `pnpm build` succeeds and `dist/` contains the single ES module entry and declarations; the fallback decoder is bundled.
    - _Requirements: 2.4, 9.1, 9.2, 9.3, 9.4_
  - [ ]* 9.2 Create `tests/publicApi.test.ts` with Properties 17 and 18.
    - **Property 17: The public surface is exactly the five-value API.** Assert every required public name exists with the expected runtime type and every internal name (`FlashMeter`, `renderLightning`, `renderGlitch`, `createFrame`, `fillFrame`, `paintFrame`, `relativeLuminance`, `mulberry32`, and the budget boundary) is absent.
    - **Validates: Requirements 9.1, 9.2**
    - **Property 18: Shipped source is browser-only and offline.** Scan every `src/**/*.ts` file for `node:` imports, `require(`, `fetch(`, and `XMLHttpRequest`; smoke-test the one-ES-module build, declaration output, bundled fallback, and absence of runtime dependencies.
    - **Validates: Requirements 9.3, 9.4**
    - _Requirements: 2.4, 9.1, 9.2, 9.3, 9.4_
  - [ ]* 9.3 Create `tests/traceability.test.ts` with Property 20 for the implemented baseline: scan `tests/**/*.test.ts` for requirement ids R1-R3 and R5-R9 and check the shared non-vacuous-rendering guard convention. Explicitly report R4 as deferred rather than silently omitting it; Task 10 extends this check to R4 when its named tests land. Also assert the preserved combined baseline keeps fixed seed `1547233070`.
    - **Property 20: Requirement-linked tests are discoverable.** Every non-deferred requirement has at least one test whose name includes its id, rendered-output flash-count properties use the non-vacuous guard, and the expected-failure seed remains fixed. Task 10 removes the R4 deferral and requires the complete R1-R9 set.
    - **Validates: Requirements 10.1, 10.3, 10.5, 10.6**
    - Verify: `pnpm typecheck`, `pnpm build`, and all tests except the expected combined property failure pass. Keep `combined.property.test.ts` unchanged.
    - _Requirements: 10.1, 10.3, 10.5_

- [ ] 10. Requirement 4 handoff - shared flash budget via separate Bugfix Spec
  - **Execution boundary:** Tasks 10.1-10.6 are the final Requirement 4 work and are performed only through the separate Bugfix Spec. No earlier task may implement budget adjustment. Preserve the expected failing combined property until this task begins.
  - [~] 10.1 In the Bugfix Spec, implement `FlashBudget.adjust` in `src/budget.ts` as the only place that changes effect timing/intensity. Reproduce the seed `1547233070` counterexample first (lightning 0/414 ms plus glitch 0/400/800 ms, 4 general flashes), then design deterministic softening/stretching that coordinates all effects as one budget, preserves effect count/order, and never removes content. Adjust timing/intensity only until combined output passes or the area exception applies.
    - Verify: the counterexample measures within limits and every registered effect is still present in its original order.
    - _Requirements: 4.1, 4.2, 4.3_
  - [~] 10.2 Wire the budget once in `src/compositor.ts` between registration and rendering, applying the same deterministic adjustment for the same config/effect list. Keep the public API unchanged.
    - Verify: two identical renders produce identical adjusted effects and composited frames.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_
  - [ ]* 10.3 Create `tests/budget.test.ts` with Properties 7 and 8.
    - **Property 7: The shared budget preserves and coordinates every effect.** For generated configs/effect lists, assert adjusted effect count/order equals the input and combined metered output is within limits or covered by the area exception. Use the non-vacuous rendering guard before flash-count assertions.
    - **Validates: Requirements 4.1, 4.2, 4.3**
    - **Property 8: Budget adjustment is deterministic.** Render the same config/effect list twice and assert identical adjusted effects and composited frames.
    - **Validates: Requirements 4.4**
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 10.3_
  - [~] 10.4 Keep the general `tests/combined.property.test.ts` property and its fixed seed. Once the budget makes it pass, add the named regression `R1/R4: combined overrun lightning 0/414 + glitch 0/400/800 stays within budget`, documenting seed `1547233070` and the original 4-flash failure. Never skip, delete, or weaken the general property.
    - Verify: both the fast named regression and the general property pass and assert non-vacuous rendering before the flash-count assertion.
    - _Requirements: 1.1, 1.3, 4.1, 10.3, 10.6_
  - [ ]* 10.5 Extend `tests/traceability.test.ts` to require named tests for R4 as well, completing the R1-R9 discoverability check while retaining the R10.5/R10.6 baseline and regression-seed assertions.
    - **Property 20 (completed): Requirement-linked tests are discoverable.** Require every requirement R1-R9 to have a named test, preserve non-vacuous rendering guards, and retain the fixed-seed counterexample as a named regression.
    - **Validates: Requirements 10.1, 10.3, 10.5, 10.6**
    - _Requirements: 10.1, 10.3, 10.5, 10.6_
  - [~] 10.6 Final checkpoint - run `pnpm typecheck`, `pnpm build`, and `pnpm test`. The complete suite, including the previously expected combined-property failure, must now pass. Ask the user if questions arise.

## Notes

- Optional `*` sub-tasks are the property/unit test additions and can be skipped only for a faster MVP; the implementation tasks they verify remain mandatory. The R4 optional tests belong to Task 10's Bugfix Spec, not an earlier implementation.
- Keep the existing luminance, frame, random, lightning, glitch, and flash-meter implementations and tests. Extend them only where the design requires it.
- All shipped code remains browser TypeScript with no Node-only imports, network calls, runtime dependencies, app-specific styling, or medical guarantees. Use the wording "checks against the WCAG 2.3.1 flash limits".
- Clarified Requirement 3.5 is normative throughout: tied maximum-count rolling windows resolve to the earliest-occurring window in both implementation and oracle.
- Clarified Requirement 6.2 is normative throughout: frame count/order/content/duration-extension guarantees apply only when `slowedVersion` is actually returned, and every returned slowed blob is re-decoded and re-measured before use.
- `.config.kiro` is preserved unchanged.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "2.1"] },
    { "id": 2, "tasks": ["1.3", "2.2"] },
    { "id": 3, "tasks": ["2.3", "3.1"] },
    { "id": 4, "tasks": ["2.4", "3.2", "3.5"] },
    { "id": 5, "tasks": ["3.3", "3.4", "3.6", "3.7"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3"] },
    { "id": 9, "tasks": ["5"] },
    { "id": 10, "tasks": ["6.1"] },
    { "id": 11, "tasks": ["6.2", "6.4"] },
    { "id": 12, "tasks": ["6.3"] },
    { "id": 13, "tasks": ["6.5"] },
    { "id": 14, "tasks": ["7.1"] },
    { "id": 15, "tasks": ["7.2"] },
    { "id": 16, "tasks": ["8.1"] },
    { "id": 17, "tasks": ["8.2"] },
    { "id": 18, "tasks": ["8.3"] },
    { "id": 19, "tasks": ["8.4"] },
    { "id": 20, "tasks": ["9.1"] },
    { "id": 21, "tasks": ["9.2", "9.3"] },
    { "id": 22, "tasks": ["10.1"] },
    { "id": 23, "tasks": ["10.2"] },
    { "id": 24, "tasks": ["10.3", "10.4"] },
    { "id": 25, "tasks": ["10.5"] },
    { "id": 26, "tasks": ["10.6"] }
  ]
}
```
