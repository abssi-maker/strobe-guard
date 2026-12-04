import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CompositorError, createCompositor } from '../src/compositor';
import { type Effect, effects } from '../src/effects';
import { type RgbaFrame, createFrame, fillFrame } from '../src/frame';
import { renderGlitch } from '../src/glitch';
import { LIGHTNING_STRIKE_DURATION_MS, renderLightning } from '../src/lightning';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const MAX_EFFECTS = 4;
const MAX_EXTRA_TIMES = 3;
const MAX_START_MS = 2000;
const MAX_GLITCH_DURATION_MS = 800;
const GLITCH_PULSE_FRAMES = 3;

type EffectSpec =
  | { readonly kind: 'lightning'; readonly startMs: number; readonly durationMs: number }
  | { readonly kind: 'glitch'; readonly startMs: number; readonly durationMs: number };

interface Scene {
  readonly width: number;
  readonly height: number;
  readonly frameDurationMs: number;
  readonly specs: readonly EffectSpec[];
  readonly times: readonly number[];
}

const effectSpec: fc.Arbitrary<EffectSpec> = fc.oneof(
  fc
    .integer({ min: 0, max: MAX_START_MS })
    .map((startMs) => ({
      kind: 'lightning' as const,
      startMs,
      durationMs: LIGHTNING_STRIKE_DURATION_MS,
    })),
  fc
    .record({
      startMs: fc.integer({ min: 0, max: MAX_START_MS }),
      durationMs: fc.integer({ min: 1, max: MAX_GLITCH_DURATION_MS }),
    })
    .map(({ startMs, durationMs }) => ({ kind: 'glitch' as const, startMs, durationMs })),
);

/**
 * Generates a scene plus, for every effect, a timestamp at which that effect
 * is guaranteed to draw. Glitch times land in its opening white-band frames;
 * lightning is visible at any age. This keeps the non-vacuity guard real.
 */
const scene: fc.Arbitrary<Scene> = fc
  .record({
    width: fc.integer({ min: 8, max: 96 }),
    height: fc.integer({ min: 8, max: 72 }),
    frameDurationMs: fc.constantFrom(1000 / 30, 1000 / 60, 1000 / 120),
    specs: fc.array(effectSpec, { maxLength: MAX_EFFECTS }),
    extraTimes: fc.array(fc.integer({ min: 0, max: MAX_START_MS + MAX_GLITCH_DURATION_MS }), {
      maxLength: MAX_EXTRA_TIMES,
    }),
  })
  .chain((base) => {
    const visibleTimes = base.specs.map((spec) => {
      if (spec.kind === 'lightning') {
        return fc
          .integer({ min: 0, max: spec.durationMs - 1 })
          .map((ageMs) => spec.startMs + ageMs);
      }

      // Glitch only changes a black frame during its opening pulse frames.
      const visibleWindowMs = Math.max(
        1,
        Math.min(spec.durationMs, Math.ceil(base.frameDurationMs * GLITCH_PULSE_FRAMES)),
      );
      return fc
        .integer({ min: 0, max: visibleWindowMs - 1 })
        .map((ageMs) => spec.startMs + ageMs);
    });

    const visibleTimesArb: fc.Arbitrary<number[]> =
      visibleTimes.length === 0
        ? fc.constant([])
        : fc.tuple(...visibleTimes).map((times) => [...times]);

    return visibleTimesArb.map((times) => ({
      width: base.width,
      height: base.height,
      frameDurationMs: base.frameDurationMs,
      specs: base.specs,
      times: [...times, ...base.extraTimes].sort((a, b) => a - b),
    }));
  });

function toEffect(spec: EffectSpec): Effect {
  return spec.kind === 'lightning'
    ? effects.lightning({ startMs: spec.startMs })
    : effects.glitch({ startMs: spec.startMs, durationMs: spec.durationMs });
}

/**
 * Manual shared-frame model: reset one frame to opaque black and apply the
 * same effects left-to-right through the existing internal renderers.
 */
function renderModel(
  frame: RgbaFrame,
  specs: readonly EffectSpec[],
  timeMs: number,
  frameDurationMs: number,
): void {
  fillFrame(frame, 0, 0, 0);

  for (const spec of specs) {
    if (spec.kind === 'lightning') {
      renderLightning(frame, timeMs, [{ startMs: spec.startMs }]);
    } else {
      renderGlitch(
        frame,
        timeMs,
        [{ startMs: spec.startMs, durationMs: spec.durationMs }],
        frameDurationMs,
      );
    }
  }
}

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

describe('compositor', () => {
  // Feature: strobe-guard-core, Property 3: Composition is one shared frame in
  // registration order, painted once.
  it('R2: composition is one shared frame in registration order, painted once', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(scene, ({ width, height, frameDurationMs, specs, times }) => {
        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), {
          width,
          height,
          frameDurationMs,
          effects: specs.map(toEffect),
        });
        const model = createFrame(width, height);
        const opaqueBlack = createFrame(width, height);
        let changed = false;

        // Construction sizes the backing store but must not paint.
        expect(fake.width).toBe(width);
        expect(fake.height).toBe(height);
        expect(fake.paintCount).toBe(0);

        for (const timeMs of times) {
          const paintsBefore = fake.paintCount;
          compositor.render(timeMs);

          // One paint per render, independent of how many effects ran.
          expect(fake.paintCount - paintsBefore).toBe(1);

          renderModel(model, specs, timeMs, frameDurationMs);
          const actual = fake.snapshot();
          expect(
            framesEqual(actual, model.data),
            `canvas bytes differ from the shared-frame model at ${timeMs} ms`,
          ).toBe(true);

          if (!framesEqual(actual, opaqueBlack.data)) {
            changed = true;
          }
        }

        // Guard against a vacuous pass: the effects must actually draw.
        if (specs.length > 0) {
          expect(changed, 'the scene rendered only opaque black').toBe(true);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('R2: invalid dimensions throw before the canvas is modified', () => {
    const invalidDimensions = [
      { width: 0, height: 24 },
      { width: 32, height: 0 },
      { width: -8, height: 24 },
      { width: 32.5, height: 24 },
      { width: 32, height: Number.NaN },
    ];

    for (const { width, height } of invalidDimensions) {
      const fake = createFakeCanvas(32, 24);
      fake.data.fill(7);
      const before = fake.snapshot();

      expect(() => createCompositor(asCanvas(fake), { width, height })).toThrow(RangeError);
      expect(fake.width).toBe(32);
      expect(fake.height).toBe(24);
      expect(framesEqual(fake.snapshot(), before)).toBe(true);
      expect(fake.paintCount).toBe(0);
    }
  });

  it('R2: invalid frame duration throws before the canvas is modified', () => {
    for (const frameDurationMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const fake = createFakeCanvas(32, 24);
      fake.data.fill(7);
      const before = fake.snapshot();

      expect(() =>
        createCompositor(asCanvas(fake), { width: 16, height: 16, frameDurationMs }),
      ).toThrow(RangeError);
      expect(fake.width).toBe(32);
      expect(fake.height).toBe(24);
      expect(framesEqual(fake.snapshot(), before)).toBe(true);
    }
  });

  it('R2: a missing 2D context fails construction without modifying the canvas', () => {
    const fake = createFakeCanvas(40, 30);
    fake.data.fill(9);
    const before = fake.snapshot();

    // A canvas whose getContext('2d') returns null, with setters that would
    // reveal any attempt to resize it during construction.
    const noContext = {
      width: fake.width,
      height: fake.height,
      getContext: () => null,
    } as unknown as HTMLCanvasElement;

    expect(() => createCompositor(noContext, { width: 64, height: 48 })).toThrow(
      CompositorError,
    );
    expect(noContext.width).toBe(40);
    expect(noContext.height).toBe(30);
    expect(fake.paintCount).toBe(0);
    expect(framesEqual(fake.snapshot(), before)).toBe(true);
  });

  it('R2: forged effects throw TypeError and never paint', () => {
    const fake = createFakeCanvas(32, 24);
    const compositor = createCompositor(asCanvas(fake), { width: 32, height: 24 });
    const forged = [
      { kind: 'lightning', startMs: 0, durationMs: LIGHTNING_STRIKE_DURATION_MS },
      { kind: 'glitch', startMs: 0, durationMs: 100 },
      {},
      null,
    ];

    for (const value of forged) {
      expect(() => compositor.add(value as Effect)).toThrow(TypeError);
    }
    expect(fake.paintCount).toBe(0);

    // Config effects are validated before the canvas is resized.
    const before = fake.snapshot();
    expect(() =>
      createCompositor(asCanvas(fake), {
        width: 16,
        height: 16,
        effects: [forged[0] as Effect],
      }),
    ).toThrow(TypeError);
    expect(fake.width).toBe(32);
    expect(fake.height).toBe(24);
    expect(framesEqual(fake.snapshot(), before)).toBe(true);
  });

  it('R2: invalid and decreasing timestamps throw RangeError before paint', () => {
    const fake = createFakeCanvas(48, 32);
    const compositor = createCompositor(asCanvas(fake), {
      width: 48,
      height: 32,
      effects: [effects.lightning({ startMs: 0 })],
    });
    const initial = fake.snapshot();

    for (const timeMs of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(() => compositor.render(timeMs)).toThrow(RangeError);
    }
    expect(fake.paintCount).toBe(0);
    expect(framesEqual(fake.snapshot(), initial)).toBe(true);

    compositor.render(100);
    expect(fake.paintCount).toBe(1);
    const afterFirstRender = fake.snapshot();

    expect(() => compositor.render(99)).toThrow(RangeError);
    expect(fake.paintCount).toBe(1);
    expect(framesEqual(fake.snapshot(), afterFirstRender)).toBe(true);

    // Equal timestamps are non-decreasing and therefore valid.
    compositor.render(100);
    expect(fake.paintCount).toBe(2);
  });

  it('R2: destroy stops rendering without clearing the canvas', () => {
    const fake = createFakeCanvas(48, 32);
    const compositor = createCompositor(asCanvas(fake), {
      width: 48,
      height: 32,
      effects: [effects.lightning({ startMs: 0 })],
    });

    compositor.render(0);
    expect(fake.paintCount).toBe(1);
    const painted = fake.snapshot();

    compositor.destroy();
    expect(framesEqual(fake.snapshot(), painted)).toBe(true);

    compositor.render(16);
    expect(fake.paintCount).toBe(1);
    expect(framesEqual(fake.snapshot(), painted)).toBe(true);

    // Destroy is idempotent and a destroyed compositor ignores later renders.
    expect(() => compositor.destroy()).not.toThrow();
    expect(() => compositor.render(Number.NaN)).not.toThrow();
    expect(fake.paintCount).toBe(1);
  });
});