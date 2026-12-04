import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFlashBudget } from '../src/budget';
import { createCompositor } from '../src/compositor';
import { EFFECT_RENDER, type Effect, effects } from '../src/effects';
import { FlashMeter } from '../src/flashMeter';
import { type RgbaFrame, createFrame, fillFrame } from '../src/frame';
import { type MeterReport, createMeter, createMeterEngine, withinLimits } from '../src/meter';
import { candleFlickerOptions, glitchIntervals, lightningStrikes } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const WIDTH = 96;
const HEIGHT = 54;
const FRAME_INTERVAL_MS = 1000 / 60;
const DURATION_MS = 4000;

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
}

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function toEffects(
  strikes: readonly { startMs: number }[],
  intervals: readonly { startMs: number; durationMs: number }[],
): Effect[] {
  // Registration order matches the legacy combined renderer: every
  // lightning strike first, then every glitch interval.
  return [
    ...strikes.map((strike) => effects.lightning({ startMs: strike.startMs })),
    ...intervals.map((interval) =>
      effects.glitch({ startMs: interval.startMs, durationMs: interval.durationMs }),
    ),
  ];
}

/** Measures the composited canvas once per rendered frame. */
function measureComposited(effectList: readonly Effect[]): {
  readonly meter: FlashMeter;
  readonly changed: boolean;
} {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width: WIDTH,
    height: HEIGHT,
    frameDurationMs: FRAME_INTERVAL_MS,
    effects: effectList,
  });
  const meter = new FlashMeter();
  let previous: Uint8ClampedArray | null = null;
  let changed = false;

  try {
    for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += FRAME_INTERVAL_MS) {
      compositor.render(timeMs);
      const snapshot = fake.snapshot();

      if (!changed) {
        if (previous !== null && !framesEqual(previous, snapshot)) {
          changed = true;
        } else {
          previous = snapshot.slice();
        }
      }

      meter.sampleRgba(snapshot, WIDTH, HEIGHT, timeMs);
    }
  } finally {
    compositor.destroy();
  }

  return { meter, changed };
}

/** Measures combined output through the public canvas meter. */
function measureCombinedReport(
  effectList: readonly Effect[],
  width: number,
  height: number,
  frameDurationMs: number,
  durationMs: number,
): {
  readonly report: MeterReport;
  readonly changed: boolean;
} {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width,
    height,
    frameDurationMs,
    effects: effectList,
  });
  const meter = createMeter(asCanvas(fake));
  let previous: Uint8ClampedArray | null = null;
  let changed = false;

  try {
    for (let timeMs = 0; timeMs <= durationMs; timeMs += frameDurationMs) {
      compositor.render(timeMs);
      const snapshot = fake.snapshot();
      if (previous !== null && !framesEqual(previous, snapshot)) {
        changed = true;
      }
      previous = snapshot;
    }
  } finally {
    compositor.destroy();
  }

  return { report: meter.report(), changed };
}

/**
 * Renders one adjusted effect group on its own. Used by the regression to
 * prove the budget did not remove or dim away either effect.
 */
function measureEffectGroup(effectList: readonly Effect[]): {
  readonly maxFlashes: number;
  readonly changed: boolean;
} {
  const frame = createFrame(WIDTH, HEIGHT);
  const meter = new FlashMeter();
  let changed = false;

  for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += FRAME_INTERVAL_MS) {
    fillFrame(frame, 0, 0, 0);
    for (const effect of effectList) {
      (effect as EffectImpl)[EFFECT_RENDER](frame, timeMs, FRAME_INTERVAL_MS);
    }

    if (!changed) {
      for (let index = 0; index < frame.data.length; index += 4) {
        if (
          frame.data[index] !== 0 ||
          frame.data[index + 1] !== 0 ||
          frame.data[index + 2] !== 0
        ) {
          changed = true;
          break;
        }
      }
    }

    meter.sampleFrame(frame, timeMs);
  }

  return { maxFlashes: meter.maxFlashesInAnyWindow, changed };
}

describe('combined lightning and glitch rendering', () => {
  it('stays within 3 general flashes in any rolling one-second window', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(
        lightningStrikes(DURATION_MS - 500),
        glitchIntervals(DURATION_MS - 100),
        (strikes, intervals) => {
          const { meter, changed } = measureComposited(toEffects(strikes, intervals));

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
        // Fixed seed: this is the preserved combined-output baseline. Before
        // the shared flash budget it shrank to lightning 0/414 ms plus glitch
        // 0/400/800 ms (durations 51/51/50 ms), which produced 4 general
        // flashes in one second.
        seed: 1547233070,
      },
    );
  });

  // Regression (seed 1547233070): lightning at 0/414 ms plus glitch at
  // 0/400/800 ms (durations 51/51/50 ms) produced 4 general flashes in one
  // second. The shared budget must keep the combined output at 3 or fewer
  // while both effects still render and still flash.
  it('R1/R4: combined overrun lightning 0/414 + glitch 0/400/800 stays within budget', () => {
    const effectList = toEffects(
      [{ startMs: 0 }, { startMs: 414 }],
      [
        { startMs: 0, durationMs: 51 },
        { startMs: 400, durationMs: 51 },
        { startMs: 800, durationMs: 50 },
      ],
    );

    const { meter, changed } = measureComposited(effectList);

    // Guard against a vacuous pass: the scene really drew something.
    expect(changed).toBe(true);
    expect(meter.maxFlashesInAnyWindow).toBeLessThanOrEqual(3);

    // The budget must preserve both effects' content, not pass by removing
    // or dimming everything. Recompute the deterministic adjustment and
    // measure each effect group on its own.
    const adjusted = createFlashBudget().adjust(effectList, {
      width: WIDTH,
      height: HEIGHT,
      frameDurationMs: FRAME_INTERVAL_MS,
      meter: createMeterEngine(WIDTH, HEIGHT),
    });

    expect(adjusted).toHaveLength(effectList.length);
    expect(adjusted.map((effect) => effect.kind)).toEqual(
      effectList.map((effect) => effect.kind),
    );

    const lightning = measureEffectGroup(
      adjusted.filter((effect) => effect.kind === 'lightning'),
    );
    const glitch = measureEffectGroup(
      adjusted.filter((effect) => effect.kind === 'glitch'),
    );

    expect(lightning.changed).toBe(true);
    expect(lightning.maxFlashes).toBeGreaterThanOrEqual(1);
    expect(glitch.changed).toBe(true);
    expect(glitch.maxFlashes).toBeGreaterThanOrEqual(1);
  });
});
describe('combined lightning, glitch, and candleFlicker rendering', () => {
  // Feature: nightfall, Property 10: Combined lightning, glitch, and candle
  // output preserves every Effect and stays within limits.
  it('NF-R9-PT2: preserves every effect and stays within the combined flash limits', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        lightningStrikes(DURATION_MS - 500).map((strikes) => strikes.slice(0, 3)),
        glitchIntervals(DURATION_MS - 100).map((intervals) => intervals.slice(0, 3)),
        candleFlickerOptions(500).map((options) => ({
          ...options,
          durationMs: Math.min(options.durationMs, 1000),
        })),
        (strikes, intervals, candleOptions) => {
          const candle = effects.candleFlicker(candleOptions);
          const effectList: Effect[] = [
            ...strikes.map((strike) => effects.lightning({ startMs: strike.startMs })),
            ...intervals.map((interval) =>
              effects.glitch({
                startMs: interval.startMs,
                durationMs: interval.durationMs,
              }),
            ),
            candle,
          ];

          const width = 48;
          const height = 27;
          const frameDurationMs = 1000 / 30;
          const durationMs = 2500;
          const { report, changed } = measureCombinedReport(
            effectList,
            width,
            height,
            frameDurationMs,
            durationMs,
          );

          // Guard against a vacuous pass: the combined scene really drew.
          expect(changed).toBe(true);
          expect(withinLimits(report)).toBe(true);

          const adjusted = createFlashBudget().adjust(effectList, {
            width,
            height,
            frameDurationMs,
            meter: createMeterEngine(width, height),
          });

          expect(adjusted).toHaveLength(effectList.length);
          expect(adjusted.map((effect) => effect.kind)).toEqual(
            effectList.map((effect) => effect.kind),
          );

          const adjustedCandle = adjusted.find(
            (effect) => effect.kind === 'candleFlicker',
          )!;
          const expectedCandle = effects.candleFlicker({
            ...candleOptions,
            startMs: adjustedCandle.startMs,
          });
          const offsetMs = Math.min(400, candleOptions.durationMs / 3);
          const actual = createFrame(width, height);
          const expected = createFrame(width, height);

          (adjustedCandle as EffectImpl)[EFFECT_RENDER](
            actual,
            adjustedCandle.startMs + offsetMs,
            frameDurationMs,
          );
          (expectedCandle as EffectImpl)[EFFECT_RENDER](
            expected,
            expectedCandle.startMs + offsetMs,
            frameDurationMs,
          );

          // Retiming keeps the flame geometry and intensity intact.
          expect(framesEqual(actual.data, expected.data)).toBe(true);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
