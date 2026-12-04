import { type RgbaFrame } from './frame';
import { delineariseChannel, lineariseChannel } from './luminance';
import { mulberry32 } from './random';

/** One candle flame position, expressed as fractions of the frame size. */
export interface CandleFlame {
  /** Centre x as a fraction of frame width, 0..1. */
  readonly x: number;
  /** Centre y as a fraction of frame height, 0..1. */
  readonly y: number;
  /** Radius as a fraction of min(width, height), greater than 0. */
  readonly radius: number;
}

/** Options for the deterministic candle-flicker effect. */
export interface CandleFlickerEffectOptions {
  /** Effect start time in milliseconds. */
  readonly startMs: number;
  /** Effect duration in milliseconds. */
  readonly durationMs: number;
  /** Flames to render. Defaults to one centred flame. */
  readonly flames?: readonly CandleFlame[];
  /** Peak scale in [0, 1]; defaults to 1. */
  readonly intensity?: number;
}

/** Internal render specification resolved by the effect factory. */
export interface CandleFlickerRenderSpec {
  readonly startMs: number;
  readonly durationMs: number;
  readonly flames: readonly CandleFlame[];
  readonly intensity: number;
  readonly seed: number;
}

export const DEFAULT_CANDLE_FLAMES: readonly CandleFlame[] = Object.freeze([
  Object.freeze({ x: 0.5, y: 0.72, radius: 0.08 }),
]);

// Candle amber, not saturated red. Its relative luminance is about 0.47, so
// the 0.8..1.0 modulation below changes luminance by less than 0.10.
const AMBER_SRGB = [240, 168, 50] as const;
const AMBER_LINEAR = AMBER_SRGB.map((channel) => lineariseChannel(channel));

const MODULATION_BASE = 0.9;
const MODULATION_SLOW = 0.06;
const MODULATION_FAST = 0.04;
const SWAY_X_RATIO = 0.08;
const SWAY_Y_RATIO = 0.05;

/**
 * Composites deterministic candle flames over an existing frame.
 *
 * The effect is a no-op outside its active interval, so it never erases other
 * effects. Two slow sine components keep the flicker shallow: the combined
 * modulation stays within 10% of peak, below the WCAG general-flash change
 * threshold for this amber. Reduced-motion rendering is handled by the
 * factory's static hook, not by a time-dependent branch here.
 */
export function renderCandleFlicker(
  frame: RgbaFrame,
  timeMs: number,
  spec: CandleFlickerRenderSpec,
): void {
  if (timeMs < spec.startMs || timeMs >= spec.startMs + spec.durationMs) {
    return;
  }

  const { width, height, data } = frame;
  const minDimension = Math.min(width, height);
  const localSeconds = (timeMs - spec.startMs) / 1000;

  for (let index = 0; index < spec.flames.length; index += 1) {
    const flame = spec.flames[index]!;
    const random = mulberry32((spec.seed + index) >>> 0);
    const phase = random() * Math.PI * 2;
    const fastPhase = random() * Math.PI * 2;
    const rate = 0.85 + random() * 0.3;
    const radiusPx = flame.radius * minDimension;
    if (radiusPx <= 0) {
      continue;
    }

    const swayX = Math.sin(localSeconds * Math.PI * 0.62 * rate + phase) * radiusPx * SWAY_X_RATIO;
    const swayY = Math.cos(localSeconds * Math.PI * 0.44 * rate + fastPhase) * radiusPx * SWAY_Y_RATIO;
    const centreX = flame.x * width + swayX;
    const centreY = flame.y * height + swayY;
    const modulation =
      MODULATION_BASE +
      MODULATION_SLOW * Math.sin(localSeconds * Math.PI * 2 * 0.7 * rate + phase) +
      MODULATION_FAST * Math.sin(localSeconds * Math.PI * 2 * 1.1 * rate + fastPhase);

    const left = Math.max(0, Math.floor(centreX - radiusPx));
    const right = Math.min(width - 1, Math.ceil(centreX + radiusPx));
    const top = Math.max(0, Math.floor(centreY - radiusPx));
    const bottom = Math.min(height - 1, Math.ceil(centreY + radiusPx));

    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) {
        const distance = Math.hypot(x - centreX, y - centreY) / radiusPx;
        if (distance >= 1) {
          continue;
        }

        const falloff = 1 - distance;
        const strength = falloff * falloff * modulation * spec.intensity;
        if (strength <= 0) {
          continue;
        }

        const offset = (y * width + x) * 4;
        data[offset] = delineariseChannel(
          lineariseChannel(data[offset]!) + AMBER_LINEAR[0]! * strength,
        );
        data[offset + 1] = delineariseChannel(
          lineariseChannel(data[offset + 1]!) + AMBER_LINEAR[1]! * strength,
        );
        data[offset + 2] = delineariseChannel(
          lineariseChannel(data[offset + 2]!) + AMBER_LINEAR[2]! * strength,
        );
        data[offset + 3] = 255;
      }
    }
  }
}
