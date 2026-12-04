import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type ReferenceFrame,
  type ReferenceRollingMax,
  type ReferenceSample,
  cumulativeSamples,
  referenceReport,
  rollingMaxFlashes,
} from './referenceMeter';

const WINDOW_MS = 1000;

interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

interface TestFrame extends ReferenceFrame {
  readonly data: Uint8ClampedArray;
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const BLACK: Rgb = { r: 0, g: 0, b: 0 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };

function solidFrame(width: number, height: number, color: Rgb): TestFrame {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const offset = pixel * 4;
    data[offset] = color.r;
    data[offset + 1] = color.g;
    data[offset + 2] = color.b;
    data[offset + 3] = 255;
  }

  return { width, height, data };
}

/**
 * On a 10 x 10 frame, `whitePixels` white pixels on black make the mean
 * relative luminance exactly whitePixels / 100.
 */
function fractionFrame(
  width: number,
  height: number,
  whitePixels: number,
): TestFrame {
  const frame = solidFrame(width, height, BLACK);
  const count = Math.min(width * height, Math.max(0, whitePixels));

  for (let pixel = 0; pixel < count; pixel += 1) {
    const offset = pixel * 4;
    frame.data[offset] = 255;
    frame.data[offset + 1] = 255;
    frame.data[offset + 2] = 255;
    frame.data[offset + 3] = 255;
  }

  return frame;
}

function regionFrame(
  width: number,
  height: number,
  background: Rgb,
  color: Rgb,
  rect: Rect,
): TestFrame {
  const frame = solidFrame(width, height, background);

  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      const offset = (y * width + x) * 4;
      frame.data[offset] = color.r;
      frame.data[offset + 1] = color.g;
      frame.data[offset + 2] = color.b;
      frame.data[offset + 3] = 255;
    }
  }

  return frame;
}

function samplesAt(
  frames: readonly TestFrame[],
  timestampsMs: readonly number[],
): ReferenceSample[] {
  return frames.map((frame, index) => ({
    frame,
    timestampMs: timestampsMs[index]!,
  }));
}

function reportAt(
  frames: readonly TestFrame[],
  timestampsMs: readonly number[],
) {
  return referenceReport(samplesAt(frames, timestampsMs));
}

/**
 * Independent brute-force rolling maximum.
 *
 * This deliberately does not use the oracle's "right endpoint at a flash
 * time" candidate argument. For integer timestamps it scans every integer
 * window start that can contain a flash and counts the contents with a fresh
 * nested scan. With integer timestamps an earliest worst window can always
 * be shifted to start at `flash - 1000`, which is an integer, so the scan is
 * exhaustive. Starts are visited left to right and only a strict improvement
 * replaces the best window, which keeps the earliest-occurring maximum.
 */
function bruteForceRollingMax(
  flashTimestamps: readonly number[],
): ReferenceRollingMax {
  if (flashTimestamps.length === 0) {
    return { count: 0, window: { startMs: 0, endMs: 0 } };
  }

  const times = [...flashTimestamps];
  const firstStartMs = Math.min(...times) - WINDOW_MS;
  const lastStartMs = Math.max(...times);
  let bestCount = 0;
  let bestStartMs = firstStartMs;

  for (let startMs = firstStartMs; startMs <= lastStartMs; startMs += 1) {
    const endMs = startMs + WINDOW_MS;
    let count = 0;

    for (const timestampMs of times) {
      if (timestampMs >= startMs && timestampMs <= endMs) {
        count += 1;
      }
    }

    if (count > bestCount) {
      bestCount = count;
      bestStartMs = startMs;
    }
  }

  return {
    count: bestCount,
    window: { startMs: bestStartMs, endMs: bestStartMs + WINDOW_MS },
  };
}

const flashTimestamps = fc.array(
  fc.integer({ min: -2_000, max: 6_000 }),
  { maxLength: 40 },
);

describe('reference rolling maximum', () => {
  // Feature: strobe-guard-core, Property 19: The reference model's rolling
  // maximum is correct.
  it('R10.2: rolling maximum matches a brute-force scan of every closed 1000 ms window', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(flashTimestamps, (timestamps) => {
        expect(rollingMaxFlashes(timestamps)).toEqual(
          bruteForceRollingMax(timestamps),
        );
      }),
      { numRuns: 100 },
    );
  });

  it('R10.2: tied maxima resolve to the earliest-occurring window', () => {
    // Both flashes are alone in their own one-second window, so the first
    // window [-800, 200] wins the tie against [400, 1400].
    expect(rollingMaxFlashes([1400, 200])).toEqual({
      count: 1,
      window: { startMs: -800, endMs: 200 },
    });
  });
});

describe('reference oracle hand-computed examples', () => {
  it('R10.4: 0.09/0.10/0.11 luminance-change edges', () => {
    const cases = [
      { whitePixels: 9, expected: 0, label: '0.09' },
      { whitePixels: 10, expected: 1, label: '0.10' },
      { whitePixels: 11, expected: 1, label: '0.11' },
    ];

    for (const { whitePixels, expected, label } of cases) {
      const report = reportAt(
        [
          fractionFrame(10, 10, 0),
          fractionFrame(10, 10, whitePixels),
          fractionFrame(10, 10, 0),
        ],
        [0, 100, 200],
      );

      expect(report.maxGeneralPerSecond, label).toBe(expected);
    }
  });

  it('R10.4: 0.79/0.80/0.81 darker-image edges', () => {
    const cases = [
      { darkWhite: 79, expected: 1, label: '0.79' },
      { darkWhite: 80, expected: 0, label: '0.80' },
      { darkWhite: 81, expected: 0, label: '0.81' },
    ];

    for (const { darkWhite, expected, label } of cases) {
      const report = reportAt(
        [
          fractionFrame(10, 10, darkWhite),
          fractionFrame(10, 10, 100),
          fractionFrame(10, 10, darkWhite),
        ],
        [0, 100, 200],
      );

      expect(report.maxGeneralPerSecond, label).toBe(expected);
    }
  });

  it('R10.4: 0.79/0.80/0.81 saturated-red ratio edges', () => {
    const cases = [
      { color: { r: 79, g: 21, b: 0 }, expected: 0, label: '0.79' },
      { color: { r: 80, g: 20, b: 0 }, expected: 1, label: '0.80' },
      { color: { r: 81, g: 19, b: 0 }, expected: 1, label: '0.81' },
    ];

    for (const { color, expected, label } of cases) {
      const report = reportAt(
        [
          solidFrame(8, 8, color),
          solidFrame(8, 8, BLACK),
          solidFrame(8, 8, color),
        ],
        [0, 100, 200],
      );

      expect(report.maxRedPerSecond, label).toBe(expected);
    }
  });

  it('R10.4: 0.19/0.20/0.21 CIE 1976 UCS distance edges', () => {
    const red = { r: 255, g: 0, b: 0 };
    const cases = [
      { color: { r: 250, g: 173, b: 40 }, expected: 0, label: '0.19' },
      { color: { r: 255, g: 187, b: 40 }, expected: 0, label: '0.20' },
      { color: { r: 250, g: 194, b: 60 }, expected: 1, label: '0.21' },
    ];

    for (const { color, expected, label } of cases) {
      const report = reportAt(
        [
          solidFrame(8, 8, red),
          solidFrame(8, 8, color),
          solidFrame(8, 8, red),
        ],
        [0, 100, 200],
      );

      expect(report.maxRedPerSecond, label).toBe(expected);
    }
  });

  it('R10.4: flashing area inside versus outside the scaled rectangle', () => {
    // 24 x 24 scales the 341 x 256 reference rectangle to 63.9375 pixels.
    const inside = reportAt(
      [
        solidFrame(24, 24, BLACK),
        regionFrame(24, 24, BLACK, WHITE, { x: 0, y: 0, w: 7, h: 9 }),
        solidFrame(24, 24, BLACK),
      ],
      [0, 100, 200],
    );
    const outside = reportAt(
      [
        solidFrame(24, 24, BLACK),
        regionFrame(24, 24, BLACK, WHITE, { x: 0, y: 0, w: 8, h: 8 }),
        solidFrame(24, 24, BLACK),
      ],
      [0, 100, 200],
    );

    expect(inside.areaExceeded).toBe(false);
    expect(outside.areaExceeded).toBe(true);
  });

  it('R10.4: 30/60/120 fps cumulative timestamps', () => {
    for (const fps of [30, 60, 120]) {
      const frameDurationMs = 1000 / fps;
      const frames = [
        solidFrame(10, 10, BLACK),
        solidFrame(10, 10, WHITE),
        solidFrame(10, 10, BLACK),
        solidFrame(10, 10, WHITE),
        solidFrame(10, 10, BLACK),
      ];
      const samples = cumulativeSamples(
        frames,
        frames.map(() => frameDurationMs),
      );

      samples.forEach((sample, index) => {
        expect(sample.timestampMs).toBeCloseTo(index * frameDurationMs, 10);
      });

      // Two dark-light-dark pulses complete at frames 2 and 4.
      const report = referenceReport(samples);
      expect(report.maxGeneralPerSecond).toBe(2);
      expect(report.window.startMs).toBeCloseTo(4 * frameDurationMs - 1000, 10);
      expect(report.window.endMs).toBeCloseTo(4 * frameDurationMs, 10);
    }
  });

  it('R10.4: flash pairs straddling a one-second boundary use rolling windows', () => {
    // Fixed wall-clock buckets would put the 900 ms rise and the 1100 ms
    // fall in different seconds and count no flash. The rolling window
    // [100, 1100] contains the completed pair.
    const singlePair = reportAt(
      [
        solidFrame(10, 10, BLACK),
        solidFrame(10, 10, WHITE),
        solidFrame(10, 10, BLACK),
      ],
      [0, 900, 1100],
    );

    expect(singlePair.maxGeneralPerSecond).toBe(1);
    expect(singlePair.window).toEqual({ startMs: 100, endMs: 1100 });

    // The second pair completes at 1250 ms. Both flash timestamps fall in
    // [250, 1250], so the rolling maximum is two, not one per fixed bucket.
    const twoPairs = reportAt(
      [
        solidFrame(10, 10, BLACK),
        solidFrame(10, 10, WHITE),
        solidFrame(10, 10, BLACK),
        solidFrame(10, 10, WHITE),
        solidFrame(10, 10, BLACK),
      ],
      [0, 900, 1100, 1150, 1250],
    );

    expect(twoPairs.maxGeneralPerSecond).toBe(2);
    expect(twoPairs.window).toEqual({ startMs: 250, endMs: 1250 });
  });
});