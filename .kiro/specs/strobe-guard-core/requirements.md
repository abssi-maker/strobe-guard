# Requirements Document

## Introduction

Strobe Guard Core is the shared browser library in `packages/strobe-guard` that lets apps check their visual output against the WCAG 2.3.1 flash limits. This feature extends the existing package (luminance maths, frame helpers, flash meter, lightning and glitch effects) with the effects compositor, combined-output metering and reporting, the GIF media checker, the Ghost guide, and reduced-motion support. The compositor owns the only canvas that reaches the screen, so the meter and the area accounting measure the same pixels the user sees. Nightfall and Banshee Chat screens, game logic, and chat logic are out of scope; apps contribute only screens, logic, and a `strobe.config.ts`. The core stays theme-neutral: no app-specific or spooky styling ships in the package.

Scope and status notes:

- MVP scope: one or two property-based tests per requirement. Later design and tasks should use one source file per module (compositor, each effect, meter, budget, media, guide) and one test file per module, with at most about 10 top-level tasks.
- Requirement 4 (shared flash budget) stays in this spec, but its implementation is explicitly deferred to the final task and will be handled through a separate Bugfix Spec.
- Known test state: `packages/strobe-guard/tests/combined.property.test.ts` fails by design because no budget exists. Its fixed-seed (1547233070) shrunk counterexample is lightning at 0 and 414 ms plus glitch at 0, 400 and 800 ms, reaching 4 general flashes in one second. This feature does not fix that test; the counterexample seeds the separate Bugfix Spec.

## Glossary

- **Core_Package**: The `packages/strobe-guard` library, built as one ES module plus declaration files and free of Node-only APIs and network calls.
- **Compositor**: The component created by `createCompositor(canvas, config)` that owns the output canvas, combines registered Effects into one frame per render step, and is the only component that paints that canvas.
- **Effect**: A deterministic, frame-mutating visual created by `effects.lightning({ startMs })` or `effects.glitch({ startMs, durationMs })` and registered through `compositor.add(effect)`.
- **Strobe_Config**: The app-supplied configuration passed to `createCompositor`, covering canvas size, flash budget, and effects.
- **RgbaFrame**: A raw frame with `width`, `height`, and row-major RGBA pixels in a `Uint8ClampedArray` at 4 bytes per pixel.
- **Meter**: The combined-output measurement component created by `createMeter(canvas)`, sampled once per rendered frame.
- **Meter_Report**: The stable report shape returned by `meter.report()`: `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`, where `window` is `{ startMs, endMs }` for the worst rolling one-second window.
- **General_Flash**: A non-overlapping pair of opposing relative-luminance transitions of at least 0.10 where the darker image is below 0.80. Each transition is used in at most one pair; one bright pulse between two dark states counts once.
- **Red_Flash**: A non-overlapping pair of opposing transitions involving saturated red, where one state has `R / (R + G + B) >= 0.8` and the two states differ by more than 0.2 (Euclidean distance) in the CIE 1976 UCS chromaticity diagram. A state with `R + G + B = 0` has a saturated-red ratio of 0.
- **Rolling_One_Second_Window**: Any 1000 ms span, evaluated continuously at every sample rather than in fixed wall-clock one-second buckets.
- **Area_Exception**: The WCAG 2.3.1 allowance under which content passes when the combined area flashing at once stays within a 341 x 256 px reference rectangle at 1024 x 768, scaled proportionally to the canvas size.
- **Flash_Budget**: The shared coordinator that adjusts effect timing and intensity so the combined output stays within the WCAG 2.3.1 flash limits without removing any Effect.
- **Media_Checker**: The component created by `checkMedia(file)` that decodes a GIF locally and returns `{ report, slowedVersion? }`.
- **Slowed_Version**: A GIF with the same frame count, frame order, and frame content as the source, with frame durations extended so the measured output stays within the WCAG 2.3.1 flash limits.
- **ImageDecoder_API**: The WebCodecs `ImageDecoder` browser API, which preserves GIF frame durations.
- **Fallback_Decoder**: A small GIF decoding library bundled with the Core_Package and used where the ImageDecoder_API is unavailable.
- **Ghost**: The theme-neutral guide component that presents a Meter_Report and one-sentence guidance with a single next action, and that apps can style.
- **Reduced_Motion_Preference**: The user's operating-system or browser setting expressed through the `prefers-reduced-motion: reduce` media query.
- **Static_Frame**: A rendered frame whose pixels do not change over time while the Reduced_Motion_Preference is active.
- **Reference_Model**: An independent, deliberately simple implementation of the Meter derived directly from the WCAG 2.3.1 definitions, used as the test oracle for meter behaviour.
- **Test_Suite**: The Vitest and fast-check tests under `packages/strobe-guard/tests`.

## Requirements

### Requirement 1: Combined Output Stays Within Flash Limits

**User Story:** As an app developer, I want combined effects to stay within the WCAG 2.3.1 flash limits, so that a scene with several effects is still checked as one output.

#### Acceptance Criteria

1. WHEN two or more Effects are rendered together, THE Compositor SHALL produce combined output with at most 3 General_Flashes and at most 3 Red_Flashes in any Rolling_One_Second_Window.
2. WHERE the combined flashing area stays within the scaled Area_Exception rectangle, THE Compositor SHALL treat the output as within the flash limits regardless of the General_Flash and Red_Flash counts.
3. THE Meter SHALL evaluate the flash limits against the combined composited output rather than against any single Effect.

### Requirement 2: Measure the Combined Composited Output

**User Story:** As an app developer, I want every measurement taken from the final composited frame, so that no flashing pixel bypasses the meter.

#### Acceptance Criteria

1. WHEN a frame is rendered, THE Meter SHALL sample the composited canvas output once per rendered frame rather than sampling individual Effects.
2. THE Compositor SHALL own the only canvas that reaches the screen and SHALL paint only the composited frame to that canvas.
3. WHEN a frame is rendered at time `t`, THE Compositor SHALL apply every active Effect to one shared RgbaFrame in registration order before painting the resulting frame.
4. THE Core_Package SHALL expose no public API for painting to the output canvas other than the Compositor.

### Requirement 3: Meter Report

**User Story:** As an app developer, I want one stable meter report over the composited output, so that UI, tests, and Ghost all read the same numbers.

#### Acceptance Criteria

1. WHEN `meter.report()` is called, THE Meter SHALL return a Meter_Report containing `maxGeneralPerSecond`, `maxRedPerSecond`, `areaExceeded`, and `window`.
2. THE Meter SHALL set `maxGeneralPerSecond` to the greatest General_Flash count in any Rolling_One_Second_Window, evaluated at every sample rather than in fixed one-second buckets.
3. THE Meter SHALL set `maxRedPerSecond` to the greatest Red_Flash count in any Rolling_One_Second_Window, evaluated at every sample rather than in fixed one-second buckets.
4. IF the combined flashing area exceeds the 341 x 256 px reference rectangle scaled proportionally to the canvas width and height, THEN THE Meter SHALL set `areaExceeded` to true; otherwise THE Meter SHALL set `areaExceeded` to false.
5. THE Meter SHALL set `Meter_Report.window` to the `{ startMs, endMs }` of the Rolling_One_Second_Window containing the most General_Flashes, and WHEN multiple Rolling_One_Second_Windows tie for the greatest General_Flash count, THE Meter SHALL set `Meter_Report.window` to the earliest-occurring window among the ties.
6. WHEN `meter.reset()` is called, THE Meter SHALL clear all sampled history and counters.

### Requirement 4: Shared Flash Budget

**User Story:** As an app developer, I want a shared budget to stretch or soften effects on overrun, so that the scene keeps all of its content while the measured output stays within the WCAG 2.3.1 flash limits.

#### Acceptance Criteria

1. WHEN adding an Effect would push the combined output beyond 3 General_Flashes or 3 Red_Flashes in any Rolling_One_Second_Window, THE Flash_Budget SHALL adjust Effect timing or intensity, such as a longer attack, a lower peak, or a shorter pulse, until the combined output stays within the limits or within the Area_Exception.
2. THE Flash_Budget SHALL coordinate every Effect registered with a Compositor as one shared budget rather than budgeting each Effect independently.
3. THE Flash_Budget SHALL preserve every registered Effect, so the number of Effects after adjustment equals the number of Effects before adjustment.
4. WHEN the same Strobe_Config and Effect list are rendered twice, THE Flash_Budget SHALL produce identical adjusted output.

*Status: deferred. This requirement remains in the spec, but its implementation is the final task of this feature and will be delivered through a separate Bugfix Spec seeded with the `combined.property.test.ts` counterexample (lightning at 0/414 ms plus glitch at 0/400/800 ms, seed 1547233070).*

### Requirement 5: GIF Media Check

**User Story:** As an app developer, I want to check a GIF against the WCAG 2.3.1 flash limits, so that shared media is measured with the same rules as rendered output.

#### Acceptance Criteria

1. WHEN a GIF file is passed to `checkMedia(file)`, THE Media_Checker SHALL decode every frame, measure each frame using its frame duration, and return `{ report, slowedVersion? }` where `report` is a Meter_Report.
2. THE Media_Checker SHALL measure decoded frames using the same General_Flash, Red_Flash, Rolling_One_Second_Window, and Area_Exception rules as the Meter.
3. THE Media_Checker SHALL decode GIF frames with the ImageDecoder_API where available and with the Fallback_Decoder where the ImageDecoder_API is unavailable, preserving frame durations in both paths.
4. THE Media_Checker SHALL perform all decoding locally in the browser with no network requests.

### Requirement 6: Slowed Version for Over-Limit GIFs

**User Story:** As an app developer, I want an over-limit GIF returned as a slowed version, so that the media passes the limits without losing frames.

#### Acceptance Criteria

1. IF the `report` exceeds 3 General_Flashes or 3 Red_Flashes in any Rolling_One_Second_Window and the Area_Exception does not apply, THEN THE Media_Checker SHALL return a Slowed_Version whose measured Meter_Report stays within the limits.
2. WHEN the Media_Checker returns a Slowed_Version (slowed_version_returned), THE Slowed_Version SHALL preserve the source frame count, frame order, and frame content, extending frame durations rather than dropping or merging frames.
3. IF the `report` is already within the flash limits or the Area_Exception applies, THEN THE Media_Checker SHALL omit `slowedVersion` from the result.

### Requirement 7: Ghost Guide Messages

**User Story:** As a player or developer, I want a short guide message when the guard intervenes, so that I understand what happened and what to do next without mistaking it for a medical guarantee.

#### Acceptance Criteria

1. WHEN the guard changes an Effect or holds media, THE Ghost SHALL display a guide message consisting of one sentence and one next action.
2. THE Ghost SHALL present the Meter_Report values and the pass or fail status using the wording "checks against the WCAG 2.3.1 flash limits" and SHALL avoid absolute claims about harmlessness or medical outcomes.
3. WHEN a new Meter_Report is provided, THE Ghost SHALL update the displayed counters, worst window, and area status to match the new Meter_Report.
4. WHEN the Meter_Report exceeds the flash limits and the Area_Exception does not apply, THE Ghost SHALL present a next action to lengthen attack, lower peak, or shorten pulses rather than to remove content.
5. THE Ghost SHALL ship with theme-neutral default styling and exposed styling hooks so apps can restyle the component without changing its content.

### Requirement 8: Reduced-Motion Rendering

**User Story:** As a user who prefers reduced motion, I want static frames instead of animated effects, so that I can use the apps without flashing content.

#### Acceptance Criteria

1. WHILE the Reduced_Motion_Preference is active, THE Compositor SHALL render every Effect as a Static_Frame.
2. WHILE the Reduced_Motion_Preference is active, THE Compositor SHALL produce identical composited output at every sample time, so the Meter counts zero General_Flashes and zero Red_Flashes.
3. WHEN the Reduced_Motion_Preference changes, THE Compositor SHALL apply the new preference at the next rendered frame without requiring a reload.

### Requirement 9: Public API and Browser Platform

**User Story:** As an app developer, I want a five-export browser library with no server dependency, so that both apps can share one core without depending on internals.

#### Acceptance Criteria

1. THE Core_Package SHALL expose `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost` as the public API from `src/index.ts`.
2. THE Core_Package SHALL keep internal modules, including luminance, frame, flashMeter, random, and the Effect renderers, out of the public entry point.
3. THE Core_Package SHALL run in browser environments using canvas APIs and SHALL contain no Node-only API imports and no network calls.
4. THE Core_Package SHALL build as one ES module with TypeScript declaration files emitted from `src/index.ts`, with no runtime dependencies and any Fallback_Decoder bundled at build time.

### Requirement 10: Property-Based Verification and Traceability

**User Story:** As a maintainer, I want each requirement linked to property tests and the meter checked against an independent reference model, so that the flash limits stay verified as the core evolves.

#### Acceptance Criteria

1. THE Test_Suite SHALL contain one or two property-based tests for each of Requirements 1 through 9, and each test name SHALL include the requirement id.
2. THE Test_Suite SHALL include a Reference_Model of the Meter written independently from the WCAG 2.3.1 definitions, and THE Test_Suite SHALL use the Reference_Model as the oracle for meter properties.
3. WHEN a property test asserts a flash count for rendered output, THE Test_Suite SHALL first assert that the output actually changed so the property cannot pass on blank frames.
4. THE Test_Suite SHALL feed the Meter synthetic frame sequences with hand-computed expected counts, varying the 0.10 change and 0.80 darker-image thresholds, the 0.8 red ratio and 0.2 chromaticity difference edges, flashes inside and outside the scaled reference rectangle, frame rates of 30, 60, and 120 fps, and flash pairs that straddle a one-second boundary.
5. WHILE Requirement 4 is unimplemented, THE Test_Suite SHALL keep `tests/combined.property.test.ts` failing by design with fixed seed 1547233070 and SHALL treat failures in that one file as expected.
6. WHEN the Requirement 4 Bugfix Spec lands, THE Test_Suite SHALL retain the shrunk counterexample (lightning at 0/414 ms plus glitch at 0/400/800 ms) as a named regression test with its fixed seed while keeping the general property test.
