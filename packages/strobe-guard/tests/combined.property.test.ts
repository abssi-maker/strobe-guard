import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FlashMeter } from '../src/flashMeter';
import { createFrame } from '../src/frame';
import { type GlitchInterval, renderGlitch } from '../src/glitch';
import { type LightningStrike, renderLightning } from '../src/lightning';

const WIDTH = 96;
const HEIGHT = 54;
const FRAME_INTERVAL_MS = 1000 / 60;
const DURATION_MS = 4000;

const lightningStrikes: fc.Arbitrary<LightningStrike[]> = fc
  .array(fc.integer({ min: 0, max: DURATION_MS - 500 }), { minLength: 1, maxLength: 12 })
  .map((times) => times.map((startMs) => ({ startMs })));

const glitchIntervals: fc.Arbitrary<GlitchInterval[]> = fc.array(
  fc.record({
    startMs: fc.integer({ min: 0, max: DURATION_MS - 100 }),
    durationMs: fc.integer({ min: 50, max: 800 }),
  }),
  { minLength: 1, maxLength: 12 },
);

describe('combined lightning and glitch rendering', () => {
  it('stays within 3 general flashes in any rolling one-second window', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(lightningStrikes, glitchIntervals, (strikes, intervals) => {
        const frame = createFrame(WIDTH, HEIGHT);
        const meter = new FlashMeter();
        let previous: Uint8ClampedArray | null = null;
        let changed = false;

        for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += FRAME_INTERVAL_MS) {
          renderLightning(frame, timeMs, strikes);
          renderGlitch(frame, timeMs, intervals);

          if (!changed) {
            if (previous !== null && !framesEqual(previous, frame.data)) {
              changed = true;
            } else {
              previous = frame.data.slice();
            }
          }

          meter.sampleFrame(frame, timeMs);
        }

        // Guard against a vacuous pass: the effects must actually render.
        expect(changed).toBe(true);
        expect(meter.maxFlashesInAnyWindow).toBeLessThanOrEqual(3);
      }),
      { numRuns: 100 },
    );
  });
});

function framesEqual(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) {
    return false;
  }

  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) {
      return false;
    }
  }

  return true;
}
