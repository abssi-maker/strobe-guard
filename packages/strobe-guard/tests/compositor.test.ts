import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFlashBudget } from '../src/budget';
import { CompositorError, createCompositor } from '../src/compositor';
import { EFFECT_RENDER, type Effect, effects } from '../src/effects';
import { createMeter, createMeterEngine } from '../src/meter';
import { type RgbaFrame, createFrame, fillFrame } from '../src/frame';
import { LIGHTNING_STRIKE_DURATION_MS } from '../src/lightning';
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
  /** One timestamp per effect at which that effect is guaranteed to draw. */
  readonly visibleTimes: readonly number[];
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
function createScene(minEffects: number): fc.Arbitrary<Scene> {
  return fc
    .record({
      width: fc.integer({ min: 8, max: 96 }),
      height: fc.integer({ min: 8, max: 72 }),
      frameDurationMs: fc.constantFrom(1000 / 30, 1000 / 60, 1000 / 120),
      specs: fc.array(effectSpec, { minLength: minEffects, maxLength: MAX_EFFECTS }),
      extraTimes: fc.array(
        fc.integer({ min: 0, max: MAX_START_MS + MAX_GLITCH_DURATION_MS }),
        {
          maxLength: MAX_EXTRA_TIMES,
        },
      ),
    })
    .chain((base) => {
      const visibleTimeArbs = base.specs.map((spec) => {
        if (spec.kind === 'lightning') {
          return fc
            .integer({ min: 1, max: spec.durationMs - 1 })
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
        visibleTimeArbs.length === 0
          ? fc.constant([])
          : fc.tuple(...visibleTimeArbs).map((times) => [...times]);

      return visibleTimesArb.map((visibleTimes) => ({
        width: base.width,
        height: base.height,
        frameDurationMs: base.frameDurationMs,
        specs: base.specs,
        visibleTimes,
        times: [...visibleTimes, ...base.extraTimes].sort((a, b) => a - b),
      }));
    });
}

const scene = createScene(0);
const sceneWithEffects = createScene(1);

function toEffect(spec: EffectSpec): Effect {
  return spec.kind === 'lightning'
    ? effects.lightning({ startMs: spec.startMs })
    : effects.glitch({ startMs: spec.startMs, durationMs: spec.durationMs });
}

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
}

/**
 * Manual shared-frame model: reset one frame to opaque black and apply the
 * same effects left-to-right through their internal render hooks. This is
 * exactly the compositor's paint path, including the budget-adjusted timing
 * supplied by the caller.
 */
function renderModel(
  frame: RgbaFrame,
  effectList: readonly Effect[],
  timeMs: number,
  frameDurationMs: number,
): void {
  fillFrame(frame, 0, 0, 0);

  for (const effect of effectList) {
    (effect as EffectImpl)[EFFECT_RENDER](frame, timeMs, frameDurationMs);
  }
}

function visibleTimesFor(
  effectList: readonly Effect[],
  frameDurationMs: number,
): number[] {
  return effectList.map((effect) => {
    if (effect.kind === 'lightning') {
      return effect.startMs + Math.min(60, Math.max(1, effect.durationMs - 1));
    }

    const visibleWindowMs = Math.max(
      1,
      Math.min(effect.durationMs, Math.ceil(frameDurationMs * GLITCH_PULSE_FRAMES)),
    );
    return effect.startMs + Math.min(visibleWindowMs - 1, effect.durationMs - 1);
  });
}

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

/**
 * Renders one reference frame through a throwaway compositor with an explicit
 * reduced-motion mode. Used to compare the first frame after a preference
 * toggle against the corresponding static or animated frame.
 */
function renderReferenceFrame(
  width: number,
  height: number,
  frameDurationMs: number,
  specs: readonly EffectSpec[],
  timeMs: number,
  reducedMotion: boolean,
): Uint8ClampedArray {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width,
    height,
    frameDurationMs,
    reducedMotion,
    effects: specs.map(toEffect),
  });

  try {
    compositor.render(timeMs);
    return fake.snapshot();
  } finally {
    compositor.destroy();
  }
}

interface FakeMediaQuery {
  readonly media: string;
  readonly matches: boolean;
  addEventListener(
    type: string,
    listener: (event: { readonly matches: boolean }) => void,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: { readonly matches: boolean }) => void,
  ): void;
  setMatches(matches: boolean): void;
}

/** Minimal MediaQueryList double that can emit change events on demand. */
function createFakeMediaQuery(media: string, initialMatches: boolean): FakeMediaQuery {
  let matches = initialMatches;
  const listeners = new Set<(event: { readonly matches: boolean }) => void>();

  return {
    media,
    get matches(): boolean {
      return matches;
    },
    addEventListener(type, listener): void {
      if (type === 'change') {
        listeners.add(listener);
      }
    },
    removeEventListener(type, listener): void {
      if (type === 'change') {
        listeners.delete(listener);
      }
    },
    setMatches(nextMatches): void {
      matches = nextMatches;
      for (const listener of [...listeners]) {
        listener({ matches });
      }
    },
  };
}

/** Installs a fake `matchMedia` for the duration of `run`, then restores it. */
function withFakeMatchMedia<T>(query: FakeMediaQuery, run: () => T): T {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'matchMedia');
  Object.defineProperty(globalThis, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (media: string): MediaQueryList =>
      (media === query.media
        ? query
        : createFakeMediaQuery(media, false)) as unknown as MediaQueryList,
  });

  try {
    return run();
  } finally {
    if (descriptor === undefined) {
      Reflect.deleteProperty(globalThis, 'matchMedia');
    } else {
      Object.defineProperty(globalThis, 'matchMedia', descriptor);
    }
  }
}

describe('compositor', () => {
  // Feature: strobe-guard-core, Property 3: Composition is one shared frame in
  // registration order, painted once.
  it('R2: composition is one shared frame in registration order, painted once', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(scene, ({ width, height, frameDurationMs, specs, times }) => {
        const configured = specs.map(toEffect);
        const adjusted = createFlashBudget().adjust(configured, {
          width,
          height,
          frameDurationMs,
          meter: createMeterEngine(width, height),
        });
        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), {
          width,
          height,
          frameDurationMs,
          effects: configured,
        });
        const model = createFrame(width, height);
        const opaqueBlack = createFrame(width, height);
        const renderTimes = [...times, ...visibleTimesFor(adjusted, frameDurationMs)].sort(
          (a, b) => a - b,
        );
        let changed = false;

        // Construction sizes the backing store but must not paint.
        expect(fake.width).toBe(width);
        expect(fake.height).toBe(height);
        expect(fake.paintCount).toBe(0);

        for (const timeMs of renderTimes) {
          const paintsBefore = fake.paintCount;
          compositor.render(timeMs);

          // One paint per render, independent of how many effects ran.
          expect(fake.paintCount - paintsBefore).toBe(1);

          renderModel(model, adjusted, timeMs, frameDurationMs);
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

  // Feature: strobe-guard-core, Property 15: Reduced-motion output is a static frame.
  it('R8: reduced-motion output is a static frame with zero flashes', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(sceneWithEffects, ({ width, height, frameDurationMs, specs, times }) => {
        const registered = specs.map(toEffect);

        // Non-vacuity guard: the same effects must draw in normal mode.
        const normalFake = createFakeCanvas(4, 4);
        const normal = createCompositor(asCanvas(normalFake), {
          width,
          height,
          frameDurationMs,
          reducedMotion: false,
          effects: registered,
        });
        const opaqueBlack = createFrame(width, height);
        let changed = false;
        try {
          for (const timeMs of times) {
            normal.render(timeMs);
            if (!framesEqual(normalFake.snapshot(), opaqueBlack.data)) {
              changed = true;
            }
          }
        } finally {
          normal.destroy();
        }
        expect(changed, 'normal rendering must change pixels').toBe(true);

        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), {
          width,
          height,
          frameDurationMs,
          reducedMotion: true,
          effects: registered,
        });
        const meter = createMeter(asCanvas(fake));

        try {
          let firstFrame: Uint8ClampedArray | null = null;
          for (const timeMs of times) {
            compositor.render(timeMs);
            const frame = fake.snapshot();
            if (firstFrame === null) {
              firstFrame = frame;
            } else {
              expect(
                framesEqual(frame, firstFrame),
                `reduced-motion frame changed at ${timeMs} ms`,
              ).toBe(true);
            }
          }

          const report = meter.report();
          expect(report.maxGeneralPerSecond).toBe(0);
          expect(report.maxRedPerSecond).toBe(0);
        } finally {
          compositor.destroy();
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 16: A preference change applies on the next frame.
  it('R8: a preference change applies on the next frame', { timeout: 30_000 }, () => {
    const query = createFakeMediaQuery('(prefers-reduced-motion: reduce)', false);

    withFakeMatchMedia(query, () => {
      fc.assert(
        fc.property(
          sceneWithEffects,
          ({ width, height, frameDurationMs, specs, visibleTimes }) => {
            const probeTime = visibleTimes[0]!;
            const animatedReference = renderReferenceFrame(
              width,
              height,
              frameDurationMs,
              specs,
              probeTime,
              false,
            );
            // Static output must not depend on the render timestamp.
            const staticReference = renderReferenceFrame(
              width,
              height,
              frameDurationMs,
              specs,
              probeTime + 1,
              true,
            );

            // The toggle is only observable when the two modes differ.
            fc.pre(!framesEqual(animatedReference, staticReference));

            query.setMatches(false);
            const fake = createFakeCanvas(4, 4);
            const compositor = createCompositor(asCanvas(fake), {
              width,
              height,
              frameDurationMs,
              effects: specs.map(toEffect),
            });

            try {
              compositor.render(probeTime);
              expect(compositor.reducedMotion).toBe(false);
              expect(framesEqual(fake.snapshot(), animatedReference)).toBe(true);

              // No recreation: the same compositor must use the new mode on
              // the very next render.
              query.setMatches(true);
              expect(compositor.reducedMotion).toBe(true);
              compositor.render(probeTime);
              expect(framesEqual(fake.snapshot(), staticReference)).toBe(true);

              query.setMatches(false);
              expect(compositor.reducedMotion).toBe(false);
              compositor.render(probeTime);
              expect(framesEqual(fake.snapshot(), animatedReference)).toBe(true);
            } finally {
              compositor.destroy();
            }
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});

describe('budget adjustment notices', () => {
  const passing = (): Effect[] => [effects.lightning({ startMs: 0 })];
  const overrun = (): Effect[] => [
    effects.lightning({ startMs: 0 }),
    effects.lightning({ startMs: 414 }),
    effects.glitch({ startMs: 0, durationMs: 51 }),
    effects.glitch({ startMs: 400, durationMs: 51 }),
    effects.glitch({ startMs: 800, durationMs: 50 }),
  ];

  it('R7.1: emits nothing for a schedule that already passes', () => {
    const fake = createFakeCanvas(32, 24);
    const compositor = createCompositor(asCanvas(fake), {
      width: 32,
      height: 24,
      effects: passing(),
    });
    const notices: unknown[] = [];
    compositor.onBudgetAdjustment((notice) => notices.push(notice));

    compositor.render(0);
    compositor.render(1000 / 60);

    expect(notices).toEqual([]);
    compositor.destroy();
  });

  it('R7.1/R7.2/R7.4/R7.5: emits once per real adjustment, not per render', () => {
    const fake = createFakeCanvas(32, 24);
    const compositor = createCompositor(asCanvas(fake), {
      width: 32,
      height: 24,
      effects: overrun(),
    });
    const notices: { adjustmentId: number; effectCount: number; changedCount: number }[] = [];
    compositor.onBudgetAdjustment((notice) => notices.push(notice));

    compositor.render(0);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.adjustmentId).toBe(1);
    expect(notices[0]!.effectCount).toBe(5);
    expect(notices[0]!.changedCount).toBeGreaterThan(0);

    compositor.render(1000 / 60);
    compositor.render(2000 / 60);
    expect(notices).toHaveLength(1);

    compositor.destroy();
  });

  it('R7.6: a later real adjustment gets a new id', () => {
    const fake = createFakeCanvas(32, 24);
    const compositor = createCompositor(asCanvas(fake), {
      width: 32,
      height: 24,
      effects: overrun(),
    });
    const notices: { adjustmentId: number }[] = [];
    compositor.onBudgetAdjustment((notice) => notices.push(notice));

    compositor.render(0);
    expect(notices).toHaveLength(1);

    for (const effect of overrun()) {
      compositor.add(
        effect.kind === 'lightning'
          ? effects.lightning({ startMs: effect.startMs + 2000 })
          : effects.glitch({
              startMs: effect.startMs + 2000,
              durationMs: effect.durationMs,
            }),
      );
    }
    compositor.render(1000 / 60);

    expect(notices.length).toBeGreaterThanOrEqual(2);
    expect(notices[1]!.adjustmentId).toBeGreaterThan(notices[0]!.adjustmentId);
    compositor.destroy();
  });

  it('R7.1: unsubscribe and destroy stop notices; listener errors do not block paint', () => {
    const fake = createFakeCanvas(32, 24);
    const compositor = createCompositor(asCanvas(fake), {
      width: 32,
      height: 24,
      effects: overrun(),
    });
    const removed: unknown[] = [];
    const received: unknown[] = [];
    const unsubscribe = compositor.onBudgetAdjustment((notice) => removed.push(notice));
    compositor.onBudgetAdjustment(() => {
      throw new Error('listener failure');
    });
    compositor.onBudgetAdjustment((notice) => received.push(notice));

    unsubscribe();
    unsubscribe();
    compositor.render(0);

    expect(removed).toEqual([]);
    expect(received).toHaveLength(1);
    expect(fake.paintCount).toBe(1);

    compositor.destroy();
    compositor.render(1000 / 60);
    expect(received).toHaveLength(1);
  });
});
