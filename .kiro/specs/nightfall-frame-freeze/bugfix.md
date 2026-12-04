# Bugfix Requirements Document

## Introduction

Nightfall freezes while the shared flash budget recalculates. The player sees the canvas stop updating, and the candle timer and meter panel stall with it. The freezes were measured as the longest gap between animation frames in Chromium at 1440x900. They occur when the player clicks "Enter the manor", repeatedly at the default storm value (35), and when the player moves the Storm slider to 70. At maximum storm the page is smooth, but the meter shows only 1 general flash per second even though up to 3 are allowed, so the storm looks calmer than the rule requires.

Suspected causes are hypotheses to confirm with a profile before the fix is designed:

- **H1: full re-simulation on each add.** Every `compositor.add()` marks the budget dirty. The next `compositor.render()` then re-simulates the whole effect schedule synchronously from t = 0 to the end of the latest effect plus one second. Nightfall registers a 120 000 ms candle flicker on its first frame, and the storm adds a lightning effect every 180 ms or more, so one render call can take well over a frame interval.
- **H2: unprotected animation loop.** The per-frame loop in the game screen calls `requestAnimationFrame` only after `compositor.render()` and the meter work succeed. If either throws, the loop stops and the picture stays frozen.
- **H3: over-softening.** The maximum-storm result of 1 general flash per second suggests the budget softens more than it needs to. It may be reserving more than the limit requires, or counting transitions more conservatively than the meter does.

The fix must keep every effect going through `compositor.add(effect)` and keep the measured output within the WCAG 2.3.1 flash limits. Nightfall checks against the WCAG 2.3.1 flash limits. A passing report means only that the measured output stayed within those thresholds, not that the output is harmless for every player.

## Bug Analysis

### Current Behavior (Defect)

Measured as the longest gap between animation frames (Chromium, 1440x900):

1.1 WHEN the player clicks "Enter the manor" THEN the system freezes the screen for about 1.6 s.

1.2 WHILE the storm is at its default value (35) THEN the system freezes for about 1.5 s again and again.

1.3 WHEN the player moves the Storm slider to 70 THEN the system freezes for about 2.9 s.

1.4 WHEN the storm is at maximum THEN the system stays smooth (about 80 ms between frames), but the meter shows only 1 general flash per second although up to 3 are allowed, so the storm looks calmer than the rule requires.

### Expected Behavior (Correct)

2.1 WHEN the player clicks "Enter the manor", WHILE the storm is at its default value (35), or WHEN the player moves the Storm slider to 70 THEN the system SHALL keep every gap between animation frames under 100 ms.

2.2 WHEN effects are added or the budget needs recalculating THEN the system SHALL keep flash-budget work off the frame path, using an incremental or precomputed schedule or small chunks, and SHALL NOT change what the budget decides for a given effect list and configuration.

2.3 WHEN the storm is at maximum THEN the system SHALL let the combined output reach 2 to 3 general flashes per second whenever the budget allows it, and SHALL NEVER exceed 3 general flashes (or 3 red flashes) in any rolling one-second window.

2.4 WHEN the fix is delivered THEN the system SHALL include regression tests for the frame-gap limit (budget work per frame stays under a small time or work bound, for the enter-the-manor, default-storm and Storm-70 scenarios) and for 2 to 3 general flashes per second at maximum storm.

2.5 IF `compositor.render()`, the meter sampling, or `updateRoom()` throws during a frame (hypothesis H2) THEN the system SHALL keep the animation loop running and recover or skip that frame instead of leaving the canvas permanently frozen, provided profiling confirms this path is reachable.

### Unchanged Behavior (Regression Prevention)

3.1 WHEN Nightfall draws any flashing content THEN the system SHALL CONTINUE TO route every effect through `compositor.add(effect)` and the single compositor-owned canvas, so the meter and area accounting see every pixel.

3.2 WHEN the combined output is measured THEN the system SHALL CONTINUE TO stay within the WCAG 2.3.1 flash limits (at most 3 general and 3 red flashes in any rolling one-second window, or the area exception), and SHALL CONTINUE TO preserve effect count and order, softening timing or intensity and never removing an effect.

3.3 WHEN the budget makes a real change THEN the system SHALL CONTINUE TO show the Ghost message once per real budget change, and SHALL CONTINUE TO emit no notice when effects pass unchanged.

3.4 WHEN the same effect list and configuration are rendered again THEN the system SHALL CONTINUE TO produce deterministic, identical output, with no `Math.random` or wall-clock dependence.

3.5 WHEN the meter reports a session THEN the system SHALL CONTINUE TO return the stable report shape `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`.

3.6 WHEN a session ends by escape or candle-out, or a screen is destroyed THEN the system SHALL CONTINUE TO cancel the animation frame, remove listeners, destroy the Ghost and compositor, and navigate to the matching result screen.

3.7 WHEN the existing core and Nightfall test suites run THEN the system SHALL CONTINUE TO pass all of them, including the maximum-storm regression tests. As of this writing `tests/combined.property.test.ts` passes (the core suite reports 15 files and 111 tests green), so it is no longer a by-design failure and any failure in it is a real regression.
