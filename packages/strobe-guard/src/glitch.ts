import { type Canvas2dContext, type RgbaFrame, createFrame, paintFrame } from './frame';
import { mulberry32 } from './random';

export interface GlitchInterval {
  /** Interval start time in milliseconds. */
  startMs: number;
  /** Interval length in milliseconds. */
  durationMs: number;
}

const PULSE_FRAMES = 3;
const BAND_TOP_RATIO = 0.1;
const BAND_BOTTOM_RATIO = 0.9;
const DEFAULT_FRAME_DURATION_MS = 1000 / 60;

/**
 * Renders a glitch interval into `frame`.
 *
 * Each interval opens with a white band over most of the frame for a few
 * frames, then breaks the image into horizontally shifted slices with
 * per-channel offsets for a chromatic-aberration look.
 */
export function renderGlitch(
  frame: RgbaFrame,
  timeMs: number,
  intervals: readonly GlitchInterval[],
  frameDurationMs: number = DEFAULT_FRAME_DURATION_MS,
): void {
  const active = findActiveInterval(intervals, timeMs);
  if (active === undefined) {
    return;
  }

  const random = mulberry32(Math.trunc(active.startMs));
  const { width, height, data } = frame;
  const source = data.slice();
  const sliceCount = 6 + Math.floor(random() * 8);
  const sliceHeight = Math.max(1, Math.ceil(height / sliceCount));
  const maxShift = Math.max(1, Math.round(width * 0.12));

  for (let top = 0; top < height; top += sliceHeight) {
    const bottom = Math.min(height, top + sliceHeight);
    const shift = Math.floor((random() * 2 - 1) * maxShift);

    // The shift is constant within a slice, so resolve the wrapped source
    // offsets once per slice instead of once per pixel.
    const redOffsets = new Uint32Array(width);
    const blueOffsets = new Uint32Array(width);
    for (let x = 0; x < width; x += 1) {
      redOffsets[x] = wrap(x - shift, width) * 4;
      blueOffsets[x] = wrap(x + shift, width) * 4;
    }

    for (let y = top; y < bottom; y += 1) {
      const rowOffset = y * width * 4;

      for (let x = 0; x < width; x += 1) {
        const target = rowOffset + x * 4;
        data[target] = source[rowOffset + redOffsets[x]!]!;
        data[target + 1] = source[target + 1]!;
        data[target + 2] = source[rowOffset + blueOffsets[x]!]!;
        data[target + 3] = source[target + 3]!;
      }
    }
  }

  const frameIndex = Math.floor((timeMs - active.startMs) / frameDurationMs);
  if (frameIndex < PULSE_FRAMES) {
    drawWhiteBand(frame);
  }
}

/** Convenience wrapper that renders straight into a canvas 2D context. */
export function renderGlitchToCanvas(
  context: Canvas2dContext,
  timeMs: number,
  intervals: readonly GlitchInterval[],
  frameDurationMs?: number,
): void {
  const frame = createFrame(context.canvas.width, context.canvas.height);
  renderGlitch(frame, timeMs, intervals, frameDurationMs);
  paintFrame(context, frame);
}

function findActiveInterval(
  intervals: readonly GlitchInterval[],
  timeMs: number,
): GlitchInterval | undefined {
  let active: GlitchInterval | undefined;

  for (const interval of intervals) {
    if (timeMs >= interval.startMs && timeMs < interval.startMs + interval.durationMs) {
      if (active === undefined || interval.startMs > active.startMs) {
        active = interval;
      }
    }
  }

  return active;
}

function drawWhiteBand(frame: RgbaFrame): void {
  const { width, height, data } = frame;
  const top = Math.floor(height * BAND_TOP_RATIO);
  const bottom = Math.min(height, Math.ceil(height * BAND_BOTTOM_RATIO));

  for (let y = top; y < bottom; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      data[offset] = 255;
      data[offset + 1] = 255;
      data[offset + 2] = 255;
      data[offset + 3] = 255;
    }
  }
}

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}
