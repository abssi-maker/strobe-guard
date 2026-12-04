import fc from 'fast-check';
import { type CandleFlickerEffectOptions } from '../src/candleFlicker';
import { type GlitchInterval } from '../src/glitch';
import { type LightningStrike } from '../src/lightning';

/** Generators keep each effect's events at least this far apart. */
export const MIN_START_GAP_MS = 400;
const MAX_START_GAP_MS = 1200;
const MAX_EVENTS = 8;

function spacedTimes(maxStartMs: number): fc.Arbitrary<number[]> {
  return fc
    .record({
      first: fc.integer({ min: 0, max: maxStartMs }),
      gaps: fc.array(fc.integer({ min: MIN_START_GAP_MS, max: MAX_START_GAP_MS }), {
        maxLength: MAX_EVENTS - 1,
      }),
    })
    .map(({ first, gaps }) => {
      const times = [first];
      let time = first;

      for (const gap of gaps) {
        time += gap;
        if (time > maxStartMs) {
          break;
        }
        times.push(time);
      }

      return times;
    });
}

export function lightningStrikes(maxStartMs: number): fc.Arbitrary<LightningStrike[]> {
  return spacedTimes(maxStartMs).map((times) => times.map((startMs) => ({ startMs })));
}

export function glitchIntervals(maxStartMs: number): fc.Arbitrary<GlitchInterval[]> {
  return fc
    .record({
      starts: spacedTimes(maxStartMs),
      durations: fc.array(fc.integer({ min: 50, max: 800 }), {
        minLength: 1,
        maxLength: MAX_EVENTS,
      }),
    })
    .map(({ starts, durations }) =>
      starts.map((startMs, index) => ({
        startMs,
        durationMs: durations[index % durations.length]!,
      })),
    );
}

/** Valid candle-flicker options with non-empty, visible flames. */
export function candleFlickerOptions(
  maxStartMs = 4000,
): fc.Arbitrary<CandleFlickerEffectOptions> {
  const fraction = (min: number, max: number) =>
    fc.integer({ min, max }).map((value) => value / 100);

  return fc.record({
    startMs: fc.integer({ min: 0, max: maxStartMs }),
    durationMs: fc.integer({ min: 200, max: 2000 }),
    flames: fc.array(
      fc.record({
        x: fraction(10, 90),
        y: fraction(30, 85),
        radius: fraction(3, 20),
      }),
      { minLength: 1, maxLength: 3 },
    ),
    intensity: fraction(20, 100),
  });
}
