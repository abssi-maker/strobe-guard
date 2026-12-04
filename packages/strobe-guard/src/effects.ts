import { type RgbaFrame } from './frame';
import { type GlitchInterval, renderGlitch } from './glitch';
import {
  LIGHTNING_STRIKE_DURATION_MS,
  type LightningStrike,
  renderLightning,
} from './lightning';

/** The deterministic effects an app can register with a compositor. */
export type EffectKind = 'lightning' | 'glitch';

/**
 * A deterministic, frame-mutating visual created by `effects.*`.
 *
 * Effect values are opaque: apps pass them to `compositor.add(effect)` and
 * never inspect or implement the rendering hooks.
 */
export interface Effect {
  readonly kind: EffectKind;
  readonly startMs: number;
  readonly durationMs: number;
}

export interface LightningEffectOptions {
  /** Strike start time in milliseconds. */
  readonly startMs: number;
}

export interface GlitchEffectOptions {
  /** Interval start time in milliseconds. */
  readonly startMs: number;
  /** Interval length in milliseconds. */
  readonly durationMs: number;
}

/**
 * Internal renderer hook. Exported only so the compositor can invoke it; it is
 * deliberately not re-exported from the package entry point.
 */
export const EFFECT_RENDER = Symbol('strobe-guard.effect.render');

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
}

/**
 * Creates frozen Effect values. Rendering is delegated to the existing
 * deterministic effect renderers, so the same options always render the same
 * pixels at the same time.
 */
export const effects: {
  lightning(options: LightningEffectOptions): Effect;
  glitch(options: GlitchEffectOptions): Effect;
} = {
  lightning({ startMs }: LightningEffectOptions): Effect {
    assertStartMs(startMs);

    const strike: LightningStrike = Object.freeze({ startMs });
    const effect: EffectImpl = {
      kind: 'lightning',
      startMs,
      durationMs: LIGHTNING_STRIKE_DURATION_MS,
      [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, _frameDurationMs: number): void {
        renderLightning(frame, timeMs, [strike]);
      },
    };

    return Object.freeze(effect);
  },

  glitch({ startMs, durationMs }: GlitchEffectOptions): Effect {
    assertStartMs(startMs);
    assertDurationMs(durationMs);

    const interval: GlitchInterval = Object.freeze({ startMs, durationMs });
    const effect: EffectImpl = {
      kind: 'glitch',
      startMs,
      durationMs,
      [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void {
        renderGlitch(frame, timeMs, [interval], frameDurationMs);
      },
    };

    return Object.freeze(effect);
  },
};

function assertStartMs(startMs: number): void {
  if (!Number.isFinite(startMs) || startMs < 0) {
    throw new RangeError(`Effect startMs must be a finite non-negative number, got ${startMs}`);
  }
}

function assertDurationMs(durationMs: number): void {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new RangeError(`Effect durationMs must be a finite positive number, got ${durationMs}`);
  }
}