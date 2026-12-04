---
name: add-flashing-effect
description: Add a new flashing effect to an app built on strobe-guard. Use when creating an Effect, registering it through the compositor, and proving that its output stays within the WCAG 2.3.1 flash limits.
---

# Add a flashing effect

Use this workflow whenever you add an effect to an app built on
`packages/strobe-guard`.

## Step 1: Read the rules

- Read the `flash-safety` steering file for the luminance maths, the 0.10 and
  0.80 thresholds, the rolling one-second window, the area exception, and the
  required wording.
- Read the `template-architecture` steering file for the compositor boundary,
  the five-export public API, and the rule that effects never paint directly
  to an app canvas.

In this template those files live in `.kiro/steering/`. The Power also ships
copies in its `steering/` folder, or `dev.kiro/steering/` in the Agent Plugins
layout.

## Step 2: Create the effect as an `Effect`

Add the renderer under `packages/strobe-guard/src/` and expose a factory
through the existing `effects` namespace in `src/effects.ts`. Keep renderer
symbols and implementation details out of `src/index.ts`.

The app-facing value is an opaque `Effect`:

```ts
import { type Effect, effects } from 'strobe-guard';

const effect: Effect = effects.pulse({ startMs: 0 });
```

Replace `pulse` with your effect name. Seed any randomness from event start
times so repeated renders are deterministic. Do not use `Math.random` or
wall-clock time.

## Step 3: Register it only through the compositor

The app creates the effect and passes it to `compositor.add`. It must not draw
the effect to a canvas itself.

```ts
import { createCompositor, effects } from 'strobe-guard';

const compositor = createCompositor(canvas, config);
compositor.add(effects.pulse({ startMs: 0 }));
```

Good: `compositor.add(effect)`.
Bad: an app `requestAnimationFrame` loop that paints the effect directly to
the screen, bypassing the meter and budget.

## Step 4: Add a property test for the effect alone

Create `packages/strobe-guard/tests/<effect>.property.test.ts`. Use fast-check
with `numRuns: 100` and a fixed seed. Assert both that the frames really change
and that the effect stays within 3 general and 3 red flashes per second. Put
the non-vacuous rendering assertion before the flash-count assertions.

```ts
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor, createMeter, effects } from '../src/index';
import { pulseEvents } from './arbitraries';
import { createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

describe('pulse effect', () => {
  it('R1: renders and stays within the general and red flash limits', () => {
    fc.assert(
      fc.property(pulseEvents(), (events) => {
        const fake = createFakeCanvas(96, 54);
        const canvas = fake as unknown as HTMLCanvasElement;
        const compositor = createCompositor(canvas, {
          width: 96,
          height: 54,
          effects: [effects.pulse(events)],
        });
        const meter = createMeter(canvas);
        let previous = fake.snapshot();
        let changed = false;

        for (let timeMs = 0; timeMs <= 4000; timeMs += 1000 / 60) {
          compositor.render(timeMs);
          const current = fake.snapshot();
          changed ||= !framesEqual(previous, current);
          previous = current;
        }

        const report = meter.report();
        expect(changed).toBe(true);
        expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
        expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);
        compositor.destroy();
      }),
      { numRuns: 100, seed: 123456 },
    );
  });
});
```

Replace `pulse`, `pulseEvents`, and the effect options with your effect's
factory and generator. Keep the `changed` guard so blank frames cannot make the
property pass vacuously.

## Step 5: Run the effect test and the combined property test

```bash
pnpm --filter strobe-guard exec vitest run tests/<effect>.property.test.ts
pnpm --filter strobe-guard exec vitest run tests/combined.property.test.ts
```

The second command checks the combined composited output. An effect can pass
alone and still push the combined output over the limit.

If the combined property fails, keep the effect and its test. Adjust the shared
flash budget, preferably by delaying or stretching flashes and softening only
when necessary, then rerun both commands. Do not remove the effect, skip the
property, or weaken its assertions.

## Step 6: Use the required wording

Describe the result as "checks against the WCAG 2.3.1 flash limits". Do not
claim that output is guaranteed harmless or make absolute medical claims.
