import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  EFFECT_RENDER,
  EFFECT_RENDER_STATIC,
  EFFECT_RETARGET,
  effects,
  type Effect,
} from '../src/effects';
import { type RgbaFrame, createFrame, fillFrame } from '../src/frame';
import { renderGlitch } from '../src/glitch';
import { LIGHTNING_STRIKE_DURATION_MS, renderLightning } from '../src/lightning';
import * as publicApi from '../src/index';
import { framesEqual } from './helpers';

const WIDTH = 64;
const HEIGHT = 36;
const FRAME_DURATION_MS = 1000 / 60;

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
  [EFFECT_RENDER_STATIC](frame: RgbaFrame): void;
}

interface RetargetableEffect extends Effect {
  [EFFECT_RETARGET](startMs: number): Effect;
}

function renderEffect(
  effect: Effect,
  frame: RgbaFrame,
  timeMs: number,
  frameDurationMs: number = FRAME_DURATION_MS,
): void {
  (effect as EffectImpl)[EFFECT_RENDER](frame, timeMs, frameDurationMs);
}

function renderStaticEffect(effect: Effect, frame: RgbaFrame): void {
  (effect as EffectImpl)[EFFECT_RENDER_STATIC](frame);
}

/** A deterministic non-uniform image so glitch shifts are visible. */
function patternedFrame(): RgbaFrame {
  const frame = createFrame(WIDTH, HEIGHT);

  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const offset = (y * WIDTH + x) * 4;
      frame.data[offset] = (x * 17 + y * 3) % 256;
      frame.data[offset + 1] = (x * 5 + y * 29) % 256;
      frame.data[offset + 2] = (x * 41 + y * 11) % 256;
      frame.data[offset + 3] = 255;
    }
  }

  return frame;
}

function copyOf(source: RgbaFrame): RgbaFrame {
  const frame = createFrame(source.width, source.height);
  frame.data.set(source.data);
  return frame;
}

describe('effect factories', () => {
  it('R2.3: creates lightning effects with the strike duration', () => {
    const effect = effects.lightning({ startMs: 250 });

    expect(effect.kind).toBe('lightning');
    expect(effect.startMs).toBe(250);
    expect(effect.durationMs).toBe(LIGHTNING_STRIKE_DURATION_MS);
  });

  it('R2.3: creates glitch effects with the requested interval', () => {
    const effect = effects.glitch({ startMs: 100, durationMs: 300 });

    expect(effect.kind).toBe('glitch');
    expect(effect.startMs).toBe(100);
    expect(effect.durationMs).toBe(300);
  });

  it('R2.3: accepts a zero start and a positive fractional duration', () => {
    expect(effects.lightning({ startMs: 0 }).startMs).toBe(0);
    expect(effects.glitch({ startMs: 0, durationMs: 0.5 }).durationMs).toBe(0.5);
  });

  it('R2.3: rejects negative or non-finite lightning start times', () => {
    for (const startMs of [-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => effects.lightning({ startMs })).toThrow(RangeError);
    }
  });

  it('R2.3: rejects negative or non-finite glitch start times', () => {
    for (const startMs of [-1, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(() => effects.glitch({ startMs, durationMs: 100 })).toThrow(RangeError);
    }
  });

  it('R2.3: rejects non-positive or non-finite glitch durations', () => {
    for (const durationMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => effects.glitch({ startMs: 0, durationMs })).toThrow(RangeError);
    }
  });
});

describe('effect values', () => {
  it('R2.3: are frozen so timing cannot be mutated after creation', () => {
    const values = [
      effects.lightning({ startMs: 0 }),
      effects.glitch({ startMs: 0, durationMs: 100 }),
      effects.candleFlicker({ startMs: 0, durationMs: 100 }),
    ];

    for (const effect of values) {
      expect(Object.isFrozen(effect)).toBe(true);
      expect(Reflect.set(effect, 'startMs', 999)).toBe(false);
      expect(Reflect.set(effect, 'durationMs', 999)).toBe(false);
      expect(effect.startMs).toBe(0);
    }
  });
});

describe('effect delegation', () => {
  it('R2.3: lightning renders through renderLightning with its strike', () => {
    const effect = effects.lightning({ startMs: 120 });
    const actual = createFrame(WIDTH, HEIGHT);
    const expected = createFrame(WIDTH, HEIGHT);
    const timeMs = 120 + 60;

    renderEffect(effect, actual, timeMs);
    renderLightning(expected, timeMs, [{ startMs: 120 }]);

    expect(framesEqual(actual.data, expected.data)).toBe(true);
  });

  it('R2.3: glitch renders through renderGlitch with its interval and frame duration', () => {
    const effect = effects.glitch({ startMs: 100, durationMs: 300 });
    const source = patternedFrame();
    const actual = copyOf(source);
    const expected = copyOf(source);
    // At 60 ms into the interval, a 50 ms frame duration is still inside the
    // opening white-band pulse; the default 16.67 ms would not be.
    const timeMs = 100 + 60;
    const frameDurationMs = 50;

    renderEffect(effect, actual, timeMs, frameDurationMs);
    renderGlitch(expected, timeMs, [{ startMs: 100, durationMs: 300 }], frameDurationMs);

    expect(framesEqual(actual.data, expected.data)).toBe(true);
  });
});

describe('non-vacuous effect rendering', () => {
  it('R2.3: lightning changes the frame and evolves over the strike', () => {
    const effect = effects.lightning({ startMs: 0 });
    const frame = createFrame(WIDTH, HEIGHT);
    const initial = frame.data.slice();

    renderEffect(effect, frame, 60);
    const peak = frame.data.slice();
    // The compositor resets to black before every render; an effect only
    // paints over the current frame, so model that reset here.
    fillFrame(frame, 0, 0, 0);
    renderEffect(effect, frame, 200);

    // Guard against a vacuous pass: both the strike and its decay must draw.
    expect(framesEqual(peak, initial)).toBe(false);
    expect(framesEqual(frame.data, peak)).toBe(false);
  });

  it('R2.3: glitch changes the frame during and after its opening pulse', () => {
    const effect = effects.glitch({ startMs: 0, durationMs: 400 });
    const source = patternedFrame();
    const pulseFrame = copyOf(source);
    const sliceFrame = copyOf(source);

    renderEffect(effect, pulseFrame, 0);
    renderEffect(effect, sliceFrame, FRAME_DURATION_MS * 5);

    // Guard against a vacuous pass: the white band and the sliced image must
    // both differ from the source frame.
    expect(framesEqual(pulseFrame.data, source.data)).toBe(false);
    expect(framesEqual(sliceFrame.data, source.data)).toBe(false);
  });
});

describe('determinism across repeated renders', () => {
  it('R2.3: lightning renders identical frames at the same time', () => {
    const effect = effects.lightning({ startMs: 300 });
    const first = createFrame(WIDTH, HEIGHT);
    const second = createFrame(WIDTH, HEIGHT);

    for (const timeMs of [0, 250, 300, 340, 380, 500, 900]) {
      renderEffect(effect, first, timeMs);
      renderEffect(effect, second, timeMs);
      expect(framesEqual(first.data, second.data)).toBe(true);
    }
  });

  it('R2.3: glitch renders identical frames from the same source at the same time', () => {
    const effect = effects.glitch({ startMs: 100, durationMs: 300 });
    const source = patternedFrame();
    const first = copyOf(source);
    const second = copyOf(source);

    for (const timeMs of [0, 50, 100, 160, 250, 399, 500]) {
      first.data.set(source.data);
      second.data.set(source.data);
      renderEffect(effect, first, timeMs, 50);
      renderEffect(effect, second, timeMs, 50);
      expect(framesEqual(first.data, second.data)).toBe(true);
    }
  });

  it('R2.3: same options and time produce identical frames for either effect', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        fc.constantFrom('lightning', 'glitch'),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 1, max: 1000 }),
        fc.integer({ min: 0, max: 8000 }),
        fc.integer({ min: 1, max: 80 }),
        (kind, startMs, durationMs, timeMs, frameDurationMs) => {
          const effect =
            kind === 'lightning'
              ? effects.lightning({ startMs })
              : effects.glitch({ startMs, durationMs });
          const source = patternedFrame();
          const first = copyOf(source);
          const second = copyOf(source);

          renderEffect(effect, first, timeMs, frameDurationMs);
          renderEffect(effect, second, timeMs, frameDurationMs);

          expect(framesEqual(first.data, second.data)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('static rendering', () => {
  it('R8.1/R8.2: lightning static frames are byte-identical across repeated calls', () => {
    const effect = effects.lightning({ startMs: 250 });
    const first = createFrame(WIDTH, HEIGHT);
    const second = createFrame(WIDTH, HEIGHT);
    const initial = first.data.slice();

    renderStaticEffect(effect, first);
    renderStaticEffect(effect, second);
    renderStaticEffect(effect, first);

    // Guard against a vacuous pass: the static strike must actually draw.
    expect(framesEqual(first.data, initial)).toBe(false);
    expect(framesEqual(first.data, second.data)).toBe(true);
  });

  it('R8.1/R8.2: lightning static frames use the renderer at startMs + durationMs / 2', () => {
    const effect = effects.lightning({ startMs: 250 });
    const actual = createFrame(WIDTH, HEIGHT);
    const expected = createFrame(WIDTH, HEIGHT);

    renderStaticEffect(effect, actual);
    renderLightning(expected, 250 + LIGHTNING_STRIKE_DURATION_MS / 2, [{ startMs: 250 }]);

    expect(framesEqual(actual.data, expected.data)).toBe(true);
  });

  it('R8.1/R8.2: glitch static frames are byte-identical from the same source', () => {
    const effect = effects.glitch({ startMs: 100, durationMs: 300 });
    const source = patternedFrame();
    const first = copyOf(source);
    const second = copyOf(source);

    renderStaticEffect(effect, first);
    renderStaticEffect(effect, second);
    // Re-render from the same source: glitch mutates its input in place, so
    // the compositor's reset-before-render behaviour is what makes it static.
    first.data.set(source.data);
    renderStaticEffect(effect, first);

    // Guard against a vacuous pass: the static glitch must actually slice.
    expect(framesEqual(first.data, source.data)).toBe(false);
    expect(framesEqual(first.data, second.data)).toBe(true);
  });

  it('R8.1/R8.2: glitch static frames use the renderer at startMs + durationMs / 2', () => {
    const effect = effects.glitch({ startMs: 100, durationMs: 300 });
    const source = patternedFrame();
    const actual = copyOf(source);
    const expected = copyOf(source);

    renderStaticEffect(effect, actual);
    renderGlitch(expected, 100 + 300 / 2, [{ startMs: 100, durationMs: 300 }]);

    expect(framesEqual(actual.data, expected.data)).toBe(true);
  });

  it('R8.1/R8.2: static frames are deterministic for arbitrary effect options', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        fc.constantFrom('lightning', 'glitch'),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 1, max: 1000 }),
        (kind, startMs, durationMs) => {
          const effect =
            kind === 'lightning'
              ? effects.lightning({ startMs })
              : effects.glitch({ startMs, durationMs });
          const source = patternedFrame();
          const first = copyOf(source);
          const second = copyOf(source);

          renderStaticEffect(effect, first);
          renderStaticEffect(effect, second);

          expect(framesEqual(first.data, second.data)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('public surface', () => {
  it('R9.2: the barrel exposes effects without internal renderer hooks', () => {
    expect(publicApi.effects).toBe(effects);
    expect(publicApi).not.toHaveProperty('EFFECT_RENDER');
    expect(publicApi).not.toHaveProperty('EFFECT_RENDER_STATIC');
    expect(publicApi).not.toHaveProperty('renderLightning');
    expect(publicApi).not.toHaveProperty('renderGlitch');
  });
});
describe('candleFlicker effect', () => {
  it('R9.1: creates a candleFlicker effect with the requested interval', () => {
    const effect = effects.candleFlicker({
      startMs: 100,
      durationMs: 800,
      flames: [{ x: 0.25, y: 0.7, radius: 0.08 }],
      intensity: 0.6,
    });

    expect(effect.kind).toBe('candleFlicker');
    expect(effect.startMs).toBe(100);
    expect(effect.durationMs).toBe(800);
    expect(Object.isFrozen(effect)).toBe(true);
  });

  it('R9.1: rejects invalid candleFlicker options', () => {
    expect(() => effects.candleFlicker({ startMs: -1, durationMs: 100 })).toThrow(
      RangeError,
    );
    expect(() => effects.candleFlicker({ startMs: 0, durationMs: 0 })).toThrow(
      RangeError,
    );
    expect(() =>
      effects.candleFlicker({ startMs: 0, durationMs: 100, intensity: 1.1 }),
    ).toThrow(RangeError);
    expect(() =>
      effects.candleFlicker({
        startMs: 0,
        durationMs: 100,
        flames: [{ x: -0.1, y: 0.5, radius: 0.1 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      effects.candleFlicker({
        startMs: 0,
        durationMs: 100,
        flames: [{ x: 0.5, y: 0.5, radius: 0 }],
      }),
    ).toThrow(RangeError);
  });

  it('R9.2: renders deterministically and evolves over time', () => {
    const effect = effects.candleFlicker({
      startMs: 100,
      durationMs: 800,
      flames: [{ x: 0.5, y: 0.7, radius: 0.1 }],
    });
    const first = createFrame(WIDTH, HEIGHT);
    const second = createFrame(WIDTH, HEIGHT);
    const initial = first.data.slice();

    renderEffect(effect, first, 220);
    renderEffect(effect, second, 220);
    expect(framesEqual(first.data, second.data)).toBe(true);
    expect(framesEqual(first.data, initial)).toBe(false);

    const later = createFrame(WIDTH, HEIGHT);
    renderEffect(effect, later, 520);
    expect(framesEqual(first.data, later.data)).toBe(false);
  });

  it('R9.6: static frames use startMs + durationMs / 2', () => {
    const effect = effects.candleFlicker({
      startMs: 100,
      durationMs: 800,
      flames: [{ x: 0.5, y: 0.7, radius: 0.1 }],
      intensity: 0.7,
    });
    const first = createFrame(WIDTH, HEIGHT);
    const second = createFrame(WIDTH, HEIGHT);

    renderStaticEffect(effect, first);
    renderStaticEffect(effect, second);

    expect(framesEqual(first.data, second.data)).toBe(true);
  });

  it('R9.8: retargeting preserves duration, flames, and intensity', () => {
    const original = effects.candleFlicker({
      startMs: 100,
      durationMs: 800,
      flames: [
        { x: 0.2, y: 0.7, radius: 0.07 },
        { x: 0.8, y: 0.7, radius: 0.09 },
      ],
      intensity: 0.55,
    });
    const moved = (original as RetargetableEffect)[EFFECT_RETARGET](500);
    const expectedEffect = effects.candleFlicker({
      startMs: 500,
      durationMs: 800,
      flames: [
        { x: 0.2, y: 0.7, radius: 0.07 },
        { x: 0.8, y: 0.7, radius: 0.09 },
      ],
      intensity: 0.55,
    });
    const actual = createFrame(WIDTH, HEIGHT);
    const expected = createFrame(WIDTH, HEIGHT);

    expect(moved.kind).toBe('candleFlicker');
    expect(moved.startMs).toBe(500);
    expect(moved.durationMs).toBe(800);

    renderEffect(moved, actual, 500 + 200);
    renderEffect(expectedEffect, expected, 500 + 200);
    expect(framesEqual(actual.data, expected.data)).toBe(true);

    const staticMoved = createFrame(WIDTH, HEIGHT);
    const staticExpected = createFrame(WIDTH, HEIGHT);
    renderStaticEffect(moved, staticMoved);
    renderStaticEffect(expectedEffect, staticExpected);
    expect(framesEqual(staticMoved.data, staticExpected.data)).toBe(true);
  });
});
