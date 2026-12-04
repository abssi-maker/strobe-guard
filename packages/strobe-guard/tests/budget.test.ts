import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFlashBudget } from '../src/budget';
import { createCompositor } from '../src/compositor';
import { EFFECT_RENDER, type Effect, effects } from '../src/effects';
import { type RgbaFrame, createFrame } from '../src/frame';
import { type MeterReport, createMeter, createMeterEngine, withinLimits } from '../src/meter';
import { glitchIntervals, lightningStrikes } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const DURATION_MS = 3000;

interface BudgetScene {
  readonly width: number;
  readonly height: number;
  readonly frameDurationMs: number;
  readonly effects: readonly Effect[];
}

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
}

const budgetScene: fc.Arbitrary<BudgetScene> = fc
  .record({
    width: fc.integer({ min: 16, max: 64 }),
    height: fc.integer({ min: 16, max: 48 }),
    frameDurationMs: fc.constantFrom(1000 / 30, 1000 / 60),
    strikes: lightningStrikes(DURATION_MS - 500),
    intervals: glitchIntervals(DURATION_MS - 100),
  })
  .map(({ width, height, frameDurationMs, strikes, intervals }) => ({
    width,
    height,
    frameDurationMs,
    effects: [
      ...strikes.map((strike) => effects.lightning({ startMs: strike.startMs })),
      ...intervals.map((interval) =>
        effects.glitch({ startMs: interval.startMs, durationMs: interval.durationMs }),
      ),
    ],
  }));

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function adjustScene(scene: BudgetScene): readonly Effect[] {
  return createFlashBudget().adjust(scene.effects, {
    width: scene.width,
    height: scene.height,
    frameDurationMs: scene.frameDurationMs,
    meter: createMeterEngine(scene.width, scene.height),
  });
}

/** Renders the scene through the public compositor and meters the canvas. */
function measureScene(scene: BudgetScene): {
  readonly report: MeterReport;
  readonly changed: boolean;
} {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width: scene.width,
    height: scene.height,
    frameDurationMs: scene.frameDurationMs,
    effects: scene.effects,
  });
  const meter = createMeter(asCanvas(fake));
  const opaqueBlack = createFrame(scene.width, scene.height).data;
  let previous: Uint8ClampedArray | null = null;
  let changed = false;

  try {
    for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += scene.frameDurationMs) {
      compositor.render(timeMs);
      const snapshot = fake.snapshot();

      if (!changed) {
        if (previous !== null && !framesEqual(previous, snapshot)) {
          changed = true;
        } else if (!framesEqual(snapshot, opaqueBlack)) {
          changed = true;
        } else {
          previous = snapshot.slice();
        }
      }
    }
  } finally {
    compositor.destroy();
  }

  return { report: meter.report(), changed };
}

function renderFrames(scene: BudgetScene): {
  readonly frames: readonly Uint8ClampedArray[];
  readonly changed: boolean;
} {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width: scene.width,
    height: scene.height,
    frameDurationMs: scene.frameDurationMs,
    effects: scene.effects,
  });
  const frames: Uint8ClampedArray[] = [];
  let changed = false;

  try {
    for (let timeMs = 0; timeMs <= DURATION_MS; timeMs += scene.frameDurationMs) {
      compositor.render(timeMs);
      const snapshot = fake.snapshot();
      if (!changed && snapshot.some((value, index) => index % 4 !== 3 && value !== 0)) {
        changed = true;
      }
      frames.push(snapshot);
    }
  } finally {
    compositor.destroy();
  }

  return { frames, changed };
}

describe('shared flash budget', () => {
  // Feature: strobe-guard-core, Property 7: The shared budget preserves and
  // coordinates every effect.
  it('R4: preserves and coordinates every effect within the flash limits', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(budgetScene, (scene) => {
        const adjusted = adjustScene(scene);

        // Count and registration order are preserved; only timing moves.
        expect(adjusted).toHaveLength(scene.effects.length);
        expect(adjusted.map((effect) => effect.kind)).toEqual(
          scene.effects.map((effect) => effect.kind),
        );
        for (let index = 0; index < adjusted.length; index += 1) {
          expect(adjusted[index]!.startMs).toBeGreaterThanOrEqual(
            scene.effects[index]!.startMs,
          );
        }

        const { report, changed } = measureScene(scene);

        // Guard against a vacuous pass: the scene really drew something.
        expect(changed).toBe(true);
        expect(withinLimits(report)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 8: Budget adjustment is deterministic.
  it('R4: identical config and effect lists produce identical adjusted output', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(budgetScene, (scene) => {
        const first = adjustScene(scene);
        const second = adjustScene(scene);

        expect(
          first.map((effect) => ({
            kind: effect.kind,
            startMs: effect.startMs,
            durationMs: effect.durationMs,
          })),
        ).toEqual(
          second.map((effect) => ({
            kind: effect.kind,
            startMs: effect.startMs,
            durationMs: effect.durationMs,
          })),
        );

        const firstRender = renderFrames(scene);
        const secondRender = renderFrames(scene);

        // Guard against a vacuous pass: the scene really drew something.
        expect(firstRender.changed).toBe(true);
        expect(secondRender.frames).toHaveLength(firstRender.frames.length);
        for (let index = 0; index < firstRender.frames.length; index += 1) {
          expect(framesEqual(firstRender.frames[index]!, secondRender.frames[index]!)).toBe(
            true,
          );
        }
      }),
      { numRuns: 100 },
    );
  });
});
describe('candleFlicker budget retargeting', () => {
  it('R9.8: preserves candle flames and intensity when the budget moves it', {
    timeout: 30_000,
  }, () => {
    const candle = effects.candleFlicker({
      startMs: 0,
      durationMs: 120000,
      flames: [
        { x: 0.22, y: 0.72, radius: 0.07 },
        { x: 0.78, y: 0.72, radius: 0.07 },
      ],
      intensity: 0.8,
    });
    const effectList: Effect[] = [
      effects.lightning({ startMs: 0 }),
      effects.glitch({ startMs: 0, durationMs: 300 }),
      effects.glitch({ startMs: 400, durationMs: 300 }),
      effects.glitch({ startMs: 800, durationMs: 300 }),
      candle,
    ];
    const adjusted = createFlashBudget().adjust(effectList, {
      width: 96,
      height: 54,
      frameDurationMs: 1000 / 60,
      meter: createMeterEngine(96, 54),
    });
    const adjustedCandle = adjusted.find((effect) => effect.kind === 'candleFlicker')!;

    expect(adjusted).toHaveLength(effectList.length);
    expect(adjusted.map((effect) => effect.kind)).toEqual(
      effectList.map((effect) => effect.kind),
    );
    expect(adjustedCandle.startMs).toBeGreaterThanOrEqual(candle.startMs);

    const actual = createFrame(96, 54);
    const expected = createFrame(96, 54);
    const offsetMs = 750;
    (adjustedCandle as EffectImpl)[EFFECT_RENDER](
      actual,
      adjustedCandle.startMs + offsetMs,
      1000 / 60,
    );
    (candle as EffectImpl)[EFFECT_RENDER](
      expected,
      candle.startMs + offsetMs,
      1000 / 60,
    );

    expect(framesEqual(actual.data, expected.data)).toBe(true);
  });
});
