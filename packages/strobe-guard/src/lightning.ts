import { type Canvas2dContext, type RgbaFrame, createFrame, paintFrame } from './frame';
import { delineariseChannel, lineariseChannel, relativeLuminanceFromLinear } from './luminance';
import { mulberry32 } from './random';

export interface LightningStrike {
  /** Strike start time in milliseconds. */
  startMs: number;
}

/**
 * Peak mean relative-luminance swing of a strike.
 *
 * It is deliberately below the 0.10 WCAG general-flash threshold: the effect
 * can never produce a general flash on its own, so no runtime limiter is
 * needed yet. The bolt itself is drawn in an iso-luminant colour, so it does
 * not change the frame's mean relative luminance.
 */
export const LIGHTNING_LUMINANCE_SWING = 0.06;

const ATTACK_MS = 24;
const DECAY_MS = 300;
export const LIGHTNING_STRIKE_DURATION_MS = ATTACK_MS + DECAY_MS;

const BASE_SRGB = [10, 14, 28] as const;
const BASE_LINEAR = [
  lineariseChannel(BASE_SRGB[0]),
  lineariseChannel(BASE_SRGB[1]),
  lineariseChannel(BASE_SRGB[2]),
] as const;
const BASE_LUMINANCE = relativeLuminanceFromLinear(
  BASE_LINEAR[0],
  BASE_LINEAR[1],
  BASE_LINEAR[2],
);

const BOLT_HUE_LINEAR = [0.4, 0.2, 1.0] as const;
const BOLT_HUE_LUMINANCE = relativeLuminanceFromLinear(
  BOLT_HUE_LINEAR[0],
  BOLT_HUE_LINEAR[1],
  BOLT_HUE_LINEAR[2],
);

/** Renders the lightning state at `timeMs` into `frame`. */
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

  const luminance = BASE_LUMINANCE + LIGHTNING_LUMINANCE_SWING * envelope;
  const backgroundScale = luminance / BASE_LUMINANCE;

  fillFrame(
    frame,
    delineariseChannel(BASE_LINEAR[0] * backgroundScale),
    delineariseChannel(BASE_LINEAR[1] * backgroundScale),
    delineariseChannel(BASE_LINEAR[2] * backgroundScale),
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

function strikeEnvelope(ageMs: number): number {
  if (ageMs < 0 || ageMs >= LIGHTNING_STRIKE_DURATION_MS) {
    return 0;
  }
  if (ageMs < ATTACK_MS) {
    return ageMs / ATTACK_MS;
  }
  return 1 - (ageMs - ATTACK_MS) / DECAY_MS;
}

function fillFrame(frame: RgbaFrame, r: number, g: number, b: number): void {
  const { data } = frame;
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = r;
    data[offset + 1] = g;
    data[offset + 2] = b;
    data[offset + 3] = 255;
  }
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
