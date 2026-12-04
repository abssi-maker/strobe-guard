---
inclusion: always
---
# Flash limits: WCAG 2.3.1
Strobe Guard checks against the WCAG 2.3.1 flash limits (Success Criterion
2.3.1, "Three Flashes or Below Threshold"). This file is the normative
reference for every flash decision in the repo. Strobe Guard is a developer
tool, not a medical device: a passing report means the measured output stayed
within the thresholds below, nothing more.
## Definitions
Relative luminance is computed on linearised sRGB, per WCAG:
```text
channel = c / 255
linear  = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
L       = 0.2126 R + 0.7152 G + 0.0722 B
```
- A **general flash** is a pair of opposing changes in relative luminance of
  10% or more of the maximum (1.0) where the darker image is below 0.80.
  "Opposing" means an increase followed by a decrease, or the reverse.
- A **red flash** is any pair of opposing transitions involving a saturated
  red. WCAG 2.2 note 3 gives the working definition: one transition is to or
  from a state where R/(R + G + B) >= 0.8, and the difference between the two
  states is more than 0.2 (unitless) in the CIE 1976 UCS chromaticity diagram.
- A flash is two opposing transitions. One bright pulse between two dark
  states counts once, not twice.
## The limit
- No more than 3 general flashes and no more than 3 red flashes within ANY
  one-second period. "Any" means a rolling window: evaluate every 1 s span,
  not fixed wall-clock seconds.
- Area exception: content also passes if the combined area flashing at once
  stays within 0.006 steradians of any 10-degree visual field (about 25% of
  it). For software and web content WCAG estimates that field as a 341 x 256
  px rectangle at 1024 x 768; scale the rectangle to the canvas size first.
## Rules
1. **Measure the combined composited output, never one effect alone.** Two
   effects can each pass alone and fail together, so the meter always samples
   the final composited frame.
   Good:
   ```ts
   const compositor = createCompositor(canvas, config);
   compositor.add(effects.lightning({ startMs: 0 }));
   compositor.add(effects.glitch({ startMs: 400, durationMs: 300 }));
   const meter = createMeter(canvas); // samples the composite each frame
   ```
   Bad:
   ```ts
   meterA.sample(lightningFrame); // each passes alone...
   meterB.sample(glitchFrame);    // ...the sum can still exceed the limit
   ```
2. **The flash budget is shared across effects.** On overrun, stretch or
   soften an effect (longer attack, lower peak, shorter pulse). Never remove
   one: the app's content is not negotiable, only its timing and intensity.
   Good:
   ```ts
   budget.soften(lightning, { attackMs: 120 }); // same strike, gentler
   ```
   Bad:
   ```ts
   if (overBudget) compositor.remove(glitch); // content silently disappears
   ```
3. **Report both counters.** A pass needs maxGeneralPerSecond <= 3 and
   maxRedPerSecond <= 3, or the area exception.
## Wording
- Say "checks against the WCAG 2.3.1 flash limits".
- Never imply the output is guaranteed harmless or make absolute claims about
  medical outcomes; sensitivity varies between people.
Good: "Nightfall checks against the WCAG 2.3.1 flash limits."
Bad: "Nightfall is certified harmless for every player."