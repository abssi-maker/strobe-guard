/**
 * Independent WCAG 2.3.1 reference meter used as a test oracle.
 *
 * This module is deliberately self-contained: it imports nothing from `src/`
 * (not even types or constants), restates the WCAG thresholds and the
 * 341 x 256 / 1024 x 768 area geometry, and computes luminance, saturated-red
 * state, CIE 1976 UCS distance, non-overlapping flash pairs, and flashing area
 * directly from the definitions. Rolling maxima are a naive scan of every
 * closed 1000 ms interval, and equal maxima resolve to the earliest-occurring
 * window, matching clarified Requirement 3.5.
 *
 * The oracle is intentionally simple rather than fast: test inputs are small,
 * so clarity and independence matter more than the incremental queues used by
 * the production meter.
 */

/** Structural frame: row-major RGBA, 4 bytes per pixel. Alpha is ignored. */
export interface ReferenceFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/** A frame plus the cumulative time at which it is sampled. */
export interface ReferenceSample {
  readonly frame: ReferenceFrame;
  readonly timestampMs: number;
}

/** Inclusive rolling one-second window bounds in milliseconds. */
export interface ReferenceFlashWindow {
  readonly startMs: number;
  readonly endMs: number;
}

/** Stable oracle report shape, mirroring the public meter report field names. */
export interface ReferenceReport {
  readonly maxGeneralPerSecond: number;
  readonly maxRedPerSecond: number;
  readonly areaExceeded: boolean;
  readonly window: ReferenceFlashWindow;
}

/** Result of a naive rolling-window maximum scan. */
export interface ReferenceRollingMax {
  readonly count: number;
  readonly window: ReferenceFlashWindow;
}

// WCAG 2.3.1 constants, restated here rather than imported.
const WINDOW_MS = 1000;
const GENERAL_MIN_CHANGE = 0.1;
const GENERAL_DARKER_THRESHOLD = 0.8;
const RED_RATIO_THRESHOLD = 0.8;
const RED_UCS_MIN_DISTANCE = 0.2;

// WCAG 2.3.1 area-exception reference rectangle at 1024 x 768.
const AREA_RECTANGLE_WIDTH = 341;
const AREA_RECTANGLE_HEIGHT = 256;
const AREA_REFERENCE_WIDTH = 1024;
const AREA_REFERENCE_HEIGHT = 768;

/**
 * Builds cumulative frame-start samples: the first frame is sampled at 0 and
 * each later frame at the sum of the preceding frame durations.
 */
export function cumulativeSamples(
  frames: readonly ReferenceFrame[],
  frameDurationsMs: readonly number[],
): ReferenceSample[] {
  if (frames.length !== frameDurationsMs.length) {
    throw new RangeError(
      `Expected one duration per frame, got ${frameDurationsMs.length} durations for ${frames.length} frames`,
    );
  }

  const samples: ReferenceSample[] = [];
  let timestampMs = 0;
  for (let index = 0; index < frames.length; index += 1) {
    samples.push({ frame: frames[index]!, timestampMs });
    timestampMs += frameDurationsMs[index]!;
  }
  return samples;
}

/**
 * Measures a frame sequence against the WCAG 2.3.1 flash limits.
 *
 * General and red flashes are timestamped at the sample that completes their
 * second transition. The rolling maximum scans every closed 1000 ms interval
 * whose right endpoint is a flash timestamp; the earliest such window wins a
 * tie. `window` is the general-flash worst window, or the first sample's
 * one-second window when no general flash occurred.
 */
export function referenceReport(samples: readonly ReferenceSample[]): ReferenceReport {
  if (samples.length === 0) {
    return {
      maxGeneralPerSecond: 0,
      maxRedPerSecond: 0,
      areaExceeded: false,
      window: { startMs: 0, endMs: 0 },
    };
  }

  const generalFlashTimes = collectGeneralFlashTimes(samples);
  const redFlashTimes = collectRedFlashTimes(samples);
  const general = rollingMaxFlashes(generalFlashTimes);
  const red = rollingMaxFlashes(redFlashTimes);

  const firstTimestampMs = samples[0]!.timestampMs;
  const window =
    generalFlashTimes.length === 0
      ? { startMs: firstTimestampMs, endMs: firstTimestampMs + WINDOW_MS }
      : general.window;

  return {
    maxGeneralPerSecond: general.count,
    maxRedPerSecond: red.count,
    areaExceeded: hasExceededArea(samples),
    window,
  };
}

/**
 * Naive rolling maximum over closed 1000 ms intervals.
 *
 * Candidate windows are exactly `[t - 1000, t]` for each flash timestamp `t`,
 * scanned left to right. A strict improvement keeps the earliest-occurring
 * window when several intervals tie for the greatest count. Restricting right
 * endpoints to flash times loses nothing: any window ending between flashes
 * contains the same flashes as the window ending at its last contained flash,
 * which occurs no later.
 */
export function rollingMaxFlashes(
  flashTimestamps: readonly number[],
): ReferenceRollingMax {
  if (flashTimestamps.length === 0) {
    return { count: 0, window: { startMs: 0, endMs: 0 } };
  }

  const times = [...flashTimestamps].sort((a, b) => a - b);
  let bestCount = 0;
  let bestWindow: ReferenceFlashWindow = { startMs: 0, endMs: 0 };

  for (const endMs of times) {
    const startMs = endMs - WINDOW_MS;
    let count = 0;
    for (const candidate of times) {
      if (candidate >= startMs && candidate <= endMs) {
        count += 1;
      }
    }

    if (count > bestCount) {
      bestCount = count;
      bestWindow = { startMs, endMs };
    }
  }

  return { count: bestCount, window: bestWindow };
}

interface UcsChromaticity {
  readonly u: number;
  readonly v: number;
}

const UCS_ORIGIN: UcsChromaticity = { u: 0, v: 0 };

interface PendingTransition {
  direction: 1 | -1;
  fromLuminance: number;
  toLuminance: number;
}

interface PendingRedTransition {
  direction: 1 | -1;
  fromUcs: UcsChromaticity;
  toUcs: UcsChromaticity;
}

/**
 * General flashes: a pair of opposing relative-luminance transitions of at
 * least 0.10 whose darker image is below 0.80. Transitions are maximal
 * same-direction runs measured from the last extremum, so slow drift still
 * accumulates. Pairs are non-overlapping; the sample completing the second
 * transition timestamps the flash.
 */
function collectGeneralFlashTimes(samples: readonly ReferenceSample[]): number[] {
  const flashTimes: number[] = [];
  let lastExtremum: number | null = null;
  let lastDirection: 1 | -1 | 0 = 0;
  let pending: PendingTransition | null = null;

  for (const sample of samples) {
    const luminance = meanRelativeLuminance(sample.frame);

    if (lastExtremum === null) {
      lastExtremum = luminance;
      continue;
    }

    const delta = luminance - lastExtremum;
    if (Math.abs(delta) < GENERAL_MIN_CHANGE) {
      continue;
    }

    const direction: 1 | -1 = delta > 0 ? 1 : -1;
    if (direction === lastDirection) {
      lastExtremum = luminance;
      if (pending !== null) {
        pending.toLuminance = luminance;
      }
      continue;
    }

    const fromLuminance = lastExtremum;
    lastExtremum = luminance;
    lastDirection = direction;

    if (pending === null) {
      pending = { direction, fromLuminance, toLuminance: luminance };
      continue;
    }

    const darker = Math.min(pending.fromLuminance, pending.toLuminance, luminance);
    if (darker < GENERAL_DARKER_THRESHOLD) {
      flashTimes.push(sample.timestampMs);
    }
    pending = null;
  }

  return flashTimes;
}

/**
 * Red flashes: a saturated-red state is R / (R + G + B) >= 0.8 (zero sum gives
 * ratio 0). Consecutive opposite state changes form one non-overlapping
 * candidate pair, counted when at least one transition moves more than 0.2 in
 * CIE 1976 UCS. The sample completing the pair timestamps the flash.
 */
function collectRedFlashTimes(samples: readonly ReferenceSample[]): number[] {
  const flashTimes: number[] = [];
  let previousSaturated: boolean | null = null;
  let previousUcs: UcsChromaticity = UCS_ORIGIN;
  let pending: PendingRedTransition | null = null;

  for (const sample of samples) {
    const { redRatio, ucs } = redState(sample.frame);
    const saturated = redRatio >= RED_RATIO_THRESHOLD;

    if (previousSaturated !== null && saturated !== previousSaturated) {
      const direction: 1 | -1 = saturated ? 1 : -1;
      const fromUcs = previousUcs;

      if (pending === null) {
        pending = { direction, fromUcs, toUcs: ucs };
      } else if (direction === pending.direction) {
        pending = {
          direction: pending.direction,
          fromUcs: pending.fromUcs,
          toUcs: ucs,
        };
      } else {
        const firstDistance = ucsDistance(pending.fromUcs, pending.toUcs);
        const secondDistance = ucsDistance(fromUcs, ucs);
        if (firstDistance > RED_UCS_MIN_DISTANCE || secondDistance > RED_UCS_MIN_DISTANCE) {
          flashTimes.push(sample.timestampMs);
        }
        pending = null;
      }
    }

    previousSaturated = saturated;
    previousUcs = ucs;
  }

  return flashTimes;
}

/**
 * Area exception: a pixel flashes when the darker of its previous/current
 * relative luminances is below 0.80 and the change is at least 0.10. The
 * exception fails as soon as one sample has more flashing pixels than the
 * 341 x 256 rectangle scaled to the frame size. The first sample has no
 * previous frame and therefore no flashing pixels.
 */
function hasExceededArea(samples: readonly ReferenceSample[]): boolean {
  // Area geometry is fixed per measurement session, like the production
  // meter engine constructed with the canvas/frame dimensions.
  const sessionWidth = samples[0]?.frame.width ?? 0;
  const sessionHeight = samples[0]?.frame.height ?? 0;
  const scaledReferenceArea =
    ((AREA_RECTANGLE_WIDTH * sessionWidth) / AREA_REFERENCE_WIDTH) *
    ((AREA_RECTANGLE_HEIGHT * sessionHeight) / AREA_REFERENCE_HEIGHT);

  let previousLuminance: Float64Array | null = null;

  for (const sample of samples) {
    const luminance = pixelLuminances(sample.frame);

    if (previousLuminance !== null && previousLuminance.length === luminance.length) {
      let flashingPixels = 0;
      for (let pixel = 0; pixel < luminance.length; pixel += 1) {
        const before = previousLuminance[pixel]!;
        const after = luminance[pixel]!;
        if (
          Math.min(before, after) < GENERAL_DARKER_THRESHOLD &&
          Math.abs(after - before) >= GENERAL_MIN_CHANGE
        ) {
          flashingPixels += 1;
        }
      }

      if (flashingPixels > scaledReferenceArea) {
        return true;
      }
    }

    previousLuminance = luminance;
  }

  return false;
}

/** WCAG relative luminance: linearise sRGB, then weight the channels. */
function meanRelativeLuminance(frame: ReferenceFrame): number {
  const pixelCount = frame.width * frame.height;
  if (pixelCount === 0) {
    return 0;
  }

  let total = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4;
    total +=
      0.2126 * linearise(frame.data[offset]!) +
      0.7152 * linearise(frame.data[offset + 1]!) +
      0.0722 * linearise(frame.data[offset + 2]!);
  }

  return total / pixelCount;
}

/** Per-pixel relative luminance, used by the area check. */
function pixelLuminances(frame: ReferenceFrame): Float64Array {
  const pixelCount = frame.width * frame.height;
  const luminance = new Float64Array(pixelCount);

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4;
    luminance[pixel] =
      0.2126 * linearise(frame.data[offset]!) +
      0.7152 * linearise(frame.data[offset + 1]!) +
      0.0722 * linearise(frame.data[offset + 2]!);
  }

  return luminance;
}

/** sRGB channel (0-255) to linear light, per WCAG. */
function linearise(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Mean 8-bit colour gives the red ratio; mean linear colour gives UCS. */
function redState(frame: ReferenceFrame): {
  readonly redRatio: number;
  readonly ucs: UcsChromaticity;
} {
  const pixelCount = frame.width * frame.height;
  if (pixelCount === 0) {
    return { redRatio: 0, ucs: UCS_ORIGIN };
  }

  let redTotal = 0;
  let greenTotal = 0;
  let blueTotal = 0;
  let linearRedTotal = 0;
  let linearGreenTotal = 0;
  let linearBlueTotal = 0;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4;
    const red = frame.data[offset]!;
    const green = frame.data[offset + 1]!;
    const blue = frame.data[offset + 2]!;
    redTotal += red;
    greenTotal += green;
    blueTotal += blue;
    linearRedTotal += linearise(red);
    linearGreenTotal += linearise(green);
    linearBlueTotal += linearise(blue);
  }

  const channelSum = redTotal + greenTotal + blueTotal;
  const redRatio = channelSum === 0 ? 0 : redTotal / channelSum;
  const ucs = toUcs(
    linearRedTotal / pixelCount,
    linearGreenTotal / pixelCount,
    linearBlueTotal / pixelCount,
  );

  return { redRatio, ucs };
}

/** Mean linear-light RGB to CIE 1976 UCS chromaticity (u', v'). */
function toUcs(red: number, green: number, blue: number): UcsChromaticity {
  const x = 0.4124 * red + 0.3576 * green + 0.1805 * blue;
  const y = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const z = 0.0193 * red + 0.1192 * green + 0.9505 * blue;
  const denominator = x + 15 * y + 3 * z;

  if (denominator === 0) {
    return UCS_ORIGIN;
  }

  return { u: (4 * x) / denominator, v: (9 * y) / denominator };
}

function ucsDistance(a: UcsChromaticity, b: UcsChromaticity): number {
  return Math.hypot(a.u - b.u, a.v - b.v);
}