/** WCAG 2.3.1 general-flash thresholds. */
export const GENERAL_FLASH_MIN_CHANGE = 0.1;
export const GENERAL_FLASH_DARKER_THRESHOLD = 0.8;

/** Converts one 8-bit sRGB channel to linear light. */
function linearise(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * Exact 8-bit lookup. Metering touches millions of channels per second, and
 * the exponentiation dominates; caching the 256 possible inputs keeps the
 * same values while making combined-output measurement practical.
 */
const LINEARISED_8BIT = Array.from({ length: 256 }, (_, channel) => linearise(channel));

/** Converts one 8-bit sRGB channel to linear light. */
export function lineariseChannel(channel: number): number {
  if (Number.isInteger(channel) && channel >= 0 && channel <= 255) {
    return LINEARISED_8BIT[channel]!;
  }
  return linearise(channel);
}

/** Converts one linear-light channel to an 8-bit sRGB channel. */
export function delineariseChannel(linear: number): number {
  const clamped = Math.min(1, Math.max(0, linear));
  const srgb = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(srgb * 255);
}

/** Relative luminance from linear-light sRGB, per WCAG 2.3.1. */
export function relativeLuminanceFromLinear(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Relative luminance from 8-bit sRGB channels, per WCAG 2.3.1. */
export function relativeLuminance(r: number, g: number, b: number): number {
  return relativeLuminanceFromLinear(lineariseChannel(r), lineariseChannel(g), lineariseChannel(b));
}

/** Mean relative luminance over an RGBA frame. Alpha is ignored. */
export function meanRelativeLuminance(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  const pixelCount = width * height;
  if (pixelCount === 0) {
    return 0;
  }

  let total = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4;
    total += relativeLuminance(data[offset]!, data[offset + 1]!, data[offset + 2]!);
  }

  return total / pixelCount;
}
