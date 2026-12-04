import {
  type CandleFlame,
  type CandleFlickerEffectOptions,
  type CandleFlickerRenderSpec,
  DEFAULT_CANDLE_FLAMES,
  renderCandleFlicker,
} from './candleFlicker';
import { type RgbaFrame } from './frame';
import { type GlitchInterval, renderGlitch } from './glitch';
import {
  LIGHTNING_STRIKE_DURATION_MS,
  type LightningStrike,
  compositeLightning,
  renderLightning,
} from './lightning';

/** The deterministic effects an app can register with a compositor. */
export type EffectKind = 'lightning' | 'glitch' | 'candleFlicker';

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

/**
 * Internal static-render hook used for reduced-motion output. The frame is
 * rendered at a fixed effect-local time, so it is byte-identical at every
 * sample time. Exported only so the compositor can invoke it; it is
 * deliberately not re-exported from the package entry point.
 */
export const EFFECT_RENDER_STATIC = Symbol('strobe-guard.effect.renderStatic');

/**
 * Internal retarget hook. The shared budget uses it to move an effect while
 * preserving effect-specific options such as glitch duration or candle
 * flames. It is deliberately not re-exported from the package entry point.
 */
export const EFFECT_RETARGET = Symbol('strobe-guard.effect.retarget');

export interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
  [EFFECT_RENDER_STATIC](frame: RgbaFrame): void;
  [EFFECT_RETARGET](startMs: number): Effect;
}

/**
 * Creates frozen Effect values. Rendering is delegated to the existing
 * deterministic effect renderers, so the same options always render the same
 * pixels at the same time.
 */
export const effects: {
  lightning(options: LightningEffectOptions): Effect;
  glitch(options: GlitchEffectOptions): Effect;
  candleFlicker(options: CandleFlickerEffectOptions): Effect;
} = {
  lightning({ startMs }: LightningEffectOptions): Effect {
    assertStartMs(startMs);

    const strike: LightningStrike = Object.freeze({ startMs });
    const staticTimeMs = startMs + LIGHTNING_STRIKE_DURATION_MS / 2;
    const effect: EffectImpl = {
      kind: 'lightning',
      startMs,
      durationMs: LIGHTNING_STRIKE_DURATION_MS,
      [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, _frameDurationMs: number): void {
        compositeLightning(frame, timeMs, strike);
      },
      [EFFECT_RENDER_STATIC](frame: RgbaFrame): void {
        renderLightning(frame, staticTimeMs, [strike]);
      },
      [EFFECT_RETARGET](nextStartMs: number): Effect {
        return effects.lightning({ startMs: nextStartMs });
      },
    };

    return Object.freeze(effect);
  },

  glitch({ startMs, durationMs }: GlitchEffectOptions): Effect {
    assertStartMs(startMs);
    assertDurationMs(durationMs);

    const interval: GlitchInterval = Object.freeze({ startMs, durationMs });
    const staticTimeMs = startMs + durationMs / 2;
    const effect: EffectImpl = {
      kind: 'glitch',
      startMs,
      durationMs,
      [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void {
        renderGlitch(frame, timeMs, [interval], frameDurationMs);
      },
      [EFFECT_RENDER_STATIC](frame: RgbaFrame): void {
        // The static hook has no time or frame-duration input: the default
        // 60 fps frame duration keeps the representative frame deterministic.
        renderGlitch(frame, staticTimeMs, [interval]);
      },
      [EFFECT_RETARGET](nextStartMs: number): Effect {
        return effects.glitch({ startMs: nextStartMs, durationMs });
      },
    };

    return Object.freeze(effect);
  },

  candleFlicker({
    startMs,
    durationMs,
    flames,
    intensity = 1,
  }: CandleFlickerEffectOptions): Effect {
    assertStartMs(startMs);
    assertDurationMs(durationMs);
    assertIntensity(intensity);

    const resolvedFlames = resolveFlames(flames);
    const spec: CandleFlickerRenderSpec = Object.freeze({
      startMs,
      durationMs,
      flames: resolvedFlames,
      intensity,
      seed: Math.trunc(startMs),
    });
    const staticTimeMs = startMs + durationMs / 2;
    const effect: EffectImpl = {
      kind: 'candleFlicker',
      startMs,
      durationMs,
      [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, _frameDurationMs: number): void {
        renderCandleFlicker(frame, timeMs, spec);
      },
      [EFFECT_RENDER_STATIC](frame: RgbaFrame): void {
        renderCandleFlicker(frame, staticTimeMs, spec);
      },
      [EFFECT_RETARGET](nextStartMs: number): Effect {
        return effects.candleFlicker({
          startMs: nextStartMs,
          durationMs,
          flames: resolvedFlames,
          intensity,
        });
      },
    };

    return Object.freeze(effect);
  },
};

function resolveFlames(flames: readonly CandleFlame[] | undefined): readonly CandleFlame[] {
  const source = flames ?? DEFAULT_CANDLE_FLAMES;
  return Object.freeze(
    source.map((flame, index) => {
      assertFlame(flame, index);
      return Object.freeze({ x: flame.x, y: flame.y, radius: flame.radius });
    }),
  );
}

function assertFlame(flame: CandleFlame, index: number): void {
  if (!Number.isFinite(flame.x) || flame.x < 0 || flame.x > 1) {
    throw new RangeError(`Candle flame ${index} x must be in [0, 1], got ${flame.x}`);
  }
  if (!Number.isFinite(flame.y) || flame.y < 0 || flame.y > 1) {
    throw new RangeError(`Candle flame ${index} y must be in [0, 1], got ${flame.y}`);
  }
  if (!Number.isFinite(flame.radius) || flame.radius <= 0 || flame.radius > 1) {
    throw new RangeError(
      `Candle flame ${index} radius must be in (0, 1], got ${flame.radius}`,
    );
  }
}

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

function assertIntensity(intensity: number): void {
  if (!Number.isFinite(intensity) || intensity < 0 || intensity > 1) {
    throw new RangeError(`Effect intensity must be in [0, 1], got ${intensity}`);
  }
}

export type { CandleFlame, CandleFlickerEffectOptions } from './candleFlicker';
