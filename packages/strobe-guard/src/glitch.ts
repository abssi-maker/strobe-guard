import { type Canvas2dContext, type RgbaFrame, createFrame, paintFrame } from './frame';
import { mulberry32 } from './random';

export interface GlitchInterval {
  /** Interval start time in milliseconds. */
  startMs: number;
  /** Interval length in milliseconds. */
  durationMs: number;
}

/**
 * Renders a horizontal-slice glitch into `frame`.
 *
 * Each slice shifts the R, G and B channels by different amounts with
 * wrap-around. Every channel is therefore a permutation of the original
 * channel, so the frame's mean relative luminance is preserved exactly and
 * the glitch cannot create or remove a general flash.
 */
export function renderGlitch(
  frame: RgbaFrame,
  timeMs: number,
  intervals: readonly GlitchInterval[],
): void {
  const active = intervals.find(
    (interval) => timeMs >= interval.startMs && timeMs < interval.startMs + interval.durationMs,
  );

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
}

/** Convenience wrapper that renders straight into a canvas 2D context. */
export function renderGlitchToCanvas(
  context: Canvas2dContext,
  timeMs: number,
  intervals: readonly GlitchInterval[],
): void {
  const frame = createFrame(context.canvas.width, context.canvas.height);
  renderGlitch(frame, timeMs, intervals);
  paintFrame(context, frame);
}

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}
