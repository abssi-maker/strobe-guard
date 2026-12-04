import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FlashMeter } from '../src/flashMeter';
import { createFrame, fillFrame } from '../src/frame';
import { renderGlitch } from '../src/glitch';
import { glitchIntervals } from './arbitraries';
import { framesEqual } from './helpers';

const WIDTH = 96;
const HEIGHT = 54;
const FRAME_INTERVAL_MS = 1000 / 60;
const DURATION_MS = 4000;

describe('glitch rendering', () => {
  it('stays within 3 general flashes in any rolling one-second window', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(glitchIntervals(DURATION_MS - 100), (intervals) => {
        const frame = createFrame(WIDTH, HEIGHT);
        const meter = new FlashMeter();
        let previous: Uint8ClampedArray | null = null;
        let changed = false;

        for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += FRAME_INTERVAL_MS) {
          fillFrame(frame, 0, 0, 0);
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

        // Guard against a vacuous pass: the effect must actually render.
        expect(changed).toBe(true);
        expect(
          meter.maxFlashesInAnyWindow,
          `glitch produced ${meter.maxFlashesInAnyWindow} general flashes in one second`,
        ).toBeLessThanOrEqual(3);
      }),
      { numRuns: 100 },
    );
  });
});
