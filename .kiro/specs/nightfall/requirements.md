# Requirements Document

## Introduction

Nightfall is a short haunted browser game in `apps/nightfall`. The player is in one room of a haunted manor at night, with a storm beyond the window, candles, drifting fog, and a ghost that glitches the screen when it comes near. The player searches three hidden keys by activating room objects and escapes before a candle burns out, approximately two minutes after the run starts. Finding all three keys leads to the escape screen; a burned-out candle ends the run without an escape.

A Storm slider controls how often lightning is scheduled, from calm to maximum. Storm lightning, ghost glitches, and candle flicker are Effects registered with `compositor.add(effect)`. The shared Flash_Budget coordinates their combined output, and the template Ghost speaks only when the budget has actually changed an Effect. A meter panel, visible by default, reports measurements from the real composited canvas.

The room, objects, fog, and UI are HTML, CSS, and SVG. The single Compositor canvas is an effects layer above that scene. Nightfall contains no canvas drawing code. Nightfall is a thin app on the shared `strobe-guard` core; this feature also adds the `candleFlicker` Effect to the core and verifies it with the add-flashing-effect workflow.

This revision replaces the earlier provisional survive-until-dawn, resolve-counter, and Haunted_Portrait media scope. Nightfall has no GIF, networking, account, backend, or persistence feature.

## Glossary

- **Nightfall**: The haunted browser game app in `apps/nightfall`.
- **Core_Package**: The shared browser library in `packages/strobe-guard`.
- **Public_API**: The five Core_Package entry-point values `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`, together with their exported types. Nightfall uses the four values it needs and never imports Core_Package internals.
- **Strobe_Config**: The Nightfall `apps/nightfall/strobe.config.ts` module, passed to `createCompositor`, containing canvas dimensions, frame duration, Allowed_Effects, Effect defaults, Candle_Timer duration, and Storm_Slider range.
- **Allowed_Effect**: An Effect kind listed in Strobe_Config as `lightning`, `glitch`, or `candleFlicker`. Nightfall registers only Allowed_Effects.
- **Compositor**: The Core_Package owner of the only Nightfall canvas that reaches the screen. It combines registered Effects into one frame and paints that frame.
- **Effect**: An opaque deterministic Core_Package visual created through `effects.lightning`, `effects.glitch`, or `effects.candleFlicker` and registered with `compositor.add(effect)`.
- **Effect_Event**: A game-logic record of an Effect kind, Game_Clock start time, and any Effect options. Effect_Events contain no rendering code.
- **Candle_Flicker**: The Core_Package Effect that renders the candle flames. It is exposed through the existing `effects` namespace and does not add a sixth public entry-point export.
- **Game_Clock**: The millisecond timeline of one Game_Session, starting at zero and advancing from rendered frame timestamps. It is independent of wall-clock time.
- **Game_Session**: One run from the start action until the escape condition or candle-expiry condition ends the run.
- **Room_Scene**: The HTML/CSS/SVG manor room containing the window, candles, fog, Scene_Objects, Storm_Slider, Meter_Panel, and effects-layer canvas.
- **Game_Screen**: The screen shown during a Game_Session, containing the Room_Scene and the Compositor effects-layer canvas.
- **Scene_Object**: A focusable, mouse- and keyboard-operable room object that the player can activate while searching for a Hidden_Key.
- **Hidden_Key**: One of exactly three keys concealed in the Room_Scene. Activating the containing Scene_Object discovers the Hidden_Key.
- **Candle_Timer**: The configured run duration, defaulting to 120000 ms and measured on the Game_Clock. The candle is the visual representation of the remaining time.
- **Storm_Intensity**: The numeric Storm_Slider value within the configured inclusive range.
- **Storm_Slider**: The labelled range input that sets Storm_Intensity from calm to maximum.
- **Storm_Schedule**: The deterministic mapping from Storm_Intensity, current Game_Clock time, and Strobe_Config to lightning Effect_Events. A higher Storm_Intensity schedules at least as many lightning Effect_Events over the same interval.
- **Flash_Budget**: The Core_Package coordinator that changes Effect timing or intensity while preserving Effect count and registration order so combined output stays within the WCAG 2.3.1 flash limits.
- **Budget_Adjustment**: One Flash_Budget operation that actually changes at least one Effect's start time, duration, or intensity. Re-rendering an unchanged adjusted schedule is not a new Budget_Adjustment.
- **Budget_Adjustment_Notice**: The Public_API notification emitted once for a Budget_Adjustment. It identifies the adjustment operation and is not re-emitted on subsequent renders of the same adjusted Effect list.
- **Ghost**: The template Core_Package guide component, used through the Public_API and styled only through its documented CSS custom properties and `::part` hooks.
- **Haunted_Ghost**: The manor presence whose approach creates glitch Effect_Events. Its visible room representation is HTML, CSS, or SVG; its screen glitch is an Effect.
- **Ghost_Proximity**: The deterministic game-logic state `near` or `far` for the Haunted_Ghost, derived from the initial state and Game_Clock.
- **Budget_Ghost_Message**: The exact sentence `I slowed the storm to stay within the flash limits.` The Ghost presents this sentence with one next action after a Budget_Adjustment.
- **Meter**: The Core_Package component created by `createMeter(canvas)` that samples the composited canvas once per rendered frame.
- **Meter_Report**: The stable report `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`, where `window` is the `{ startMs, endMs }` of the worst Rolling_One_Second_Window.
- **Rolling_One_Second_Window**: Any 1000 ms span evaluated at every Meter sample rather than fixed wall-clock seconds.
- **Static_Frame**: A rendered Effect frame whose pixels are identical at every sample time while the Reduced_Motion_Preference is active.
- **Meter_Panel**: The Nightfall panel, visible by default, that presents live Meter_Report counters and area status and can be toggled without stopping measurement.
- **Within_Flash_Limits**: `(maxGeneralPerSecond <= 3 and maxRedPerSecond <= 3) or areaExceeded is false`, matching the Core_Package pass rule.
- **Escape_Screen**: The end screen shown when the player discovers all three Hidden_Keys at or before the Candle_Timer deadline.
- **Candle_Out_Screen**: The end screen shown when the Candle_Timer expires before all three Hidden_Keys are discovered.
- **Reduced_Motion_Preference**: The user setting expressed by `prefers-reduced-motion: reduce`.
- **Ambient_Motion**: Fog and decorative room movement that is not an Effect. Ambient_Motion uses transform-only animation with fixed colours and opacity.
- **Test_Suite**: The Nightfall and Core_Package Vitest tests, including fast-check property tests.
- **Property_Test**: A fast-check test with a requirement id in its name, `numRuns: 100`, a 30-second timeout, and a fixed seed when a reproducible regression requires one.

## Requirements

### Requirement 1: Thin Browser App and Subfolder Build

**User Story:** As a Nightfall developer, I want a thin browser app with a relocatable build, so that the game can be hosted in any static folder while all flash behaviour stays in the shared core.

#### Acceptance Criteria

1. THE Nightfall SHALL reside in `apps/nightfall` as a pnpm workspace package.
2. THE Nightfall SHALL declare `strobe-guard` as a workspace dependency.
3. THE Nightfall SHALL import Core_Package functionality only through the Public_API and its exported types.
4. THE Nightfall SHALL run entirely in a browser with no backend service, API key, account, or network request.
5. THE Nightfall SHALL extend `tsconfig.base.json` and build with Vite and TypeScript.
6. THE Nightfall Vite configuration SHALL set `base` to `'./'` so every production asset URL resolves relative to the deployed `index.html` in a subfolder.
7. THE Nightfall SHALL consist of screen modules, game-logic modules, styles, browser bootstrap, tests, and `strobe.config.ts`, with compositing, metering, Flash_Budget coordination, and Effect rendering owned by the Core_Package.

**Property_Test traceability:** `NF-R1-PT1` checks package/public-import boundaries and resolves generated asset URLs beneath arbitrary subfolder paths. `NF-R12-PT2` audits this requirement's test link.

### Requirement 2: HTML Room with a Compositor Effects Layer

**User Story:** As a player, I want a detailed haunted room with measured storm and ghost effects, so that the scene feels alive without allowing flashing pixels to bypass the flash checks.

#### Acceptance Criteria

1. WHILE a Game_Session is active, THE Nightfall SHALL render the Room_Scene with HTML, CSS, and SVG, including the storm window, candles, fog, Scene_Objects, Storm_Slider, and Meter_Panel.
2. THE Nightfall SHALL place the Compositor canvas above the Room_Scene as the Effects layer and keep the Room_Scene visible beneath that canvas.
3. THE Nightfall SHALL confine canvas rendering to `compositor.render(timestampMs)` and contain no direct canvas context, shape, image, or pixel-drawing calls.
4. THE Nightfall SHALL register every Effect that changes scene luminance or saturated-red state with `compositor.add(effect)` so the same pixels are measured by the Meter and coordinated by the Flash_Budget.
5. THE Nightfall SHALL implement Ambient_Motion with transform-only animation and fixed colour and opacity values so fog and decorative movement do not create luminance or red flashes.
6. THE Nightfall SHALL keep large saturated-red areas out of the Room_Scene, Storm_Slider, Meter_Panel, Escape_Screen, and Candle_Out_Screen.

**Property_Test traceability:** `NF-R2-PT1` checks the app source and styles for the rendering boundary and for transform-only Ambient_Motion. `NF-R2-PT2` composites generated Effect_Event sequences and verifies that the canvas changes only after Effects pass through the Compositor.

### Requirement 3: Three-Key Game Session and Escape Outcome

**User Story:** As a player, I want to find three hidden keys before the candle burns out, so that I can escape the haunted room.

#### Acceptance Criteria

1. WHEN Nightfall loads, THE Nightfall SHALL display the Room_Scene with a start action and the Storm_Slider.
2. WHEN the player activates the start action, THE Nightfall SHALL create a Game_Session with a zeroed Game_Clock, exactly three Hidden_Keys, zero discovered Hidden_Keys, and the configured Candle_Timer duration.
3. WHEN the player activates a Scene_Object containing an undiscovered Hidden_Key, THE Nightfall SHALL reveal that Hidden_Key, increase the discovered count exactly once, and update the key readout.
4. WHEN the player activates a Scene_Object that does not contain an undiscovered Hidden_Key, THE Nightfall SHALL leave the discovered count unchanged and present a short non-flashing search response.
5. WHEN the player discovers all three Hidden_Keys at or before the Candle_Timer deadline, THE Nightfall SHALL end the Game_Session and show the Escape_Screen.
6. WHEN the Escape_Screen is shown, THE Nightfall SHALL present the escaped outcome, elapsed Game_Clock time, final Meter_Report, Within_Flash_Limits status, and a restart action.
7. IF the Candle_Timer reaches zero before all three Hidden_Keys are discovered, THEN THE Nightfall SHALL end the Game_Session and show the Candle_Out_Screen with the discovered-key count and a retry action.
8. WHEN the player activates the restart or retry action, THE Nightfall SHALL reset the game state and Meter, create a fresh set of three Hidden_Keys, and start a new Game_Session with a zeroed Game_Clock.
9. THE Nightfall SHALL derive Candle_Timer remaining time from the Game_Clock and the configured duration rather than from `Date.now()`, animation-frame counts, or wall-clock elapsed time.
10. WHILE a Game_Session is active, THE Nightfall SHALL present Candle_Timer remaining time as a shrinking candle visual and a text value in whole seconds, with the candle flame rendered by Candle_Flicker.

**Property_Test traceability:** `NF-R3-PT1` exercises generated object-activation sequences and Game_Clock timestamps against a game-state model, including the third-key, candle-expiry, timer-display, and restart boundaries. Acceptance criteria 3.1-3.10 are covered.

### Requirement 4: Keyboard and Mouse Operation

**User Story:** As a player, I want every action to work with keyboard or mouse, so that I can search, configure the storm, and restart without a pointer-only interaction.

#### Acceptance Criteria

1. THE Nightfall SHALL make the start action, every Scene_Object, Storm_Slider, Meter_Panel toggle, restart action, and retry action operable by keyboard alone and by mouse.
2. THE Nightfall SHALL implement each Scene_Object as a native button or an equivalent focusable control with an accessible name, visible focus, and Enter and Space activation.
3. THE Nightfall SHALL expose the Storm_Slider as a labelled range input with a programmatically associated value and the configured minimum, maximum, and step.
4. THE Nightfall SHALL expose the Meter_Panel toggle as a button with `aria-expanded` and `aria-controls` referencing the Meter_Panel.
5. THE Nightfall SHALL keep all search responses and state changes available without hover, pointer position, drag, or multi-touch input.

**Property_Test traceability:** `NF-R4-PT1` generates keyboard interaction sequences over the control model and verifies that every action is reachable and activatable while equivalent mouse activation produces the same state transition.

### Requirement 5: Central Configuration and Effect Registration

**User Story:** As a Nightfall developer, I want one declarative setup for the canvas, allowed effects, candle, and storm range, so that screens and game logic cannot drift into different rendering rules.

#### Acceptance Criteria

1. THE Strobe_Config SHALL define canvas width, canvas height, frame duration, Allowed_Effects, Effect defaults, Candle_Timer duration, and Storm_Slider minimum, maximum, step, and default value.
2. THE Strobe_Config Allowed_Effects SHALL include `lightning`, `glitch`, and `candleFlicker`.
3. THE Nightfall SHALL create exactly one Compositor for the Game_Screen canvas by calling `createCompositor(canvas, strobeConfig)`.
4. THE Nightfall SHALL create every Effect through `effects.lightning`, `effects.glitch`, or `effects.candleFlicker` and register every Effect through `compositor.add(effect)`.
5. THE Nightfall SHALL derive Effect start times from the Game_Clock so identical initial state, Storm_Intensity input, and Game_Clock timestamps produce identical Effect_Event sequences.
6. WHILE a Game_Session is active, THE Nightfall SHALL call `compositor.render(timestampMs)` from `requestAnimationFrame` using the frame timestamp as `timestampMs`.
7. WHEN the Flash_Budget adjusts an Effect list, THE Nightfall SHALL retain the Compositor's adjusted Effect order and preserve the total number of registered Effects.
8. THE Nightfall SHALL read canvas dimensions, Effect defaults, Candle_Timer duration, and Storm_Slider bounds from the Strobe_Config wherever those values are used.

**Property_Test traceability:** `NF-R5-PT1` generates valid Strobe_Config values and Effect_Event sequences, then checks the one-Compositor, Allowed_Effect, registration-order, preservation, and deterministic-time invariants through a fake canvas.

### Requirement 6: Storm and Near-Ghost Effect Scheduling

**User Story:** As a player, I want the Storm slider to make the storm more active as I raise it and the ghost to glitch the screen when near, so that I can choose the atmosphere while the shared budget keeps the combined output within the flash limits.

#### Acceptance Criteria

1. WHEN the player changes Storm_Intensity, THE Nightfall SHALL apply the new Storm_Intensity through the Compositor and keep the combined output Within_Flash_Limits.
2. THE Storm_Slider SHALL use the minimum, maximum, step, and default value from the Strobe_Config, present the minimum as `calm` and the maximum as `maximum`, and expose the current Storm_Intensity as a text value.
3. WHEN Storm_Intensity changes during a Game_Session, THE Nightfall SHALL apply the new Storm_Schedule from the current Game_Clock time without resetting the Game_Clock, Candle_Timer, Hidden_Keys, or discovered count.
4. WHEN two Storm_Intensity values are compared over identical Game_Clock intervals, THE Storm_Schedule SHALL contain at least as many lightning Effect_Events for the higher value as for the lower value, and maximum Storm_Intensity SHALL produce strictly more lightning Effect_Events than minimum Storm_Intensity over one full Candle_Timer interval.
5. THE Nightfall SHALL derive Storm_Schedule lightning times from Storm_Intensity, Strobe_Config, and the Game_Clock without `Math.random` or wall-clock time.
6. THE Nightfall SHALL leave Effect timing and intensity coordination to the Flash_Budget and preserve every scheduled Effect when the combined output would exceed the flash limits.
7. WHEN Ghost_Proximity changes to `near`, THE Nightfall SHALL create a glitch Effect_Event with the configured duration and current Game_Clock start time and register that Effect through `compositor.add(effect)`.
8. WHILE Ghost_Proximity is `near`, THE Nightfall SHALL schedule glitch Effect_Events from a deterministic Game_Clock timeline.
9. WHILE Ghost_Proximity is `far`, THE Nightfall SHALL keep the Haunted_Ghost glitch schedule idle.
10. THE Nightfall SHALL derive Ghost_Proximity from the initial state and Game_Clock without `Math.random`, wall-clock time, or pointer position.

**Property_Test traceability:** `NF-R6-PT1` generates pairs of Storm_Intensity values, clock intervals, and Ghost_Proximity timelines to check monotonic scheduling and determinism, then renders the resulting schedules through one Compositor and Meter to check Within_Flash_Limits and Effect preservation. Acceptance criteria 6.1-6.10 are covered.

### Requirement 7: Real Budget Adjustments Trigger the Ghost Once

**User Story:** As a player, I want the ghost to explain when the guard actually changes the storm, so that the message reflects a real adjustment rather than a slider position.

#### Acceptance Criteria

1. THE Public_API SHALL expose a Budget_Adjustment_Notice for each actual Budget_Adjustment and a Ghost message operation that accepts one sentence and one next action, while retaining the five top-level Core_Package exports.
2. WHEN the Flash_Budget adjusts an Effect, THE Nightfall SHALL show the Budget_Ghost_Message through the Ghost exactly once for that Budget_Adjustment.
3. THE Nightfall SHALL trigger the Budget_Ghost_Message only from a Budget_Adjustment_Notice and not from a Storm_Slider value, a fixed slider threshold, a timer, or a predicted overrun.
4. WHEN one Budget_Adjustment changes multiple Effects, THE Nightfall SHALL show one Budget_Ghost_Message.
5. WHEN the same Budget_Adjustment_Notice is observed again, THE Nightfall SHALL keep the displayed message count unchanged.
6. WHEN a later Budget_Adjustment occurs after an earlier Budget_Adjustment, THE Nightfall SHALL show one new Budget_Ghost_Message.
7. THE Budget_Ghost_Message SHALL consist of the exact sentence `I slowed the storm to stay within the flash limits.` together with one next action.
8. THE Nightfall SHALL style the Ghost only through its CSS custom properties and `::part` hooks and keep the Budget_Ghost_Message content unchanged.
9. WHEN a screen containing a Ghost is left, THE Nightfall SHALL call `ghost.destroy()` before discarding the Ghost instance.

**Property_Test traceability:** `NF-R7-PT1` generates Effect schedules with no-op and real Budget_Adjustments, verifies that notices correspond to actual Effect changes, and counts exactly one Ghost message operation per Budget_Adjustment with the exact sentence. Acceptance criteria 7.1-7.9 are covered.

### Requirement 8: Live Combined Meter Panel

**User Story:** As a player, I want a live meter for general flashes, red flashes, and flashing area, so that I can see how the actual composited scene checks against the WCAG 2.3.1 flash limits.

#### Acceptance Criteria

1. THE Nightfall SHALL create one Meter with `createMeter(canvas)` on the Compositor canvas and read measurements only through `meter.report()`.
2. WHEN the Game_Screen is first shown, THE Nightfall SHALL show the Meter_Panel by default.
3. WHEN a new Meter_Report is available after a rendered frame, THE Meter_Panel SHALL display `maxGeneralPerSecond` as the maximum general flashes in any Rolling_One_Second_Window, `maxRedPerSecond` as the maximum red flashes in any Rolling_One_Second_Window, and whether `areaExceeded` is true or false.
4. THE Meter_Panel SHALL label the general-flash value with `general flashes`, the red-flash value with `red flashes`, and the area value with `flashing area over threshold` or `flashing area within threshold` according to `areaExceeded`.
5. THE Meter_Panel SHALL present Within_Flash_Limits status using the Meter_Report values and the Within_Flash_Limits rule.
6. WHEN the player activates the Meter_Panel toggle, THE Nightfall SHALL hide or show the Meter_Panel while the Meter continues sampling every composited frame.
7. WHEN a Game_Session restarts, THE Nightfall SHALL call `meter.reset()` before the first frame of the new Game_Session.
8. THE Nightfall SHALL use the same Meter_Report for the Meter_Panel values, Within_Flash_Limits status, Escape_Screen report, and tests, with no effect-only or CSS-only substitute measurements.

**Property_Test traceability:** `NF-R8-PT1` generates Meter_Report values and toggle sequences to check the complete panel projection, then verifies through fake-canvas integration that panel values equal the report produced from the combined Compositor output.

### Requirement 9: Candle Flicker Effect in the Shared Core

**User Story:** As a player and Nightfall maintainer, I want candle flames to come from a deterministic shared effect, so that both apps can use the same candle visual and its flash behaviour is tested with the other effects.

#### Acceptance Criteria

1. THE Core_Package SHALL add a `candleFlicker` factory to the existing `effects` namespace and include `candleFlicker` in `EffectKind` without adding a new top-level Public_API value.
2. WHEN `effects.candleFlicker` receives identical options, THE Core_Package SHALL render identical pixels at the same timestamp, using `mulberry32` seeded from Effect timing and no `Math.random` or wall-clock time.
3. THE Nightfall SHALL create its candle flames with `effects.candleFlicker` and register those Effects through `compositor.add(effect)` using Strobe_Config Effect defaults and Game_Clock start times.
4. THE Core_Package Test_Suite SHALL include `packages/strobe-guard/tests/candleFlicker.property.test.ts`, following the add-flashing-effect workflow with fast-check, `numRuns: 100`, a fixed seed, a fake canvas, and a non-vacuous rendered-change assertion before flash-count assertions.
5. WHEN Candle_Flicker renders normal-motion frames, THE Candle_Flicker output SHALL contain at most 3 general flashes and at most 3 red flashes in any Rolling_One_Second_Window.
6. WHILE the Reduced_Motion_Preference is active, THE Candle_Flicker output SHALL be a Static_Frame.
7. THE Core_Package Test_Suite SHALL include a combined-effect property that registers lightning, glitch, and candleFlicker through one Compositor, asserts that the composited frames changed, checks the combined Meter_Report against the flash limits, and verifies that the Flash_Budget preserves Effect count and order.
8. THE Flash_Budget SHALL support adjustment of candleFlicker Effects by timing or intensity while preserving each candleFlicker Effect in the registered list.

**Property_Test traceability:** `NF-R9-PT1` is the required `candleFlicker.property.test.ts`; `NF-R9-PT2` extends the combined-effect property to all three Effect kinds. Both include the non-vacuous frame-change guard. Acceptance criteria 9.1-9.8 are covered.

### Requirement 10: Reduced-Motion Play

**User Story:** As a player who prefers reduced motion, I want static effects and a still room, so that I can play without animated flashing or ambient movement.

#### Acceptance Criteria

1. WHILE the Reduced_Motion_Preference is active, THE Compositor SHALL render every Effect as a Static_Frame and the Meter SHALL count zero general flashes and zero red flashes after the first static sample.
2. WHEN the Reduced_Motion_Preference changes, THE Compositor SHALL apply the new preference on the next rendered frame without requiring a reload.
3. WHILE the Reduced_Motion_Preference is active, THE Nightfall SHALL disable Ambient_Motion animation and keep the fog and decorative room elements visible in a static state.
4. WHILE the Reduced_Motion_Preference is active, THE Nightfall SHALL preserve Game_Clock progression, Candle_Timer duration, Storm_Schedule, Hidden_Key placement, input handling, and Effect_Event timing identically to normal-motion play.
5. WHILE the Reduced_Motion_Preference is active, THE Nightfall SHALL keep the start action, Scene_Objects, Storm_Slider, Meter_Panel toggle, Escape_Screen, and Candle_Out_Screen operable.

**Property_Test traceability:** `NF-R10-PT1` generates Game_Sessions and preference changes, checks byte-identical successive composited frames while reduced motion is active, and compares game-state and Effect_Event traces between motion modes.

### Requirement 11: Haunted Presentation and Measured-Outcome Wording

**User Story:** As a player, I want a readable candlelit manor interface, so that the game feels haunted without relying on bright flashing surfaces or overclaiming what a passing report means.

#### Acceptance Criteria

1. THE Nightfall SHALL use a haunted palette of blue-black `#05070f`, candle amber `#f0a832`, and ghost white `#f5ead6` for the Room_Scene and screens.
2. THE Nightfall SHALL render body text at no less than 16 px with line height at least 1.5 and text/background contrast of at least 4.5:1 for normal text and 3:1 for large text and control boundaries.
3. THE Nightfall SHALL present one visually primary action per screen and keep keyboard focus visible on every interactive control.
4. THE Nightfall SHALL keep the Ghost hidden until a Budget_Adjustment occurs and, when shown, present exactly one sentence and one action.
5. THE Nightfall SHALL use the wording `checks against the WCAG 2.3.1 flash limits` for Meter_Panel, Escape_Screen, and Candle_Out_Screen status.
6. THE Nightfall SHALL describe only measured flash counts, flashing-area outcomes, Within_Flash_Limits status, and actual Budget_Adjustments, with no claim that output is guaranteed harmless or any claim about medical outcomes.

**Property_Test traceability:** `NF-R11-PT1` checks the palette, type and contrast invariants, primary-action count, required wording, and absence of guarantee or medical-outcome phrases across generated report and screen states.

### Requirement 12: Deterministic Logic and Requirement-to-Test Traceability

**User Story:** As a Nightfall maintainer, I want pure deterministic game rules and a property test for every requirement, so that gameplay and core integration remain verifiable as the app evolves.

#### Acceptance Criteria

1. THE Nightfall SHALL keep game rules for Hidden_Keys, Candle_Timer, Game_Session state, Ghost_Proximity, Storm_Schedule, and Effect_Events in modules that have no DOM access and no rendering calls.
2. WHEN the same initial state, player input sequence, Storm_Intensity sequence, and Game_Clock timestamps are supplied, THE game-logic modules SHALL produce identical game states and Effect_Event sequences.
3. THE Test_Suite SHALL contain at least one Property_Test for each of Requirements 1 through 12, and every Property_Test name SHALL include its requirement id and Property_Test id.
4. THE Test_Suite SHALL use `numRuns: 100` and a 30-second timeout for Property_Tests and retain a fixed seed whenever a failure must be reproducible.
5. WHEN a Property_Test asserts a flash count for rendered output, THE Test_Suite SHALL first assert that the rendered frames changed so the assertion cannot pass on blank output.
6. THE Test_Suite SHALL include integration tests proving that Effect output reaches the game canvas only through the Compositor and that the Meter_Panel and Within_Flash_Limits status read the same Meter_Report from the composited canvas.
7. THE Test_Suite SHALL include source-level checks that Nightfall has no direct canvas drawing path, imports only the Public_API, and contains no network calls.
8. WHEN a property test finds a failing counterexample, THE Test_Suite SHALL retain the shrunk counterexample as a named regression test with its seed and requirement id while keeping the general property test.

**Property_Test traceability:** `NF-R12-PT1` checks determinism over generated input and timestamp traces. `NF-R12-PT2` audits test names and the traceability matrix below so every requirement retains at least one linked Property_Test.

## Property-Test Traceability Matrix

Each row links a requirement to the Property_Test that must name that requirement id. Static configuration and source-boundary checks are invariant assertions within the named Property_Test file; behavioural checks use fast-check generators. Core rendering properties use the shared fake canvas and meter helpers in `packages/strobe-guard/tests`.

| Requirement | Property_Test id | Test target | Covered acceptance criteria and property intent |
| --- | --- | --- | --- |
| R1 | `NF-R1-PT1` | `apps/nightfall/tests/publicBoundary.property.test.ts` | 1.1-1.7: workspace/public import invariants and generated asset URLs remain beneath arbitrary subfolder paths. |
| R2 | `NF-R2-PT1`, `NF-R2-PT2` | `apps/nightfall/tests/renderBoundary.property.test.ts` | 2.1-2.6: no app drawing path, transform-only Ambient_Motion, and Effects reach changed canvas pixels only through `compositor.add`/`render`. |
| R3 | `NF-R3-PT1` | `apps/nightfall/tests/gameSession.property.test.ts` | 3.1-3.10: exactly three keys, idempotent discovery, escape at the third key, candle-expiry branch, timer display, reset, and Game_Clock timer model. |
| R4 | `NF-R4-PT1` | `apps/nightfall/tests/keyboardOperation.property.test.ts` | 4.1-4.5: generated keyboard sequences reach and activate every control; pointer activation has the same model transition. |
| R5 | `NF-R5-PT1` | `apps/nightfall/tests/strobeConfig.property.test.ts` | 5.1-5.8: generated valid configs and Effect_Events preserve Allowed_Effect, one-Compositor, timing, order, count, and config-source invariants. |
| R6 | `NF-R6-PT1` | `apps/nightfall/tests/stormSchedule.property.test.ts` | 6.1-6.10: intensity monotonicity, strict maximum-versus-minimum difference, deterministic storm and Ghost_Proximity schedules, glitch registration, and combined output Within_Flash_Limits with all Effects preserved. |
| R7 | `NF-R7-PT1` | `apps/nightfall/tests/budgetGhost.property.test.ts` | 7.1-7.9: only real Budget_Adjustments emit notices; one exact Ghost message operation per adjustment; no duplicate on repeated notices; Public_API-only access. |
| R8 | `NF-R8-PT1` | `apps/nightfall/tests/meterPanel.property.test.ts` | 8.1-8.8: arbitrary reports project to all labels and Within_Flash_Limits status, toggling does not stop sampling, restart resets, and integration values equal the composited-canvas report. |
| R9 | `NF-R9-PT1`, `NF-R9-PT2` | `packages/strobe-guard/tests/candleFlicker.property.test.ts`; `packages/strobe-guard/tests/combined.property.test.ts` | 9.1-9.8: deterministic, non-vacuous candle rendering, individual and combined flash limits, static reduced motion, and Effect preservation for all three Effect kinds. |
| R10 | `NF-R10-PT1` | `apps/nightfall/tests/reducedMotion.property.test.ts` | 10.1-10.5: static composited output while active, next-frame preference changes, and identical game/Effect_Event traces across motion modes. |
| R11 | `NF-R11-PT1` | `apps/nightfall/tests/styleWording.property.test.ts` | 11.1-11.6: palette, type, contrast, one primary action, conditional Ghost, required measured-outcome wording, and prohibited-claim absence over generated screen states. |
| R12 | `NF-R12-PT1`, `NF-R12-PT2` | `apps/nightfall/tests/determinism.property.test.ts`; `apps/nightfall/tests/traceability.test.ts` | 12.1-12.8: deterministic logic, non-vacuous rendering properties, integration seams, regression retention, and test-name/requirement-link audit. |

## Notes

- Nightfall wording says `checks against the WCAG 2.3.1 flash limits`. A passing report describes measured output only; it is not a guarantee of harmlessness or a medical claim.
- Nightfall never paints flashing content directly and never removes an Effect to satisfy the limits. The Compositor owns the effects layer, the Meter measures the same combined pixels, and the Flash_Budget coordinates timing and intensity.
- The existing `packages/strobe-guard/tests/combined.property.test.ts` fixed-seed failure (seed `1547233070`) remains governed by the workspace's known-test-state note until the shared-budget fix lands. The new candleFlicker property must pass independently; failures in unrelated test files are regressions.
- Core behaviour used by Nightfall is specified in `.kiro/specs/strobe-guard-core/requirements.md`. This document adds only the Nightfall app requirements and the explicit `candleFlicker`, Budget_Adjustment_Notice, and Ghost-message Public_API integration needed by this feature.
