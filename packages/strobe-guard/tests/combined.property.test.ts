import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FlashMeter } from '../src/flashMeter';
import { createFrame } from '../src/frame';
import { renderGlitch } from '../src/glitch';
import { renderLightning } from '../src/lightning';
import { glitchIntervals, lightningStrikes } from './arbitraries';
import { framesEqual } from './helpers';

const WIDTH = 96;
const HEIGHT = 54;
const FRAME_INTERVAL_MS = 1000 / 60;
const DURATION_MS = 4000;

describe('combined lightning and glitch rendering', () => {
  it('stays within 3 general flashes in any rolling one-second window', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(
        lightningStrikes(DURATION_MS - 500),
        glitchIntervals(DURATION_MS - 100),
        (strikes, intervals) => {
          const frame = createFrame(WIDTH, HEIGHT);
          const meter = new FlashMeter();
          let previous: Uint8ClampedArray | null = null;
          let changed = false;

          for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += FRAME_INTERVAL_MS) {
            renderLightning(frame, timeMs, strikes);
            renderGlitch(frame, timeMs, intervals, FRAME_INTERVAL_MS);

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
          expect(
            meter.maxFlashesInAnyWindow,
            `combined output produced ${meter.maxFlashesInAnyWindow} general flashes in one second`,
          ).toBeLessThanOrEqual(3);
        },
      ),
      {
        numRuns: 100,
        // Fixed seed: this property is expected to fail. The seed makes the
        // shrunk counterexample reproducible while a budget/limiter is absent.
        seed: 1547233070,
      },
    );
  });
});
