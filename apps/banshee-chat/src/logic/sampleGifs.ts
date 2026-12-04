import { GIFEncoder } from 'gifenc';
import { strobeConfig } from '../../strobe.config';

const WIDTH = 32;
const HEIGHT = 18;

type Rgb = readonly [number, number, number];

/** Calm_Sample: two near-identical dark frames, far below any flash threshold. */
const CALM_PALETTE: readonly Rgb[] = [
  [0x05, 0x07, 0x0f],
  [0x07, 0x0a, 0x14],
];
const CALM_DELAY_MS = 600;
const CALM_FRAMES = 2;

/**
 * Over_Limit_Sample: twelve frames at 100 ms alternate dark and bright, which
 * gives five general flashes in the worst rolling one-second window. Eight
 * frames would reach only three, so the count must stay at twelve.
 */
const OVER_LIMIT_PALETTE: readonly Rgb[] = [
  [0x05, 0x07, 0x0f],
  [0xf5, 0xea, 0xd6],
];
const OVER_LIMIT_DELAY_MS = 100;
const OVER_LIMIT_FRAMES = 12;

function encode(
  palette: readonly Rgb[],
  frameCount: number,
  delay: number,
): Blob {
  const encoder = GIFEncoder();
  for (let i = 0; i < frameCount; i += 1) {
    const indices = new Uint8Array(WIDTH * HEIGHT);
    indices.fill(i % 2);
    encoder.writeFrame(indices, WIDTH, HEIGHT, {
      palette,
      delay,
      repeat: 0,
    });
  }
  encoder.finish();
  const bytes = encoder.bytes();
  // Copy into a plain ArrayBuffer so the Blob never views a shared buffer.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: strobeConfig.media.mimeByKind.gif });
}

/** Generates the calm sample GIF locally; deterministic, no canvas. */
export function generateCalmSample(): Blob {
  return encode(CALM_PALETTE, CALM_FRAMES, CALM_DELAY_MS);
}

/** Generates the over-limit sample GIF locally; deterministic, no canvas. */
export function generateOverLimitSample(): Blob {
  return encode(OVER_LIMIT_PALETTE, OVER_LIMIT_FRAMES, OVER_LIMIT_DELAY_MS);
}
