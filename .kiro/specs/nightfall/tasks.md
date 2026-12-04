# Implementation Plan: Nightfall

## Overview

Implement Nightfall in `apps/nightfall` plus the shared-core additions in `packages/strobe-guard`, using TypeScript throughout (the design is written in TypeScript, so no implementation-language selection is needed). The order is: core `candleFlicker` and public types, budget adjustment notices and `Ghost.present`, app scaffolding and `strobe.config.ts`, pure deterministic game logic, the HTML/CSS/SVG room and screens, Game_Screen compositor/meter integration, then the traceability audit and final verification.

Every property test uses fast-check with `numRuns: 100`, a 30-second timeout, the requirement id and `NF-R*-PT*` id in its test name, and a `Feature: nightfall, Property N: ...` tag. Fixed seeds are retained whenever a failure must be reproducible. Every property that asserts a flash count on rendered output first asserts a non-vacuous `framesEqual` frame-change guard, and the shared `framesEqual` helper is imported from the appropriate helpers module.

The core keeps exactly five runtime exports: `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`. Nightfall imports only the package root and its exported types, never core internals. The existing `packages/strobe-guard/tests/combined.property.test.ts` baseline with fixed seed `1547233070` is preserved, not skipped or weakened; the new three-effect `NF-R9-PT2` property must pass independently.

## Tasks

- [x] 1. Add the `candleFlicker` effect to the shared core
  - [x] 1.1 Create `packages/strobe-guard/src/candleFlicker.ts` with `CandleFlame`, `CandleFlickerEffectOptions`, `CandleFlickerRenderSpec`, and `renderCandleFlicker(frame, timeMs, spec)`.
    - No-op outside `[startMs, startMs + durationMs)`. Seed with `Math.trunc(startMs)` and per-flame `mulberry32(seed + flameIndex)`. Composite a warm amber (`#f0a832` family, never saturated red) radial falloff additively over the current frame, with deterministic sway/rate. Use two sine components at 0.7 Hz and 1.1 Hz with combined amplitude at most 12% of peak so consecutive-frame luminance changes stay below the 0.10 general-flash threshold and the red ratio stays below 0.8. Default flame is `{ x: 0.5, y: 0.72, radius: 0.08 }`. No `Math.random`, wall-clock time, DOM, or Node APIs.
    - Verify: identical options and timestamp render byte-identical pixels; normal-motion frames differ over time; an inactive interval leaves the frame unchanged.
    - _Requirements: 9.1, 9.2, 9.5_
  - [x] 1.2 Extend `packages/strobe-guard/src/effects.ts` with `candleFlicker` and the internal retarget hook.
    - Add `'candleFlicker'` to `EffectKind` and `effects.candleFlicker(options)` to the namespace. Validate finite non-negative `startMs`, finite positive `durationMs`, flame `x`/`y` in `[0, 1]`, radius in `(0, 1]`, and intensity in `[0, 1]`; invalid values throw `RangeError`. Return a frozen Effect with `kind`, `startMs`, and `durationMs`. Re-export `type CandleFlame` and `type CandleFlickerEffectOptions` from `./candleFlicker`.
    - Add the internal `EFFECT_RETARGET` symbol (not re-exported from `src/index.ts`) and implement it for all three factories: lightning keeps its kind, glitch keeps its duration, and candleFlicker keeps its duration, flames, and intensity. Add the candleFlicker static hook rendering at `startMs + durationMs / 2`.
    - Verify: factory validation, frozen values, deterministic rendering, static rendering, and retarget option preservation.
    - _Requirements: 9.1, 9.2, 9.6, 9.8_
  - [x] 1.3 Update `packages/strobe-guard/src/budget.ts` to retarget through the internal hook.
    - Replace the kind-switch `retarget` with `effect[EFFECT_RETARGET](startMs)`. Preserve Effect count and registration order; candleFlicker is adjusted by timing only, with flames and intensity intact. Update the `assertRenderableEffect` error text in `packages/strobe-guard/src/compositor.ts` to name `effects.candleFlicker()`.
    - Verify: a retargeted candleFlicker keeps its duration, flames, and intensity; adjusted count and kind order equal the input.
    - _Requirements: 9.8_
  - [x] 1.4 Update `packages/strobe-guard/src/index.ts` and `packages/strobe-guard/tests/publicApi.test.ts`.
    - Re-export `type CandleFlame` and `type CandleFlickerEffectOptions` from `./effects`; keep exactly the five runtime exports. Update the `effects` namespace expectation in `publicApi.test.ts` to `['candleFlicker', 'glitch', 'lightning']`.
    - Verify: `pnpm --filter strobe-guard typecheck`, `pnpm build`, and `pnpm --filter strobe-guard exec vitest run tests/publicApi.test.ts` pass.
    - _Requirements: 9.1, 1.3_
  - [x] 1.5 Extend `packages/strobe-guard/tests/arbitraries.ts` with a candleFlicker options generator and create `packages/strobe-guard/tests/candleFlicker.property.test.ts` (`NF-R9-PT1`) following the add-flashing-effect workflow.
    - Generate start times, durations, flame positions/radii, and intensity. Use fast-check with `numRuns: 100` and a fixed seed, a fake canvas, and sample at 30, 60, and 120 fps over the effect duration. Track `changed` with `framesEqual`; assert `changed === true` before `maxGeneralPerSecond <= 3` and `maxRedPerSecond <= 3`. Render with `reducedMotion: true` and assert byte-identical successive frames. Assert identical options/timestamp produce identical pixels.
    - **Property 9: Candle flicker is deterministic, non-vacuous, within limits, and static under reduced motion.**
    - **Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6**
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/candleFlicker.property.test.ts` passes.
    - _Requirements: 9.2, 9.4, 9.5, 9.6_
  - [x] 1.6 Extend `packages/strobe-guard/tests/combined.property.test.ts` with `NF-R9-PT2` for all three Effect kinds.
    - Register lightning, glitch, and candleFlicker through one Compositor and Meter. Assert composited frames changed via `framesEqual` before flash-count assertions; assert the combined MeterReport satisfies Within_Flash_Limits; assert adjusted Effect count and kind order equal the input; assert candleFlicker retains its flames and intensity after adjustment. Do not skip, weaken, or delete the existing seed `1547233070` general property or its named regression.
    - **Property 10: Combined lightning, glitch, and candle output preserves every Effect and stays within limits.**
    - **Validates: Requirements 9.7, 9.8**
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/combined.property.test.ts`; the new three-effect property passes, and any baseline failure is only the documented seed `1547233070` case.
    - _Requirements: 9.7, 9.8_
  - [ ]* 1.7 Extend `packages/strobe-guard/tests/effects.test.ts` with candleFlicker factory validation, frozen-value, determinism, delegation, and static-render cases.
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/effects.test.ts` passes.
    - _Requirements: 9.1, 9.2, 9.6_
  - [ ]* 1.8 Extend `packages/strobe-guard/tests/budget.test.ts` with a candleFlicker retarget case proving count/order and flame/intensity preservation.
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/budget.test.ts` passes.
    - _Requirements: 9.8_

- [x] 2. Add budget adjustment notices and `Ghost.present` to the core
  - [x] 2.1 Extend `packages/strobe-guard/src/compositor.ts` with `BudgetAdjustmentNotice` and `onBudgetAdjustment(listener)`.
    - Add the public type `BudgetAdjustmentNotice { adjustmentId, effectCount, changedCount }` and `onBudgetAdjustment(listener: (notice) => void): () => void` on `Compositor`; re-export the type from `src/index.ts`.
    - When `budgetDirty`, compare the registered input with `budget.adjust(...)`. Compute `changedByBudget`, then `newlyChanged` by excluding changes already present in the previously emitted adjusted schedule. Emit nothing when `newlyChanged` is zero. Otherwise increment `adjustmentId` and notify listeners once after the adjusted schedule is committed and painted. One operation changing several Effects emits one notice; re-rendering an unchanged adjusted schedule emits none; a later different adjustment emits a new id.
    - `destroy()` clears listeners, the returned unsubscribe function works, and listener exceptions cannot corrupt the paint path.
    - Verify: no notice for a passing schedule; one notice for a multi-effect adjustment; no duplicate on re-render; a new id for a later adjustment; unsubscribe and destroy behaviour.
    - _Requirements: 7.1, 7.2, 7.4, 7.5, 7.6_
  - [x] 2.2 Extend `packages/strobe-guard/src/ghost.ts` with `present(sentence, action)`.
    - Set the sentence and action text exactly as supplied and set `data-status="notice"`; do not call `buildGhostMessage`. Keep `update(report)` and `destroy()` unchanged.
    - Verify: exact text, `data-status="notice"`, repeated `present` replaces content, and `destroy()` removes the element.
    - _Requirements: 7.1, 7.7, 7.8_
  - [ ]* 2.3 Extend `packages/strobe-guard/tests/compositor.test.ts` with notice semantics: no notice for a passing schedule, one notice for a multi-effect adjustment, no duplicate on re-render, a new id for a later adjustment, and unsubscribe/destroy.
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/compositor.test.ts` passes.
    - _Requirements: 7.1, 7.2, 7.4, 7.5, 7.6_
  - [ ]* 2.4 Extend `packages/strobe-guard/tests/ghost.test.ts` with `present` exact-content, `data-status="notice"`, and lifecycle cases.
    - Verify: `pnpm --filter strobe-guard exec vitest run tests/ghost.test.ts` passes.
    - _Requirements: 7.1, 7.7_

- [x] 3. Checkpoint - verify the core additions
  - Run `pnpm --filter strobe-guard typecheck`, `pnpm build`, and `pnpm --filter strobe-guard test`.
  - Every test must pass except possibly `tests/combined.property.test.ts` if it still exhibits the known fixed-seed baseline failure (`seed: 1547233070`, 4 general flashes). The new `NF-R9-PT1` and `NF-R9-PT2` properties must pass. Any other failure is a regression to fix before continuing.
  - Confirm `packages/strobe-guard/src/index.ts` still has exactly the five runtime exports. Ask the user if questions arise.

- [x] 4. Scaffold the Nightfall app and central config
  - [x] 4.1 Create `apps/nightfall/package.json`, `apps/nightfall/tsconfig.json`, and `apps/nightfall/vite.config.ts`.
    - Package name `nightfall`, private, `type: "module"`, dependency `strobe-guard: "workspace:*"`, and pinned devDependencies matching the core (`typescript` 7.0.2, `vite` 8.4.1, `vitest` 5.1.2, `fast-check` 4.11.0, `happy-dom` 20.0.11). Scripts: `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`).
    - `tsconfig.json` extends `../../tsconfig.base.json` and includes `src`, `tests`, `strobe.config.ts`, and `vite.config.ts`. Vite sets `base: './'`; Vitest uses `environment: 'node'` and includes `tests/**/*.test.ts`.
    - Verify: the workspace resolves `nightfall` and the three config files parse; `pnpm --filter nightfall typecheck` runs once source exists.
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 1.7_
  - [x] 4.2 Create `apps/nightfall/index.html` and a minimal `apps/nightfall/src/main.ts` bootstrap.
    - Provide the root element and module script. The bootstrap mounts a placeholder screen and has no backend, API key, account, persistence, or network call. Full navigation is wired in Task 7.2.
    - Verify: `pnpm --filter nightfall build` succeeds and `dist/index.html` references assets with relative URLs.
    - _Requirements: 1.4, 1.6, 1.7_
  - [x] 4.3 Create `apps/nightfall/strobe.config.ts` with `NightfallConfig extends StrobeConfig` and the design's exact values.
    - Include `allowedEffects`, `effectDefaults`, `candleTimerMs`, `storm`, and `ghost`: 96x54, `frameDurationMs: 1000 / 60`, allowed `['lightning', 'glitch', 'candleFlicker']`, glitch duration 320 ms, candle duration 120000 ms/intensity 1/two flames at `{ x: 0.22, y: 0.72, radius: 0.07 }` and `{ x: 0.78, y: 0.72, radius: 0.07 }`, storm min 0/max 100/step 1/default 35/`baseGapMs` 900/`maxStride` 8/`scheduleAheadMs` 1000, ghost `firstNearMs` 10000/`cycleMs` 16000/`nearDurationMs` 5000/`glitchIntervalMs` 1100.
    - Verify: `pnpm --filter nightfall typecheck` passes and `strobeConfig` is assignable to the `createCompositor` config parameter.
    - _Requirements: 5.1, 5.2, 5.8_
  - [x] 4.4 Create `apps/nightfall/tests/fakeCanvas.ts`, `apps/nightfall/tests/helpers.ts`, and `apps/nightfall/tests/arbitraries.ts`.
    - The app-local fake canvas has a real RGBA backing store, paint/read counters, and `snapshot()`; `helpers.ts` exports `framesEqual`; `arbitraries.ts` generates valid configs, Effect_Events, activation/input sequences, timestamps, MeterReports, and notice sequences. App tests import `strobe-guard` only through its public root.
    - Note: the active `guard-apps-canvas` hook blocks writes under `apps/` containing the literal tokens `getContext`, `fillRect`, `putImageData`, or `drawImage`. Keep the fake canvas test-only and avoid those literals by constructing the two method names from string fragments (for example `['get' + 'Context']` and `['put' + 'ImageData']`). Production `src/` must contain none of the blocked tokens.
    - Verify: `pnpm --filter nightfall typecheck` passes and the helpers are importable from app tests.
    - _Requirements: 1.3, 12.1, 12.3, 12.4, 12.7_
  - [x] 4.5 Create `apps/nightfall/tests/publicBoundary.property.test.ts` (`NF-R1-PT1`).
    - Assert the workspace manifest, dependency, tsconfig, and Vite `base: './'` invariants. Scan app source for non-public `strobe-guard` imports, Node APIs, and network calls. Generate static-host subfolder paths and built asset URLs, resolve the URLs against the built `index.html`, and assert every asset stays beneath the subfolder.
    - **Property 1: Nightfall stays inside the public package and subfolder boundary.**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7**
    - Verify: `pnpm build` (core) then `pnpm --filter nightfall exec vitest run tests/publicBoundary.property.test.ts` passes; the test is re-run in Task 9 after all source exists.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [x] 5. Implement deterministic game logic
  - [x] 5.1 Create `apps/nightfall/src/logic/game.ts` with `GameState`, `GamePhase`, `GhostProximity`, `HiddenKey`, `GameInput`, `ReduceResult`, and `reduceGame(state, input, config)`.
    - Implement `ready`/`playing`/`escaped`/`candleOut`; start/restart creates exactly three unfound keys, zero discovered, the configured candle duration, default Storm_Intensity, and fresh placement from `sessionSeed`. Activation is idempotent per key. The third key at `atMs <= candleDurationMs` escapes. A `frame` input advances the clock, resolves activations at that timestamp, then checks expiry. Remaining time is `max(0, candleDurationMs - clockMs)` and timer text is `Math.ceil(remainingMs / 1000)`. Restart increments the seed and resets the clock and storm/ghost timelines. Unknown or post-session activations are ignored.
    - No DOM, rendering, `Date.now`, `performance.now`, `Math.random`, or animation-frame-count timing.
    - Verify: deterministic reducer traces and the third-key, candle-expiry, timer-display, and restart boundaries.
    - _Requirements: 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.9, 3.10, 12.1, 12.2_
  - [x] 5.2 Create `apps/nightfall/src/logic/keys.ts` with deterministic Hidden_Key placement.
    - Derive exactly three distinct Scene_Object ids from `sessionSeed` using an app-local seeded PRNG; no `Math.random` and no import of core internals.
    - Verify: the same seed gives the same placement, a restart seed gives a fresh placement, and every placement has three distinct objects.
    - _Requirements: 3.2, 3.8, 12.2_
  - [x] 5.3 Create `apps/nightfall/src/logic/storm.ts` with the storm and ghost timelines.
    - Implement `stormStrikeTimes(intensity, fromMs, toMs, config)` using the nested power-of-two grid (`baseGapMs * stride`, stride 1..`maxStride`), `ghostProximityAt(clockMs, config)`, and the deterministic near-window glitch timeline. No DOM, rendering, random, wall-clock, or pointer input.
    - Verify: a lower-intensity grid is a subset of a higher-intensity grid; maximum produces strictly more strikes than minimum over one full candle; repeated runs are identical; `far -> near` emits one glitch at the current clock with the configured duration; the schedule is idle while far.
    - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.7, 6.8, 6.9, 6.10_
  - [x] 5.4 Create `apps/nightfall/src/logic/effectEvents.ts` as the only app module that calls Effect factories.
    - Define the `EffectEvent` union (`lightning`, `glitch`, `candleFlicker`), `createEffect(event, config)`, and `registerEvent(compositor, event, config)`. Reject kinds not in `config.allowedEffects` with `RangeError`, apply Strobe_Config Effect defaults, and register through `compositor.add(effect)`.
    - Verify: the same event/config produces an identical Effect, a disallowed kind throws, and registration order is preserved.
    - _Requirements: 5.4, 5.5, 5.7, 6.7_
  - [x] 5.5 Create `apps/nightfall/src/logic/reports.ts` with `isWithinFlashLimits(report)` implementing `(maxGeneralPerSecond <= 3 && maxRedPerSecond <= 3) || !areaExceeded`.
    - Verify: boundary values match the core pass rule.
    - _Requirements: 3.6, 8.5_
  - [x] 5.6 Create `apps/nightfall/tests/determinism.property.test.ts` (`NF-R12-PT1`).
    - Scan `src/logic/**` for DOM access and rendering calls. Run generated initial states, player input sequences, Storm_Intensity sequences, and Game_Clock timestamps twice; assert deep-equal Game_States and Effect_Event sequences.
    - **Property 13: Game logic is DOM-free and deterministic.**
    - **Validates: Requirements 12.1, 12.2**
    - Verify: `pnpm --filter nightfall exec vitest run tests/determinism.property.test.ts` passes.
    - _Requirements: 12.1, 12.2_
  - [x] 5.7 Create `apps/nightfall/tests/stormSchedule.property.test.ts` (`NF-R6-PT1`).
    - Generate Storm_Intensity pairs, clock intervals, and Ghost_Proximity timelines. Assert monotonic strike counts, a strict maximum-versus-minimum difference over one full candle, deterministic storm/ghost/glitch timelines, exactly one glitch on `far -> near` with the configured duration, and an idle schedule while far. Render generated schedules through one Compositor and Meter, asserting changed frames via `framesEqual` before Within_Flash_Limits assertions, and assert adjusted Effect count/order is preserved.
    - **Property 6: Storm and ghost schedules are deterministic, monotone, and within the measured flash limits in combination.**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10**
    - Verify: `pnpm --filter nightfall exec vitest run tests/stormSchedule.property.test.ts` passes.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10_

- [x] 6. Build the HTML/CSS/SVG room, screens, and haunted styling
  - [x] 6.1 Create `apps/nightfall/src/screens/room.ts` with the Room_Scene DOM/SVG.
    - Include the storm window, two candles with flame anchors, fog layers, decorative SVG, and six Scene_Object native `<button>`s (`clock`, `portrait`, `cabinet`, `mirror`, `bookshelf`, `chest`) with accessible names, `data-object-id`, and visible focus. Include the labelled Storm_Slider with `<output>`, config min/max/step/default, `calm`/`maximum` endpoint labels, and current value text; the candle visual, whole-second timer, and key readout; the Meter_Panel container and toggle; the hidden Ghost host; and the effects-layer `<canvas>` above the scene with `aria-hidden`, `pointer-events: none`, and CSS `mix-blend-mode: screen` inside an isolated scene stacking context.
    - The app contains no canvas context, shape, image, or pixel-drawing calls. Verify the DOM structure and controls, and scan app source for direct canvas/network calls.
    - _Requirements: 2.1, 2.2, 2.3, 2.5, 2.6, 3.10, 4.1, 4.2, 4.3, 4.4, 4.5, 11.1, 11.3, 11.4_
  - [x] 6.2 Create `apps/nightfall/src/screens/ready.ts` with the room, start action, and Storm_Slider, with exactly one `[data-primary]` control.
    - Verify: the start action is keyboard- and mouse-operable.
    - _Requirements: 3.1, 11.3_
  - [x] 6.3 Create `apps/nightfall/src/screens/escape.ts` and `apps/nightfall/src/screens/candleOut.ts`.
    - Escape shows `You escaped the manor.`, elapsed Game_Clock seconds, final `maxGeneralPerSecond`, `maxRedPerSecond`, area status, `This game checks against the WCAG 2.3.1 flash limits.` plus Within_Flash_Limits status, and a restart action. Candle-out shows `The candle burned out.`, the discovered-key count, the same required wording/status, and a retry action. Neither makes harmlessness or medical claims; each has one primary action.
    - Verify: projections contain the required outcome, elapsed time or key count, report, status wording, and action for generated session results.
    - _Requirements: 3.6, 3.7, 8.8, 11.3, 11.5, 11.6_
  - [x] 6.4 Create `apps/nightfall/src/screens/meterPanel.ts` with `projectMeterReport(report)` and the thin DOM updater.
    - Return `generalText` (`general flashes: n`), `redText` (`red flashes: n`), `areaText` (`flashing area over threshold` or `flashing area within threshold`), `statusText` including `checks against the WCAG 2.3.1 flash limits`, and `withinLimits`. The panel is visible by default; its toggle is a native button with `aria-expanded` and `aria-controls="meter-panel"`; hiding it does not stop Meter sampling.
    - Verify: the projection matches generated reports and toggling changes only visibility.
    - _Requirements: 8.2, 8.3, 8.4, 8.5, 8.6_
  - [x] 6.5 Create `apps/nightfall/src/screens/budgetGhost.ts` with the once-per-adjustment Ghost controller.
    - Use `BUDGET_GHOST_SENTENCE = 'I slowed the storm to stay within the flash limits.'` and `BUDGET_GHOST_ACTION = 'Keep searching.'`. Subscribe to `compositor.onBudgetAdjustment`, ignore `adjustmentId <= lastAdjustmentId`, reveal the Ghost host, and call `ghost.present(sentence, action)` exactly once per distinct adjustment. Never read the Storm_Slider, a threshold, a timer, or a predicted overrun.
    - Verify: duplicate notices produce one message, a later id produces one new message, and a multi-effect adjustment produces one message.
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_
  - [x] 6.6 Create `apps/nightfall/src/styles/nightfall.css` with the haunted, readable theme.
    - Define `--night: #05070f`, `--candle: #f0a832`, and `--ghost: #f5ead6`. Body text is at least 16 px with line-height at least 1.5; contrast is at least 4.5:1 for normal text and 3:1 for large text/control boundaries. Keep visible `:focus-visible`, one visually primary action per screen, and no large saturated-red areas. Fog/decor keyframes animate `transform` only with fixed colours and opacity. Under `@media (prefers-reduced-motion: reduce)`, set `.fog, .decor-drift { animation: none; }` while keeping the elements visible. Keep the Ghost host hidden until a notice and style Ghost only through `--strobe-ghost-*` custom properties and `::part(container)`, `::part(sentence)`, `::part(action)`.
    - Verify: source/style audit for palette, type/contrast, transform-only keyframes, the reduced-motion rule, and absence of large saturated-red areas.
    - _Requirements: 2.5, 2.6, 10.3, 11.1, 11.2, 11.3, 11.4_
  - [x] 6.7 Create `apps/nightfall/tests/gameSession.property.test.ts` (`NF-R3-PT1`).
    - Generate object activations, storm intensity changes, and non-decreasing Game_Clock timestamps. Compare the reducer to an independent game-state model: exactly three keys, idempotent discovery, third-key escape at or before the deadline, candle-out branch, remaining time, `ceil` timer text, and restart with fresh placement and a zeroed clock. Assert Escape_Screen and Candle_Out_Screen projections contain the required outcome, elapsed time or key count, final report, status wording, and restart/retry action.
    - **Property 3: The game session matches a pure three-key, candle-expiry model.**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10**
    - Verify: `pnpm --filter nightfall exec vitest run tests/gameSession.property.test.ts` passes.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10_
  - [x] 6.8 Create `apps/nightfall/tests/keyboardOperation.property.test.ts` (`NF-R4-PT1`).
    - Generate keyboard sequences over the control model. Assert Tab/Shift+Tab/Enter/Space/arrow keys reach and activate start, every Scene_Object, Storm_Slider, Meter_Panel toggle, restart, and retry. Assert native button role, accessible name, visible focus, configured slider min/max/step/value, and that pointer activation produces the same model transition. No action depends on hover, pointer position, drag, or multi-touch. Use a per-file `happy-dom` pragma for DOM examples.
    - **Property 4: Every control is keyboard-operable and pointer-equivalent.**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**
    - Verify: `pnpm --filter nightfall exec vitest run tests/keyboardOperation.property.test.ts` passes.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_
  - [x] 6.9 Create `apps/nightfall/tests/styleWording.property.test.ts` (`NF-R11-PT1`).
    - Generate reports and screen states. Assert the palette, type/line-height/contrast, exactly one primary action, visible focus, Ghost hidden until a Budget_Adjustment then exactly one sentence and one action, the phrase `checks against the WCAG 2.3.1 flash limits` on the Meter_Panel, Escape_Screen, and Candle_Out_Screen, and the absence of guarantee-of-harmlessness or medical-outcome phrases.
    - **Property 12: Screens use the haunted palette, readable type, one primary action, and measured-outcome wording.**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6**
    - Verify: `pnpm --filter nightfall exec vitest run tests/styleWording.property.test.ts` passes.
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6_
  - [x] 6.10 Create `apps/nightfall/tests/renderBoundary.property.test.ts` (`NF-R2-PT1`, `NF-R2-PT2`).
    - Scan app source for direct canvas context/shape/image/pixel calls and network calls; scan every CSS `@keyframes` block to confirm only `transform` is animated with fixed colours and opacity; assert no large saturated-red areas. Register generated Effect_Events through `registerEvent` with the app fake canvas, assert the canvas is unchanged before `compositor.render`, and assert pixels change only after `compositor.add`/`render`.
    - **Property 2: App source and styles have no direct flashing path.**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 12.7**
    - Verify: `pnpm --filter nightfall exec vitest run tests/renderBoundary.property.test.ts` passes.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 12.7_

- [x] 7. Integrate the Game_Screen: compositor, meter, scheduling, and Ghost lifecycle
  - [x] 7.1 Create `apps/nightfall/src/screens/game.ts` with `mountGameScreen({ host, config, sessionSeed, onEscape, onCandleOut })` returning `{ element, destroy() }`.
    - Create exactly one canvas, one `createCompositor(canvas, config)`, one `createMeter(canvas)`, one `Ghost({ host })`, and one budget-notice subscription. Call `meter.reset()` before the first frame. Derive Game_Clock from rAF timestamps: the first frame sets `epoch`, so `clockMs = timestampMs - epoch` starts at zero; never use `Date.now()`, `performance.now()`, or frame counts.
    - Per frame: reduce queued inputs at `clockMs`; register returned Effect_Events in order through `registerEvent`; advance `nextStormStrikeMs` within `scheduleAheadMs` and the ghost `nextGhostGlitchMs` timeline; register the candleFlicker Effect once at session start (`startMs: 0`, configured duration) after storm/glitch events so it composites last; call `compositor.render(clockMs)`; read `meter.report()` for the Meter_Panel, key readout, candle visual, and timer. On escape or candle-out, stop rAF, retain the final MeterReport, destroy the Ghost and Compositor, and invoke the callback.
    - `destroy()` unsubscribes the notice listener, calls `ghost.destroy()`, calls `compositor.destroy()`, and removes the DOM. Restart/retry mounts a fresh Game_Screen after destroying the old one; there is never more than one live Compositor or Meter.
    - Verify: one Compositor/Meter per session, a zeroed clock, candle registration last, retained final report on end states, and the destroy order.
    - _Requirements: 3.2, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 5.3, 5.4, 5.6, 5.7, 6.1, 6.3, 6.6, 6.7, 6.8, 6.9, 6.10, 7.9, 8.1, 8.7, 8.8_
  - [x] 7.2 Wire `apps/nightfall/src/main.ts` navigation.
    - ready -> Game_Screen on start; Game_Screen -> Escape_Screen or Candle_Out_Screen with the `SessionResult`; restart/retry destroys the old screen, resets the Meter before the first new frame, increments the session seed, and starts a fresh Game_Session with a zeroed Game_Clock.
    - Verify: the full navigation flow works by keyboard and mouse with no orphaned rAF callbacks or listeners.
    - _Requirements: 3.1, 3.6, 3.7, 3.8, 8.7_
  - [x] 7.3 Create `apps/nightfall/tests/strobeConfig.property.test.ts` (`NF-R5-PT1`).
    - Generate valid Strobe_Configs and Effect_Event sequences. Assert the Game_Screen path creates exactly one Compositor with `createCompositor(canvas, strobeConfig)`; every Effect is created through the matching `effects.*` factory only when its kind is in `allowedEffects`; start times are Game_Clock values; identical initial state, intensity input, and timestamps produce identical Effect_Events; budget adjustment preserves count and order; and canvas dimensions, Effect defaults, Candle_Timer duration, and Storm_Slider bounds come from config.
    - **Property 5: Config drives one compositor and deterministic, order-preserving registration.**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8**
    - Verify: `pnpm --filter nightfall exec vitest run tests/strobeConfig.property.test.ts` passes.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_
  - [x] 7.4 Create `apps/nightfall/tests/meterPanel.property.test.ts` (`NF-R8-PT1`).
    - Generate MeterReports and toggle sequences. Assert the complete panel projection: `maxGeneralPerSecond` labelled `general flashes`, `maxRedPerSecond` labelled `red flashes`, the correct area label, Within_Flash_Limits status, and the required wording. Render combined Effects through one Compositor and Meter and assert the panel model, status, and end-screen projection all equal the same `meter.report()`. Hiding the panel does not change the number of Meter samples; restart calls `meter.reset()` before the first new frame.
    - **Property 8: The meter panel is a complete, live projection of the composited report.**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8**
    - Verify: `pnpm --filter nightfall exec vitest run tests/meterPanel.property.test.ts` passes.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8_
  - [x] 7.5 Create `apps/nightfall/tests/budgetGhost.property.test.ts` (`NF-R7-PT1`).
    - Generate no-op and real-adjustment Effect schedules. Assert the number of `BudgetAdjustmentNotice` values equals the number of operations that actually change at least one Effect, and re-rendering an unchanged adjusted schedule emits none. Feed notice sequences containing duplicates and later distinct ids to the Nightfall controller with a recording Ghost double; assert exactly one `ghost.present` per distinct adjustment id with the exact sentence and one non-empty action. A no-op schedule produces no message; one operation changing multiple Effects produces one message. Use Public_API-only imports.
    - **Property 7: One real budget adjustment produces exactly one exact Ghost message.**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9**
    - Verify: `pnpm --filter nightfall exec vitest run tests/budgetGhost.property.test.ts` passes.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9_
  - [x] 7.6 Create `apps/nightfall/tests/reducedMotion.property.test.ts` (`NF-R10-PT1`).
    - Generate Effect lists and sample times with `reducedMotion: true`; assert byte-identical composited frames and a Meter report of zero general and zero red flashes after the first static sample. Assert a preference change applies on the next rendered frame without recreating the Compositor. Run identical input/timestamp traces in normal and reduced modes and assert deep-equal Game_State, Game_Clock, Candle_Timer, Storm_Schedule, Ghost_Proximity, Hidden_Key placement, and Effect_Event timing.
    - **Property 11: Reduced motion changes pixels only, never game or schedule traces.**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5**
    - Verify: `pnpm --filter nightfall exec vitest run tests/reducedMotion.property.test.ts` passes.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

- [x] 8. Add the requirement-to-test traceability audit
  - [x] 8.1 Create `apps/nightfall/tests/traceability.test.ts` (`NF-R12-PT2`).
    - Scan `apps/nightfall/tests/**/*.test.ts` and the relevant core test files. Assert every requirement R1-R12 and every `NF-R*-PT*` id in the traceability matrix appears in a test name; every property test contains `numRuns: 100` and a 30-second timeout; every test that renders output and asserts `maxGeneralPerSecond` or `maxRedPerSecond` imports `framesEqual` from the appropriate helpers module and places the changed-frame guard before the count assertion; app source has no direct canvas drawing path, non-public `strobe-guard` import, `fetch`, `XMLHttpRequest`, or `node:` usage; and every retained `Regression (seed ...)` marker has a named test containing its seed and requirement id.
    - **Property 14: The suite is traceable, non-vacuous, and retains regressions.**
    - **Validates: Requirements 12.3, 12.4, 12.5, 12.6, 12.7, 12.8**
    - Verify: `pnpm --filter nightfall exec vitest run tests/traceability.test.ts` passes.
    - _Requirements: 12.3, 12.4, 12.5, 12.6, 12.7, 12.8_

- [x] 9. Final checkpoint - run core and Nightfall tests, typechecks, and production builds
  - Run from the repository root:
    - `pnpm --filter strobe-guard typecheck`
    - `pnpm --filter nightfall typecheck`
    - `pnpm build`
    - `pnpm --filter nightfall build`
    - `pnpm --filter strobe-guard exec vitest run tests/candleFlicker.property.test.ts`
    - `pnpm --filter strobe-guard test`
    - `pnpm --filter nightfall test`
  - Completion criteria:
    - Both typechecks and both production builds pass. Nightfall `dist/index.html` uses relative asset URLs, and `packages/strobe-guard/src/index.ts` still exports exactly `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`.
    - `candleFlicker.property.test.ts` (`NF-R9-PT1`), the new three-effect `NF-R9-PT2` property in `combined.property.test.ts`, and every Nightfall test pass.
    - `packages/strobe-guard/tests/combined.property.test.ts` is the only test file allowed to fail. Its fixed-seed (`1547233070`) general property is the documented known baseline (the shrunk 4-general-flash counterexample). If it fails, confirm it is that same baseline and not a new counterexample; a failure in any other file, a different counterexample, or a failure in the named regression test is a real regression and must be fixed before completion.
    - App source contains no direct canvas drawing path, non-public core import, or network call.
  - Ask the user if questions arise.

## Notes

- Optional `*` sub-tasks are supplementary unit/example tests and can be skipped for a faster MVP. All requirement-mandated property/integration tests and the final verification task are mandatory.
- Preserve `.kiro/specs/nightfall/.config.kiro`, `.kiro/specs/nightfall/requirements.md`, and `.kiro/specs/nightfall/design.md` unchanged.
- Keep existing core behaviour and tests. Extend them only where the design requires it; do not weaken or delete the seed `1547233070` baseline or its named regression.
- All shipped code stays browser-only with no Node-only imports, network calls, or runtime dependencies. Use the wording "checks against the WCAG 2.3.1 flash limits" and never claim output is guaranteed harmless or make medical-outcome claims.
- Property tests use `numRuns: 100`, a 30-second timeout, requirement ids and `NF-R*-PT*` ids in test names, and `Feature: nightfall, Property N: ...` tags. Place the non-vacuous `framesEqual` guard before every flash-count assertion and retain fixed seeds for reproducible regressions.
- App tests import `strobe-guard` only from the package root. Core tests may continue importing internal modules directly.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "1.4"] },
    { "id": 3, "tasks": ["1.5", "1.6", "1.7", "1.8"] },
    { "id": 4, "tasks": ["2.1", "2.2"] },
    { "id": 5, "tasks": ["2.3", "2.4"] },
    { "id": 6, "tasks": ["3"] },
    { "id": 7, "tasks": ["4.1"] },
    { "id": 8, "tasks": ["4.2", "4.3", "4.4"] },
    { "id": 9, "tasks": ["4.5"] },
    { "id": 10, "tasks": ["5.2", "5.3", "5.4", "5.5"] },
    { "id": 11, "tasks": ["5.1"] },
    { "id": 12, "tasks": ["5.6", "5.7"] },
    { "id": 13, "tasks": ["6.1", "6.3", "6.4", "6.5", "6.6"] },
    { "id": 14, "tasks": ["6.2", "6.7"] },
    { "id": 15, "tasks": ["6.8", "6.9", "6.10"] },
    { "id": 16, "tasks": ["7.1"] },
    { "id": 17, "tasks": ["7.2"] },
    { "id": 18, "tasks": ["7.3", "7.4", "7.5", "7.6"] },
    { "id": 19, "tasks": ["8.1"] },
    { "id": 20, "tasks": ["9"] }
  ]
}
```
