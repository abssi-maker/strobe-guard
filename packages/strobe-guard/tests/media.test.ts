import fc from 'fast-check';
import { decompressFrames, parseGIF } from 'gifuct-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MediaDecodeError,
  type MediaCheckResult,
  UnsupportedMediaTypeError,
  checkMedia,
} from '../src/media';
import { type MeterReport } from '../src/meter';
import {
  FIXTURE_PALETTE,
  FakeVideoFrame,
  type GifFrameSpec,
  type KnownGif,
  type RgbColor,
  createKnownGif,
  installFakeOffscreenCanvas,
  installFakeWebCodecs,
  knownGifSamples,
  solidIndices,
} from './gifFixtures';
import {
  type ReferenceReport,
  type ReferenceSample,
  referenceReport,
} from './referenceMeter';

const MAX_DIMENSION = 16;
const MAX_FRAMES = 8;

/** GIF delays are 10 ms units; zero is normalised to 100 ms by decoders. */
const DURATIONS_MS = [
  0, 10, 20, 30, 40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 1000,
] as const;

/** Power-of-two palettes, including saturated-red and mixed-colour states. */
const PALETTES: readonly (readonly RgbColor[])[] = [
  [
    [0, 0, 0],
    [255, 255, 255],
  ],
  FIXTURE_PALETTE,
  [
    [0, 0, 0],
    [255, 255, 255],
    [255, 0, 0],
    [128, 0, 0],
  ],
  [
    [0, 0, 0],
    [255, 255, 255],
    [255, 0, 0],
    [0, 0, 255],
    [0, 255, 0],
    [255, 255, 0],
    [255, 0, 255],
    [0, 255, 255],
  ],
];

/** Full-frame black/white palette used by the slowdown generators. */
const OVER_LIMIT_PALETTE: readonly RgbColor[] = [
  [0, 0, 0],
  [255, 255, 255],
];

/**
 * At 32 x 32 the scaled WCAG reference rectangle is about 113.78 px. A
 * 10 x 11 region is 110 px: large enough to move mean relative luminance by
 * at least 0.10, yet small enough to stay inside the area exception.
 */
const AREA_EXCEPTION_CANVAS_WIDTH = 32;
const AREA_EXCEPTION_CANVAS_HEIGHT = 32;
const AREA_EXCEPTION_REGION_WIDTH = 10;
const AREA_EXCEPTION_REGION_HEIGHT = 11;

/** Minimal GIF89a logical screen with no image frames. */
const EMPTY_GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // "GIF89a"
  0x01, 0x00, 0x01, 0x00, // 1 x 1 logical screen
  0x00, 0x00, 0x00, // no global colour table, background, aspect
  0x3b, // trailer
]);

interface CapturedSample {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly timestampMs: number;
}

/*
 * `checkMedia` intentionally exposes only the report. To compare the two
 * decode paths frame-by-frame, the meter engine is wrapped at the module
 * boundary: the decode stage's exact output (full-frame RGBA and cumulative
 * sample timestamps) is captured while every sample still flows through the
 * real engine. The wrapper is transparent to report assertions.
 */
const engineCapture = vi.hoisted(() => ({
  active: false,
  samples: [] as CapturedSample[],
  engineCount: 0,
}));

vi.mock('../src/meter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/meter')>();

  return {
    ...actual,
    createMeterEngine(width: number, height: number) {
      engineCapture.engineCount += 1;
      const engine = actual.createMeterEngine(width, height);

      return {
        sample(
          rgba: Uint8ClampedArray,
          sampleWidth: number,
          sampleHeight: number,
          timestampMs: number,
        ) {
          if (engineCapture.active) {
            engineCapture.samples.push({
              rgba: new Uint8ClampedArray(rgba),
              width: sampleWidth,
              height: sampleHeight,
              timestampMs,
            });
          }
          return engine.sample(rgba, sampleWidth, sampleHeight, timestampMs);
        },
        report: () => engine.report(),
        reset: () => engine.reset(),
      };
    },
  };
});

const networkFetch = vi.fn(() => {
  throw new Error('Network access is not allowed while checking media');
});
const networkXhr = vi.fn(() => {
  throw new Error('Network access is not allowed while checking media');
});

const globalScope = globalThis as {
  ImageDecoder?: unknown;
  OffscreenCanvas?: unknown;
};
const originalImageDecoder = globalScope.ImageDecoder;
const originalOffscreenCanvas = globalScope.OffscreenCanvas;

beforeEach(() => {
  networkFetch.mockClear();
  networkXhr.mockClear();
  vi.stubGlobal('fetch', networkFetch);
  vi.stubGlobal('XMLHttpRequest', networkXhr);
});

afterEach(() => {
  vi.unstubAllGlobals();

  if (originalImageDecoder === undefined) {
    delete globalScope.ImageDecoder;
  } else {
    globalScope.ImageDecoder = originalImageDecoder;
  }
  if (originalOffscreenCanvas === undefined) {
    delete globalScope.OffscreenCanvas;
  } else {
    globalScope.OffscreenCanvas = originalOffscreenCanvas;
  }
});

type ContentSpec =
  | { readonly kind: 'solid'; readonly index: number }
  | { readonly kind: 'pixels'; readonly indices: readonly number[] }
  | {
      readonly kind: 'region';
      readonly background: number;
      readonly color: number;
      readonly x: number;
      readonly y: number;
      readonly width: number;
      readonly height: number;
    };

interface FrameRecipe {
  readonly indices: Uint8Array;
  readonly durationMs: number;
}

interface GifRecipe {
  readonly width: number;
  readonly height: number;
  readonly palette: readonly RgbColor[];
  readonly frames: readonly FrameRecipe[];
}

function contentSpec(
  width: number,
  height: number,
  paletteSize: number,
): fc.Arbitrary<ContentSpec> {
  const color = fc.integer({ min: 0, max: paletteSize - 1 });

  return fc.oneof(
    color.map((index) => ({ kind: 'solid' as const, index })),
    fc
      .array(color, {
        minLength: width * height,
        maxLength: width * height,
      })
      .map((indices) => ({ kind: 'pixels' as const, indices })),
    fc
      .record({
        background: color,
        color,
        x: fc.integer({ min: 0, max: width - 1 }),
        y: fc.integer({ min: 0, max: height - 1 }),
        width: fc.integer({ min: 1, max: width }),
        height: fc.integer({ min: 1, max: height }),
      })
      .map((rect) => ({ kind: 'region' as const, ...rect })),
  );
}

/**
 * Generates palette-safe GIFs with known full-frame pixels and explicit
 * durations. Solid, random-pixel, and region frames exercise general, red,
 * and area accounting while every expected byte remains known by construction.
 */
function gifRecipe(): fc.Arbitrary<GifRecipe> {
  return fc
    .record({
      width: fc.integer({ min: 1, max: MAX_DIMENSION }),
      height: fc.integer({ min: 1, max: MAX_DIMENSION }),
      palette: fc.constantFrom(...PALETTES),
      frameCount: fc.integer({ min: 1, max: MAX_FRAMES }),
    })
    .chain(({ width, height, palette, frameCount }) => {
      const frame = fc
        .record({
          content: contentSpec(width, height, palette.length),
          durationMs: fc.constantFrom(...DURATIONS_MS),
        })
        .map(({ content, durationMs }) => ({
          indices: renderContent(content, width, height),
          durationMs,
        }));

      return fc
        .array(frame, { minLength: frameCount, maxLength: frameCount })
        .map((frames) => ({ width, height, palette, frames }));
    });
}

function renderContent(
  spec: ContentSpec,
  width: number,
  height: number,
): Uint8Array {
  if (spec.kind === 'solid') {
    return solidIndices(width, height, spec.index);
  }
  if (spec.kind === 'pixels') {
    return Uint8Array.from(spec.indices);
  }

  const indices = solidIndices(width, height, spec.background);
  const endX = Math.min(width, spec.x + spec.width);
  const endY = Math.min(height, spec.y + spec.height);

  for (let y = spec.y; y < endY; y += 1) {
    for (let x = spec.x; x < endX; x += 1) {
      indices[y * width + x] = spec.color;
    }
  }

  return indices;
}

function expectReport(actual: MeterReport, expected: ReferenceReport): void {
  expect({
    maxGeneralPerSecond: actual.maxGeneralPerSecond,
    maxRedPerSecond: actual.maxRedPerSecond,
    areaExceeded: actual.areaExceeded,
    window: {
      startMs: actual.window.startMs,
      endMs: actual.window.endMs,
    },
  }).toEqual({
    maxGeneralPerSecond: expected.maxGeneralPerSecond,
    maxRedPerSecond: expected.maxRedPerSecond,
    areaExceeded: expected.areaExceeded,
    window: {
      startMs: expected.window.startMs,
      endMs: expected.window.endMs,
    },
  });
}

/** Runs `checkMedia` through the fallback decoder with no ImageDecoder. */
async function checkWithFallback(file: Blob): Promise<MediaCheckResult> {
  const previousDecoder = globalScope.ImageDecoder;
  if (previousDecoder !== undefined) {
    delete globalScope.ImageDecoder;
  }

  try {
    return await checkMedia(file);
  } finally {
    if (previousDecoder !== undefined) {
      globalScope.ImageDecoder = previousDecoder;
    }
  }
}

/**
 * Captures the exact frames a decode path feeds to the meter. A sentinel frame
 * is appended so every generated frame's duration is observable as the delta
 * to the next sample timestamp; the sentinel's own duration is not asserted.
 */
async function captureDecode(
  gif: KnownGif,
  useImageDecoder: boolean,
): Promise<{
  readonly samples: readonly CapturedSample[];
  readonly decoderCount: number;
}> {
  engineCapture.samples = [];
  engineCapture.active = true;

  const previousDecoder = globalScope.ImageDecoder;
  let harness: ReturnType<typeof installFakeWebCodecs> | null = null;

  try {
    if (useImageDecoder) {
      harness = installFakeWebCodecs(gif.frames);
    } else if (previousDecoder !== undefined) {
      delete globalScope.ImageDecoder;
    }

    await checkMedia(gif.blob);

    return {
      samples: engineCapture.samples.map((sample) => ({
        rgba: new Uint8ClampedArray(sample.rgba),
        width: sample.width,
        height: sample.height,
        timestampMs: sample.timestampMs,
      })),
      decoderCount: harness?.Decoder.instances.length ?? 0,
    };
  } finally {
    engineCapture.active = false;
    if (harness !== null) {
      harness.restore();
    } else if (previousDecoder !== undefined) {
      globalScope.ImageDecoder = previousDecoder;
    }
  }
}

interface CapturedDecode {
  readonly samples: readonly CapturedSample[];
  readonly report: MeterReport;
}

/**
 * Runs `checkMedia` through the fallback decoder and captures the exact
 * frames and report the meter saw. Used to inspect a returned slowed blob
 * without trusting the slowdown calculation.
 */
async function captureFallbackDecode(file: Blob): Promise<CapturedDecode> {
  engineCapture.samples = [];
  engineCapture.active = true;

  const previousDecoder = globalScope.ImageDecoder;
  if (previousDecoder !== undefined) {
    delete globalScope.ImageDecoder;
  }

  try {
    const { report } = await checkMedia(file);

    return {
      samples: engineCapture.samples.map((sample) => ({
        rgba: new Uint8ClampedArray(sample.rgba),
        width: sample.width,
        height: sample.height,
        timestampMs: sample.timestampMs,
      })),
      report,
    };
  } finally {
    engineCapture.active = false;
    if (previousDecoder !== undefined) {
      globalScope.ImageDecoder = previousDecoder;
    }
  }
}

/** Reads the decoder-normalised frame durations from a GIF blob. */
async function decodedFrameDurations(file: Blob): Promise<readonly number[]> {
  const bytes = await file.arrayBuffer();
  return decompressFrames(parseGIF(bytes), true).map((frame) => frame.delay);
}

function toReferenceSamples(
  samples: readonly CapturedSample[],
): ReferenceSample[] {
  return samples.map((sample) => ({
    frame: {
      width: sample.width,
      height: sample.height,
      data: sample.rgba,
    },
    timestampMs: sample.timestampMs,
  }));
}

/** The shared pass rule, restated independently of the implementation. */
function passesLimits(report: MeterReport | ReferenceReport): boolean {
  return (
    (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
    !report.areaExceeded
  );
}

/** Counts meter-engine constructions while an operation runs. */
async function countEnginesDuring(
  operation: () => Promise<MediaCheckResult>,
): Promise<{
  readonly result: MediaCheckResult;
  readonly engineCount: number;
}> {
  engineCapture.engineCount = 0;

  try {
    const result = await operation();
    return { result, engineCount: engineCapture.engineCount };
  } finally {
    engineCapture.engineCount = 0;
  }
}

function alternatingFrames(
  width: number,
  height: number,
  frameCount: number,
  durationMs: number,
): GifFrameSpec[] {
  return Array.from({ length: frameCount }, (_, index) => ({
    indices: solidIndices(width, height, index % 2 === 0 ? 0 : 1),
    durationMs,
  }));
}

function areaExceptionFrames(
  frameCount: number,
  durationMs: number,
): GifFrameSpec[] {
  return Array.from({ length: frameCount }, (_, index) => ({
    indices: renderContent(
      {
        kind: 'region',
        background: 0,
        color: index % 2 === 0 ? 0 : 1,
        x: 0,
        y: 0,
        width: AREA_EXCEPTION_REGION_WIDTH,
        height: AREA_EXCEPTION_REGION_HEIGHT,
      },
      AREA_EXCEPTION_CANVAS_WIDTH,
      AREA_EXCEPTION_CANVAS_HEIGHT,
    ),
    durationMs,
  }));
}

/**
 * Full-frame black/white alternation: 9-12 frames produce at least four
 * general flashes in a rolling second, and every flashing pixel is part of
 * the full frame, so the area exception never applies.
 */
function overLimitGif(): fc.Arbitrary<KnownGif> {
  return fc
    .record({
      width: fc.integer({ min: 1, max: MAX_DIMENSION }),
      height: fc.integer({ min: 1, max: MAX_DIMENSION }),
      frameCount: fc.integer({ min: 9, max: 12 }),
      durationMs: fc.constantFrom(40, 50, 60, 80, 100, 120),
    })
    .map(({ width, height, frameCount, durationMs }) =>
      createKnownGif({
        width,
        height,
        palette: OVER_LIMIT_PALETTE,
        frames: alternatingFrames(width, height, frameCount, durationMs),
      }),
    );
}

/**
 * Over-limit general flashes confined to a 10 x 11 region of a 32 x 32
 * canvas. The counters exceed three, but the flashing area stays within the
 * scaled reference rectangle, so the area exception applies.
 */
function areaExceptionGif(): fc.Arbitrary<KnownGif> {
  return fc
    .record({
      frameCount: fc.integer({ min: 9, max: 12 }),
      durationMs: fc.constantFrom(40, 50, 60, 80, 100, 120),
    })
    .map(({ frameCount, durationMs }) =>
      createKnownGif({
        width: AREA_EXCEPTION_CANVAS_WIDTH,
        height: AREA_EXCEPTION_CANVAS_HEIGHT,
        palette: OVER_LIMIT_PALETTE,
        frames: areaExceptionFrames(frameCount, durationMs),
      }),
    );
}

function sampleGif(): KnownGif {
  return createKnownGif({
    width: 4,
    height: 3,
    frames: [
      { indices: solidIndices(4, 3, 0), durationMs: 100 },
      { indices: solidIndices(4, 3, 1), durationMs: 120 },
      { indices: solidIndices(4, 3, 2), durationMs: 80 },
    ],
  });
}

describe('media report', () => {
  // Feature: strobe-guard-core, Property 9: Media reports match the
  // reference model.
  it('R5.1/R5.2/R10.2: media report equals the independent reference model', { timeout: 30_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(gifRecipe(), async (recipe) => {
        const gif = createKnownGif(recipe);
        const { report } = await checkWithFallback(gif.blob);
        const reference = referenceReport(knownGifSamples(gif));

        expectReport(report, reference);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 10: Both decode paths preserve
  // frames and durations.
  it('R5.3: ImageDecoder and fallback decode paths preserve frames and durations', { timeout: 30_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(gifRecipe(), async (recipe) => {
        // One sentinel frame makes the duration of every generated frame
        // observable as a timestamp delta in the captured samples.
        const gif = createKnownGif({
          width: recipe.width,
          height: recipe.height,
          palette: recipe.palette,
          frames: [
            ...recipe.frames,
            {
              indices: solidIndices(recipe.width, recipe.height, 0),
              durationMs: 70,
            },
          ],
        });

        const fallback = await captureDecode(gif, false);
        const webCodecs = await captureDecode(gif, true);

        // Non-vacuous path check: the WebCodecs attempt must actually have
        // constructed its decoder, while the fallback attempt must not have.
        expect(fallback.decoderCount).toBe(0);
        expect(webCodecs.decoderCount).toBe(1);
        expect(fallback.samples).toHaveLength(gif.frames.length);
        expect(webCodecs.samples).toHaveLength(gif.frames.length);

        for (let index = 0; index < gif.frames.length; index += 1) {
          const known = gif.frames[index]!;
          const fallbackFrame = fallback.samples[index]!;
          const webCodecsFrame = webCodecs.samples[index]!;

          // Same frame order, dimensions, and full logical-screen pixels.
          expect(fallbackFrame.width).toBe(known.width);
          expect(fallbackFrame.height).toBe(known.height);
          expect(fallbackFrame.rgba).toEqual(known.data);
          expect(webCodecsFrame.width).toBe(known.width);
          expect(webCodecsFrame.height).toBe(known.height);
          expect(webCodecsFrame.rgba).toEqual(known.data);

          // Same per-frame durations, including the generated final frame
          // whose duration is the delta to the sentinel timestamp.
          if (index + 1 < gif.frames.length) {
            const fallbackDuration =
              fallback.samples[index + 1]!.timestampMs -
              fallbackFrame.timestampMs;
            const webCodecsDuration =
              webCodecs.samples[index + 1]!.timestampMs -
              webCodecsFrame.timestampMs;

            expect(fallbackDuration).toBe(known.durationMs);
            expect(webCodecsDuration).toBe(known.durationMs);
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('media decode examples', () => {
  it('R5.4: checks media without network requests', async () => {
    const gif = sampleGif();
    const { report } = await checkWithFallback(gif.blob);

    expect(report).toBeDefined();
    expect(networkFetch).not.toHaveBeenCalled();
    expect(networkXhr).not.toHaveBeenCalled();
  });

  it('R5.1: rejects an unsupported media type', async () => {
    const gif = sampleGif();
    const pngTyped = new Blob([gif.blob], { type: 'image/png' });

    await expect(checkMedia(pngTyped)).rejects.toBeInstanceOf(
      UnsupportedMediaTypeError,
    );
  });

  it('R5.1: rejects undecodable GIF data', async () => {
    const garbage = new Blob(
      [new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3])],
      { type: 'image/gif' },
    );

    await expect(checkMedia(garbage)).rejects.toBeInstanceOf(MediaDecodeError);
  });

  it('R5.1: rejects a GIF with no frames', async () => {
    const empty = new Blob([EMPTY_GIF_BYTES], { type: 'image/gif' });

    await expect(checkMedia(empty)).rejects.toBeInstanceOf(MediaDecodeError);
    await expect(checkMedia(empty)).rejects.toThrow(/no frames/i);
  });

  it('R5.1: rejects an empty file', async () => {
    const empty = new Blob([], { type: 'image/gif' });

    await expect(checkMedia(empty)).rejects.toBeInstanceOf(MediaDecodeError);
  });

  it('R5.3: uses the fallback decoder when ImageDecoder reports GIF unsupported', async () => {
    const gif = sampleGif();
    const harness = installFakeWebCodecs(gif.frames, { gifSupported: false });

    try {
      const { report } = await checkMedia(gif.blob);
      const reference = referenceReport(knownGifSamples(gif));

      expectReport(report, reference);
      // The unsupported WebCodecs path must not construct a decoder.
      expect(harness.Decoder.instances).toHaveLength(0);
    } finally {
      harness.restore();
    }
  });

  it('R5.3: closes ImageDecoder and every VideoFrame after decoding', async () => {
    const gif = sampleGif();
    const closeFrame = vi.spyOn(FakeVideoFrame.prototype, 'close');
    const harness = installFakeWebCodecs(gif.frames);

    try {
      await checkMedia(gif.blob);

      expect(harness.Decoder.instances).toHaveLength(1);
      expect(harness.Decoder.instances[0]!.closed).toBe(true);
      expect(closeFrame).toHaveBeenCalledTimes(gif.frames.length);
    } finally {
      harness.restore();
      closeFrame.mockRestore();
    }
  });

  it('R5.3: closes the decoder and decoded frames when ImageDecoder fails, then falls back', async () => {
    const gif = sampleGif();
    const closeFrame = vi.spyOn(FakeVideoFrame.prototype, 'close');
    const canvas = installFakeOffscreenCanvas();

    class FailingImageDecoder {
      static isTypeSupported(): Promise<boolean> {
        return Promise.resolve(true);
      }

      static readonly instances: FailingImageDecoder[] = [];

      readonly tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount: gif.frames.length },
      };
      private closeState = false;

      constructor(_init: { readonly data: ArrayBuffer; readonly type: string }) {
        FailingImageDecoder.instances.push(this);
      }

      get closed(): boolean {
        return this.closeState;
      }

      decode(options: {
        readonly frameIndex: number;
      }): Promise<{
        readonly image: FakeVideoFrame;
        readonly complete: boolean;
      }> {
        if (options.frameIndex === 1) {
          return Promise.reject(new Error('ImageDecoder decode failed'));
        }

        const frame = gif.frames[options.frameIndex];
        if (frame === undefined) {
          return Promise.reject(new RangeError('GIF frame index is out of range'));
        }

        return Promise.resolve({
          image: new FakeVideoFrame(frame),
          complete: true,
        });
      }

      close(): void {
        this.closeState = true;
      }
    }

    const previousDecoder = globalScope.ImageDecoder;
    globalScope.ImageDecoder = FailingImageDecoder;

    try {
      const { report } = await checkMedia(gif.blob);
      const reference = referenceReport(knownGifSamples(gif));

      // The failed WebCodecs attempt is retried exactly once via fallback.
      expectReport(report, reference);
      expect(FailingImageDecoder.instances).toHaveLength(1);
      expect(FailingImageDecoder.instances[0]!.closed).toBe(true);
      // Frame 0 was decoded, drawn, and closed before frame 1 threw.
      expect(closeFrame).toHaveBeenCalledTimes(1);
    } finally {
      if (previousDecoder === undefined) {
        delete globalScope.ImageDecoder;
      } else {
        globalScope.ImageDecoder = previousDecoder;
      }
      canvas.restore();
      closeFrame.mockRestore();
    }
  });
});
describe('media slowdown', () => {
  // Feature: strobe-guard-core, Property 11: A returned slowed version passes
  // and preserves every frame.
  it('R6.1/R6.2: a returned slowed version passes and preserves every frame', { timeout: 30_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(overLimitGif(), async (gif) => {
        const sourceReference = referenceReport(knownGifSamples(gif));

        // Non-vacuous generator guard: the source must really be over the
        // limits with no area exception, which is the R6.1 trigger.
        expect(
          sourceReference.maxGeneralPerSecond > 3 ||
            sourceReference.maxRedPerSecond > 3,
        ).toBe(true);
        expect(sourceReference.areaExceeded).toBe(true);

        const result = await checkWithFallback(gif.blob);
        expectReport(result.report, sourceReference);
        expect(result.slowedVersion).toBeDefined();

        const slowed = result.slowedVersion;
        if (slowed === undefined) {
          // The assertion above fails; the preservation guarantees below are
          // conditional on slowed_version_returned.
          return;
        }

        // Re-decode the returned bytes and read their own frame durations.
        const captured = await captureFallbackDecode(slowed);
        const durations = await decodedFrameDurations(slowed);

        expect(captured.samples).toHaveLength(gif.frames.length);
        expect(durations).toHaveLength(gif.frames.length);

        let strictlyExtended = false;
        for (let index = 0; index < gif.frames.length; index += 1) {
          const source = gif.frames[index]!;
          const decoded = captured.samples[index]!;
          const duration = durations[index]!;

          // Same frame order, dimensions, and full logical-screen pixels.
          expect(decoded.width).toBe(source.width);
          expect(decoded.height).toBe(source.height);
          expect(decoded.rgba).toEqual(source.data);

          // Durations are never shorter, and at least one is extended.
          expect(duration).toBeGreaterThanOrEqual(source.durationMs);
          if (duration > source.durationMs) {
            strictlyExtended = true;
          }
        }
        expect(strictlyExtended).toBe(true);

        // The returned blob's own report passes, independently re-measured.
        const independent = referenceReport(
          toReferenceSamples(captured.samples),
        );
        expectReport(captured.report, independent);
        expect(passesLimits(captured.report)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 12: Within-limit media has no slowed
  // version.
  it('R6.3: within-limit media or the area exception omits slowedVersion', { timeout: 30_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          gifRecipe().map((recipe) => createKnownGif(recipe)),
          areaExceptionGif(),
        ),
        async (gif) => {
          const sourceReference = referenceReport(knownGifSamples(gif));

          // Non-vacuous generator guard: this GIF must qualify for no
          // slowdown through the counters or the area exception.
          expect(passesLimits(sourceReference)).toBe(true);

          const result = await checkWithFallback(gif.blob);
          expectReport(result.report, sourceReference);
          expect(result.slowedVersion).toBeUndefined();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('R6.3: omits slowedVersion when the area exception applies despite over-limit counters', async () => {
    const gif = createKnownGif({
      width: AREA_EXCEPTION_CANVAS_WIDTH,
      height: AREA_EXCEPTION_CANVAS_HEIGHT,
      palette: OVER_LIMIT_PALETTE,
      frames: areaExceptionFrames(9, 100),
    });
    const reference = referenceReport(knownGifSamples(gif));

    // The counters really do exceed three; only the area exception saves it.
    expect(reference.maxGeneralPerSecond).toBeGreaterThan(3);
    expect(reference.areaExceeded).toBe(false);

    const result = await checkWithFallback(gif.blob);

    expect(result.slowedVersion).toBeUndefined();
  });

  it('R6.1/R6.2: re-decodes and re-measures the returned blob instead of trusting the first slowdown factor', async () => {
    const width = 4;
    const height = 3;
    const frameCount = 9;
    const durationMs = 100;
    const gif = createKnownGif({
      width,
      height,
      palette: OVER_LIMIT_PALETTE,
      frames: alternatingFrames(width, height, frameCount, durationMs),
    });

    const sourceReference = referenceReport(knownGifSamples(gif));
    expect(sourceReference.maxGeneralPerSecond).toBe(4);
    expect(sourceReference.areaExceeded).toBe(true);

    // The documented initial factor is maxGeneral / 3 = 4/3. Its first
    // candidate uses 140 ms frames and still measures four general flashes,
    // so returning it without verification would return a failing GIF.
    const firstFactor = sourceReference.maxGeneralPerSecond / 3;
    const firstCandidate = createKnownGif({
      width,
      height,
      palette: OVER_LIMIT_PALETTE,
      frames: alternatingFrames(
        width,
        height,
        frameCount,
        Math.ceil((durationMs * firstFactor) / 10) * 10,
      ),
    });
    const firstCandidateReference = referenceReport(
      knownGifSamples(firstCandidate),
    );
    expect(firstCandidateReference.maxGeneralPerSecond).toBeGreaterThan(3);

    const { result, engineCount } = await countEnginesDuring(() =>
      checkWithFallback(gif.blob),
    );

    // One engine measures the source; every verification candidate needs
    // another decode plus meter engine. A single engine would mean the
    // slowdown calculation was trusted without re-measuring.
    expect(engineCount).toBeGreaterThanOrEqual(2);
    expect(result.slowedVersion).toBeDefined();

    const slowed = result.slowedVersion;
    if (slowed === undefined) {
      throw new Error('Expected a verified slowed version');
    }

    // The returned bytes themselves pass when decoded and measured again.
    const captured = await captureFallbackDecode(slowed);
    const independent = referenceReport(toReferenceSamples(captured.samples));
    expectReport(captured.report, independent);
    expect(passesLimits(captured.report)).toBe(true);
    expect(captured.report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
  });
});