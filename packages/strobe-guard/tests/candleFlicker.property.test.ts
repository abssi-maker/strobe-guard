import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Compositor, createCompositor, createMeter, effects } from '../src/index';
import { candleFlickerOptions } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const WIDTH = 48;
const HEIGHT = 27;
const STATIC_SAMPLE_COUNT = 12;

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function createScene(
  options: Parameters<typeof effects.candleFlicker>[0],
  reducedMotion = false,
): { fake: FakeCanvas; compositor: Compositor } {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width: WIDTH,
    height: HEIGHT,
    frameDurationMs: 1000 / 60,
    reducedMotion,
    effects: [effects.candleFlicker(options)],
  });
  return { fake, compositor };
}

describe('candleFlicker effect', () => {
  // Feature: nightfall, Property 9: Candle flicker is deterministic,
  // non-vacuous, within limits, and static under reduced motion.
  it('NF-R9-PT1: renders deterministically, stays within flash limits, and is static under reduced motion', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        candleFlickerOptions(),
        fc.constantFrom(30, 60, 120),
        (options, framesPerSecond) => {
          const frameDurationMs = 1000 / framesPerSecond;
          const endMs = options.startMs + options.durationMs + 1000;
          const { fake, compositor } = createScene(options);
          const meter = createMeter(asCanvas(fake));
          let previous = fake.snapshot();
          let changed = false;

          try {
            for (let timeMs = 0; timeMs <= endMs; timeMs += frameDurationMs) {
              compositor.render(timeMs);
              const current = fake.snapshot();
              changed ||= !framesEqual(previous, current);
              previous = current;
            }
          } finally {
            compositor.destroy();
          }

          const report = meter.report();
          // Guard against a vacuous pass: the flame must actually draw.
          expect(changed).toBe(true);
          expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
          expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);

          // Same options and timestamps produce identical pixels.
          const first = createScene(options);
          const second = createScene(options);
          try {
            const sampleTimes = [
              0,
              options.startMs,
              options.startMs + options.durationMs / 3,
              options.startMs + options.durationMs / 2,
              options.startMs + options.durationMs - 1,
            ].sort((a, b) => a - b);

            for (const timeMs of sampleTimes) {
              first.compositor.render(timeMs);
              second.compositor.render(timeMs);
              expect(framesEqual(first.fake.snapshot(), second.fake.snapshot())).toBe(true);
            }
          } finally {
            first.compositor.destroy();
            second.compositor.destroy();
          }

          // Reduced motion swaps the effect for one static frame.
          const reduced = createScene(options, true);
          const reducedMeter = createMeter(asCanvas(reduced.fake));
          let staticPrevious: Uint8ClampedArray | null = null;
          let staticChanged = false;
          try {
            for (let index = 0; index < STATIC_SAMPLE_COUNT; index += 1) {
              const timeMs = (endMs * index) / (STATIC_SAMPLE_COUNT - 1);
              reduced.compositor.render(timeMs);
              const current = reduced.fake.snapshot();
              if (staticPrevious !== null && !framesEqual(staticPrevious, current)) {
                staticChanged = true;
              }
              staticPrevious = current;
            }
          } finally {
            reduced.compositor.destroy();
          }

          expect(staticChanged).toBe(false);
          expect(reducedMeter.report().maxGeneralPerSecond).toBe(0);
          expect(reducedMeter.report().maxRedPerSecond).toBe(0);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
