import {
  type Canvas2dContext,
  type RgbaFrame,
  createFrame,
  fillFrame,
  paintFrame,
} from './frame';
import {
  delineariseChannel,
  lineariseChannel,
  meanRelativeLuminance,
  relativeLuminanceFromLinear,
} from './luminance';
import { mulberry32 } from './random';

export interface LightningStrike {
  /** Strike start time in milliseconds. */
  startMs: number;
}

const DARK_LUMINANCE = 0.02;
const BRIGHT_LUMINANCE = 0.9;

const ATTACK_MS = 40;
const HOLD_MS = 40;
const DECAY_MS = 260;
export const LIGHTNING_STRIKE_DURATION_MS = ATTACK_MS + HOLD_MS + DECAY_MS;

// Storm-blue hue for the sky; the bolt uses a violet hue. Both are scaled to
// the current flash luminance so the bolt never changes the frame's mean.
const SKY_HUE_SRGB = [10, 14, 28] as const;
const SKY_HUE_LINEAR = [
  lineariseChannel(SKY_HUE_SRGB[0]),
  lineariseChannel(SKY_HUE_SRGB[1]),
  lineariseChannel(SKY_HUE_SRGB[2]),
] as const;
const SKY_HUE_LUMINANCE = relativeLuminanceFromLinear(
  SKY_HUE_LINEAR[0],
  SKY_HUE_LINEAR[1],
  SKY_HUE_LINEAR[2],
);

const BOLT_HUE_LINEAR = [0.4, 0.2, 1.0] as const;
const BOLT_HUE_LUMINANCE = relativeLuminanceFromLinear(
  BOLT_HUE_LINEAR[0],
  BOLT_HUE_LINEAR[1],
  BOLT_HUE_LINEAR[2],
);

/**
 * Renders the lightning state at `timeMs` into `frame`.
 *
 * Each strike drives the whole frame from a dark storm colour to a bright
 * flash and back, with a jagged bolt drawn in an iso-luminant hue.
 */
export function renderLightning(
  frame: RgbaFrame,
  timeMs: number,
  strikes: readonly LightningStrike[],
): void {
  let envelope = 0;
  let activeStrike: LightningStrike | null = null;

  for (const strike of strikes) {
    const value = strikeEnvelope(timeMs - strike.startMs);
    if (value > envelope) {
      envelope = value;
      activeStrike = strike;
    }
  }

  const luminance = DARK_LUMINANCE + (BRIGHT_LUMINANCE - DARK_LUMINANCE) * envelope;
  const skyScale = luminance / SKY_HUE_LUMINANCE;

  fillFrame(
    frame,
    delineariseChannel(SKY_HUE_LINEAR[0] * skyScale),
    delineariseChannel(SKY_HUE_LINEAR[1] * skyScale),
    delineariseChannel(SKY_HUE_LINEAR[2] * skyScale),
  );

  if (activeStrike !== null && envelope > 0) {
    drawBolt(frame, activeStrike, luminance);
  }
}

/** Convenience wrapper that renders straight into a canvas 2D context. */
export function renderLightningToCanvas(
  context: Canvas2dContext,
  timeMs: number,
  strikes: readonly LightningStrike[],
): void {
  const frame = createFrame(context.canvas.width, context.canvas.height);
  renderLightning(frame, timeMs, strikes);
  paintFrame(context, frame);
}

/**
 * Composites one strike over an existing frame for the effects compositor.
 *
 * `renderLightning` paints a full sky even when the strike is inactive, which
 * would let a later lightning effect erase an earlier one. The compositor
 * needs the opposite: an inactive strike is a no-op, and an active strike only
 * replaces the frame when it is brighter than the content already there.
 * Multiple lightning effects therefore combine by their brightest envelope
 * instead of by registration-order overwrite, so every registered effect
 * stays visible to the meter and the budget.
 *
 * @internal
 */
export function compositeLightning(
  frame: RgbaFrame,
  timeMs: number,
  strike: LightningStrike,
): void {
  const envelope = strikeEnvelope(timeMs - strike.startMs);
  if (envelope <= 0) {
    return;
  }

  const luminance = DARK_LUMINANCE + (BRIGHT_LUMINANCE - DARK_LUMINANCE) * envelope;
  const currentMean = meanRelativeLuminance(frame.data, frame.width, frame.height);
  if (luminance <= currentMean) {
    return;
  }

  renderLightning(frame, timeMs, [strike]);
}

function strikeEnvelope(ageMs: number): number {
  if (ageMs < 0 || ageMs >= LIGHTNING_STRIKE_DURATION_MS) {
    return 0;
  }
  if (ageMs < ATTACK_MS) {
    return ageMs / ATTACK_MS;
  }
  if (ageMs < ATTACK_MS + HOLD_MS) {
    return 1;
  }
  return 1 - (ageMs - ATTACK_MS - HOLD_MS) / DECAY_MS;
}

function drawBolt(frame: RgbaFrame, strike: LightningStrike, luminance: number): void {
  const random = mulberry32(Math.trunc(strike.startMs));
  const boltScale = luminance / BOLT_HUE_LUMINANCE;
  const r = delineariseChannel(BOLT_HUE_LINEAR[0] * boltScale);
  const g = delineariseChannel(BOLT_HUE_LINEAR[1] * boltScale);
  const b = delineariseChannel(BOLT_HUE_LINEAR[2] * boltScale);
  const thickness = Math.max(1, Math.round(Math.min(frame.width, frame.height) * 0.012));
  const segments = 7 + Math.floor(random() * 4);

  let x = frame.width * (0.25 + random() * 0.5);
  let y = 0;

  for (let segment = 1; segment <= segments; segment += 1) {
    const nextY = Math.min(frame.height - 1, (frame.height * segment) / segments);
    const nextX = Math.min(
      frame.width - 1,
      Math.max(0, x + (random() - 0.5) * frame.width * 0.18),
    );

    stampLine(frame, x, y, nextX, nextY, thickness, r, g, b);
    x = nextX;
    y = nextY;
  }
}

function stampLine(
  frame: RgbaFrame,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  r: number,
  g: number,
  b: number,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy))));
  const radius = Math.floor(thickness / 2);

  for (let step = 0; step <= steps; step += 1) {
    const x = Math.round(x0 + (dx * step) / steps);
    const y = Math.round(y0 + (dy * step) / steps);
    stamp(frame, x, y, radius, r, g, b);
  }
}

function stamp(
  frame: RgbaFrame,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
): void {
  const { width, height, data } = frame;
  const top = Math.max(0, cy - radius);
  const bottom = Math.min(height - 1, cy + radius);
  const left = Math.max(0, cx - radius);
  const right = Math.min(width - 1, cx + radius);

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
      data[offset + 3] = 255;
    }
  }
}
