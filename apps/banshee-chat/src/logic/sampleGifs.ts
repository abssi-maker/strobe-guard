import { GIFEncoder } from 'gifenc';
import { strobeConfig } from '../../strobe.config';

/** Both samples are 320x240 so the slowed version is easy to see in the chat. */
const WIDTH = 320;
const HEIGHT = 240;
type Rgb = readonly [number, number, number];
/**
 * Pixel roles in the drawing. Each frame supplies its own four-colour palette,
 * so one drawing can be a pale ghost on a dark night or the reverse.
 */
const BACKGROUND = 0;
const GHOST = 1;
const FACE = 2;
const MOON = 3;
/** Draws a ghost, its face, a moon and a few stars; deterministic, no canvas. */
function drawGhost(): Uint8Array {
  const indices = new Uint8Array(WIDTH * HEIGHT);
  const set = (x: number, y: number, role: number): void => {
    if (x >= 0 && x < WIDTH && y >= 0 && y < HEIGHT) {
      indices[y * WIDTH + x] = role;
    }
  };
  const disc = (cx: number, cy: number, rx: number, ry: number, role: number): void => {
    for (let y = cy - ry; y <= cy + ry; y += 1) {
      for (let x = cx - rx; x <= cx + rx; x += 1) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) {
          set(x, y, role);
        }
      }
    }
  };
  // Moon and stars first, so the ghost can sit in front of them.
  disc(268, 46, 22, 22, MOON);
  for (const [x, y] of [
    [30, 30], [70, 62], [112, 24], [214, 20], [40, 150], [290, 120],
    [24, 210], [296, 205], [236, 92], [88, 108],
  ] as const) {
    disc(x, y, 2, 2, MOON);
  }
  // Head and body, with a scalloped hem.
  const left = 102;
  const right = 218;
  disc(160, 100, 58, 58, GHOST);
  for (let x = left; x <= right; x += 1) {
    const hem = 188 + Math.round(12 * Math.abs(Math.sin(((x - left) / (right - left)) * Math.PI * 3)));
    for (let y = 100; y <= hem; y += 1) {
      set(x, y, GHOST);
    }
  }
  // Eyes and mouth.
  disc(139, 98, 9, 12, FACE);
  disc(181, 98, 9, 12, FACE);
  disc(160, 132, 9, 13, FACE);
  return indices;
}
const GHOST_DRAWING = drawGhost();
/** Calm_Sample: a ghost whose glow rises and falls over a still night. */
const NIGHT: Rgb = [0x05, 0x07, 0x0f];
const CALM_DELAY_MS = 300;
const CALM_LEVELS = [0, 1, 2, 3, 4, 3, 2, 1];
function calmPalette(level: number): readonly Rgb[] {
  // Ghost colour climbs from a dim blue-grey to a soft ghost tone in small
  // steps, far below the 10% relative-luminance flash threshold.
  const t = level / 4;
  const ghost: Rgb = [
    Math.round(0x1c + (0x70 - 0x1c) * t),
    Math.round(0x22 + (0x78 - 0x22) * t),
    Math.round(0x38 + (0x90 - 0x38) * t),
  ];
  return [NIGHT, ghost, NIGHT, [0x3a, 0x34, 0x28]];
}
const CALM_PALETTES: readonly (readonly Rgb[])[] = CALM_LEVELS.map(calmPalette);
/**
 * Over_Limit_Sample: twelve frames at 100 ms swap between a pale ghost on a
 * dark night and a dark ghost on a pale night. That gives five general flashes
 * in the worst rolling one-second window. Eight frames would reach only
 * three, so the count must stay at twelve.
 */
const DARK_NIGHT_PALETTE: readonly Rgb[] = [
  NIGHT,
  [0xf5, 0xea, 0xd6],
  NIGHT,
  [0xf0, 0xa8, 0x32],
];
const PALE_NIGHT_PALETTE: readonly Rgb[] = [
  [0xf5, 0xea, 0xd6],
  NIGHT,
  [0xf0, 0xa8, 0x32],
  NIGHT,
];
const OVER_LIMIT_PALETTES: readonly (readonly Rgb[])[] = Array.from(
  { length: 12 },
  (_, i) => (i % 2 === 0 ? DARK_NIGHT_PALETTE : PALE_NIGHT_PALETTE),
);
const OVER_LIMIT_DELAY_MS = 100;
function encode(
  palettes: readonly (readonly Rgb[])[],
  delay: number,
): Blob {
  const encoder = GIFEncoder();
  for (const palette of palettes) {
    encoder.writeFrame(GHOST_DRAWING, WIDTH, HEIGHT, {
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
  return encode(CALM_PALETTES, CALM_DELAY_MS);
}

/** Generates the over-limit sample GIF locally; deterministic, no canvas. */
export function generateOverLimitSample(): Blob {
  return encode(OVER_LIMIT_PALETTES, OVER_LIMIT_DELAY_MS);
}
