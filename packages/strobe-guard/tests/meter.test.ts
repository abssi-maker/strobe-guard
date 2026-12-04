import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor } from '../src/compositor';
import { type Effect, type EffectKind, effects } from '../src/effects';
import {
  type MeterReport,
  createMeter,
  createMeterEngine,
  withinLimits,
} from '../src/meter';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';
import {
  type ReferenceFrame,
  type ReferenceSample,
  referenceReport,
} from './referenceMeter';

const FRAME_RATES = [30, 60, 120] as const;
const MAX_SEGMENTS = 14;
const MAX_SEGMENT_FRAMES = 6;

const BLACK = { r: 0, g: 0, b: 0 } as const;
const WHITE = { r: 255, g: 255, b: 255 } as const;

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

interface TestSequence {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: readonly TestFrame[];
  readonly timestampsMs: readonly number[];
  /**
   * For tied-window sequences, the timestamp of the last flash in the first
   * group. The earliest tied maximum window must end here.
   */
  readonly earliestTieWindowEndMs: number | null;
}

type FrameSpec =
  | { readonly kind: 'solid'; readonly color: Rgb }
  | { readonly kind: 'fraction'; readonly whiteFraction: number }
  | {
      readonly kind: 'region';
      readonly background: Rgb;
      readonly color: Rgb;
      readonly rect: Rect;
    };

interface Segment {
  readonly length: number;
  readonly spec: FrameSpec;
}

interface Dimensions {
  readonly width: number;
  readonly height: number;
}

const INITIAL_REPORT: MeterReport = {
  maxGeneralPerSecond: 0,
  maxRedPerSecond: 0,
  areaExceeded: false,
  window: { startMs: 0, endMs: 0 },
};

// ---------------------------------------------------------------------------
// Test-local colour construction. These helpers build inputs; all reference
// comparisons use tests/referenceMeter.ts as the independent oracle.
// ---------------------------------------------------------------------------

function linearise(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function grayLuminance(channel: number): number {
  return linearise(channel);
}

/** Nearest 8-bit gray to a target WCAG relative luminance. */
function grayForLuminance(target: number): Rgb {
  let best = 0;
  let bestError = Number.POSITIVE_INFINITY;

  for (let channel = 0; channel <= 255; channel += 1) {
    const error = Math.abs(grayLuminance(channel) - target);
    if (error < bestError) {
      best = channel;
      bestError = error;
    }
  }

  return { r: best, g: best, b: best };
}

const LUMINANCE_GRAYS: readonly Rgb[] = [
  0, 0.02, 0.09, 0.1, 0.11, 0.4, 0.5, 0.79, 0.8, 0.81, 0.89, 0.9, 0.91, 1,
].map(grayForLuminance);

/**
 * Red-ratio and UCS edge colours. The last six entries are the colour pairs
 * used by the hand-computed red tests:
 * - (79,21,0) ratio 0.79, (80,20,0) ratio 0.80, (81,19,0) ratio 0.81.
 * - (250,173,40) is 0.189999 from red in CIE 1976 UCS.
 * - (255,187,40) is 0.19999994 from red, i.e. not more than 0.2.
 * - (250,194,60) is 0.2099938 from red, i.e. more than 0.2.
 */
const RED_EDGE_COLORS: readonly Rgb[] = [
  { r: 79, g: 21, b: 0 },
  { r: 80, g: 20, b: 0 },
  { r: 81, g: 19, b: 0 },
  { r: 255, g: 0, b: 0 },
  { r: 0, g: 255, b: 0 },
  { r: 0, g: 0, b: 255 },
  { r: 250, g: 173, b: 40 },
  { r: 255, g: 187, b: 40 },
  { r: 250, g: 194, b: 60 },
  BLACK,
  WHITE,
];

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
 * A 10 x 10-friendly exact-luminance frame: `whitePixels` white pixels on
 * black, so the mean relative luminance is exactly whitePixels / pixelCount.
 */
function fractionFrame(width: number, height: number, whitePixels: number): TestFrame {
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

function renderSpec(spec: FrameSpec, width: number, height: number): TestFrame {
  switch (spec.kind) {
    case 'solid':
      return solidFrame(width, height, spec.color);
    case 'fraction':
      return fractionFrame(
        width,
        height,
        Math.round(spec.whiteFraction * width * height),
      );
    case 'region':
      return regionFrame(width, height, spec.background, spec.color, spec.rect);
  }
}

function samplesOf(sequence: TestSequence): ReferenceSample[] {
  return sequence.frames.map((frame, index) => ({
    frame,
    timestampMs: sequence.timestampsMs[index]!,
  }));
}

function measureSequence(sequence: TestSequence): MeterReport {
  const engine = createMeterEngine(sequence.width, sequence.height);
  let report = engine.report();

  for (let index = 0; index < sequence.frames.length; index += 1) {
    const frame = sequence.frames[index]!;
    report = engine.sample(
      frame.data,
      sequence.width,
      sequence.height,
      sequence.timestampsMs[index]!,
    );
  }

  return report;
}

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const dimensions: fc.Arbitrary<Dimensions> = fc.constantFrom(
  { width: 24, height: 24 },
  { width: 32, height: 24 },
  { width: 40, height: 30 },
  { width: 48, height: 36 },
);

const randomColor: fc.Arbitrary<Rgb> = fc.record({
  r: fc.integer({ min: 0, max: 255 }),
  g: fc.integer({ min: 0, max: 255 }),
  b: fc.integer({ min: 0, max: 255 }),
});

const color: fc.Arbitrary<Rgb> = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom(...LUMINANCE_GRAYS) },
  { weight: 4, arbitrary: fc.constantFrom(...RED_EDGE_COLORS) },
  { weight: 1, arbitrary: randomColor },
);

/**
 * Rectangles whose area sits at the scaled 341 x 256 boundary for the given
 * frame size, so areaExceeded is exercised on both sides of the edge.
 */
function regionCandidates(
  width: number,
  height: number,
): { inside: Rect[]; outside: Rect[] } {
  const scaledArea =
    ((341 * width) / 1024) * ((256 * height) / 768);
  const floorArea = Math.floor(scaledArea);
  const inside: Rect[] = [];
  const outside: Rect[] = [];

  for (let w = 1; w <= width; w += 1) {
    for (let h = 1; h <= height; h += 1) {
      const area = w * h;
      if (area >= Math.max(1, floorArea - 2) && area <= floorArea) {
        inside.push({ x: 0, y: 0, w, h });
      } else if (area >= floorArea + 1 && area <= floorArea + 3) {
        outside.push({ x: 0, y: 0, w, h });
      }
    }
  }

  if (inside.length === 0) {
    inside.push({ x: 0, y: 0, w: 1, h: 1 });
  }
  if (outside.length === 0) {
    outside.push({ x: 0, y: 0, w: width, h: height });
  }

  return { inside, outside };
}

function regionSpec(width: number, height: number): fc.Arbitrary<FrameSpec> {
  const candidates = regionCandidates(width, height);
  const rect = fc.oneof(
    fc.constantFrom(...candidates.inside),
    fc.constantFrom(...candidates.outside),
  );

  return fc.record({
    kind: fc.constant('region' as const),
    background: fc.constantFrom<Rgb>(BLACK, { r: 10, g: 14, b: 28 }),
    color: fc.constantFrom<Rgb>(WHITE, grayForLuminance(0.9), grayForLuminance(0.91)),
    rect,
  });
}

function frameSpec(width: number, height: number): fc.Arbitrary<FrameSpec> {
  return fc.oneof(
    {
      weight: 4,
      arbitrary: fc.record({
        kind: fc.constant('solid' as const),
        color,
      }),
    },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('fraction' as const),
        whiteFraction: fc.constantFrom(
          0.09, 0.1, 0.11, 0.4, 0.49, 0.5, 0.51, 0.79, 0.8, 0.81, 1,
        ),
      }),
    },
    { weight: 3, arbitrary: regionSpec(width, height) },
  );
}

function buildSegmentSequence(
  dims: Dimensions,
  fps: number,
  startOffsetMs: number,
  segments: readonly Segment[],
): TestSequence {
  const frames: TestFrame[] = [];
  const timestampsMs: number[] = [];
  const frameDurationMs = 1000 / fps;

  for (const segment of segments) {
    const frame = renderSpec(segment.spec, dims.width, dims.height);
    for (let index = 0; index < segment.length; index += 1) {
      timestampsMs.push(startOffsetMs + frames.length * frameDurationMs);
      frames.push(frame);
    }
  }

  return {
    width: dims.width,
    height: dims.height,
    fps,
    frames,
    timestampsMs,
    earliestTieWindowEndMs: null,
  };
}

const segmentSequence: fc.Arbitrary<TestSequence> = dimensions.chain((dims) =>
  fc
    .record({
      fps: fc.constantFrom(...FRAME_RATES),
      startOffsetMs: fc.constantFrom(0, 0, 250, 500, 999),
      segments: fc.array(
        fc.record({
          length: fc.integer({ min: 1, max: MAX_SEGMENT_FRAMES }),
          spec: frameSpec(dims.width, dims.height),
        }),
        { minLength: 1, maxLength: MAX_SEGMENTS },
      ),
    })
    .map(({ fps, startOffsetMs, segments }) =>
      buildSegmentSequence(dims, fps, startOffsetMs, segments),
    ),
);

/**
 * Pulses placed around the one-second boundary so a pair's two transitions
 * can fall on opposite sides of a rolling-window edge.
 */
const boundaryPulseSequence: fc.Arbitrary<TestSequence> = dimensions.chain((dims) =>
  fc
    .record({
      fps: fc.constantFrom(...FRAME_RATES),
      startOffsetMs: fc.constantFrom(0, 0, 250, 500),
      startFrame: fc.integer({ min: 0, max: 4 }),
      boundaryOffset: fc.integer({ min: -3, max: 3 }),
      straddle: fc.boolean(),
      pulseWidthFrames: fc.integer({ min: 1, max: 3 }),
      gapFrames: fc.integer({ min: 4, max: 30 }),
      pulseCount: fc.integer({ min: 1, max: 4 }),
      dark: fc.constantFrom<Rgb>(BLACK, grayForLuminance(0.02)),
      bright: fc.constantFrom<Rgb>(WHITE, grayForLuminance(0.9)),
    })
    .map((params) => {
      const frameDurationMs = 1000 / params.fps;
      const boundaryFrame = Math.max(
        0,
        Math.round((1000 - params.startOffsetMs) / frameDurationMs),
      );
      const firstPulse =
        params.straddle
          ? Math.max(0, boundaryFrame + params.boundaryOffset)
          : params.startFrame;
      const totalFrames =
        firstPulse +
        (params.pulseCount - 1) * params.gapFrames +
        params.pulseWidthFrames +
        2;
      const frames: TestFrame[] = [];
      const timestampsMs: number[] = [];

      for (let index = 0; index < totalFrames; index += 1) {
        const inPulse = Array.from(
          { length: params.pulseCount },
          (_, pulse) => firstPulse + pulse * params.gapFrames,
        ).some(
          (pulseStart) =>
            index >= pulseStart && index < pulseStart + params.pulseWidthFrames,
        );

        timestampsMs.push(params.startOffsetMs + index * frameDurationMs);
        frames.push(
          solidFrame(dims.width, dims.height, inPulse ? params.bright : params.dark),
        );
      }

      return {
        width: dims.width,
        height: dims.height,
        fps: params.fps,
        frames,
        timestampsMs,
        earliestTieWindowEndMs: null,
      };
    }),
);

/**
 * Two or three identical pulse groups separated by more than one second.
 * Every group ties for the maximum, so the earliest window must win.
 */
const tiedWindowSequence: fc.Arbitrary<TestSequence> = dimensions.chain((dims) =>
  fc
    .record({
      fps: fc.constantFrom(...FRAME_RATES),
      startOffsetMs: fc.constantFrom(0, 250),
      startFrame: fc.integer({ min: 0, max: 3 }),
      groupCount: fc.integer({ min: 2, max: 3 }),
      pulsesPerGroup: fc.integer({ min: 1, max: 2 }),
      pulseWidthFrames: fc.integer({ min: 1, max: 2 }),
      withinGapMs: fc.integer({ min: 200, max: 400 }),
      groupGapMs: fc.integer({ min: 1500, max: 1800 }),
      dark: fc.constantFrom<Rgb>(BLACK, grayForLuminance(0.02)),
      bright: fc.constantFrom<Rgb>(WHITE, grayForLuminance(0.9)),
    })
    .map((params) => {
      const frameDurationMs = 1000 / params.fps;
      const withinGapFrames = Math.max(
        params.pulseWidthFrames + 1,
        Math.round(params.withinGapMs / frameDurationMs),
      );
      const groupGapFrames = Math.ceil(params.groupGapMs / frameDurationMs);
      // Frame zero is always a dark baseline, so the first pulse has both a
      // dark-to-bright and a bright-to-dark transition and counts as a flash.
      const firstPulseFrame = params.startFrame + 1;
      const lastGroupStart =
        firstPulseFrame + (params.groupCount - 1) * groupGapFrames;
      const totalFrames =
        lastGroupStart +
        (params.pulsesPerGroup - 1) * withinGapFrames +
        params.pulseWidthFrames +
        2;
      const frames: TestFrame[] = [];
      const timestampsMs: number[] = [];
      const pulseStarts: number[] = [];

      for (let group = 0; group < params.groupCount; group += 1) {
        for (let pulse = 0; pulse < params.pulsesPerGroup; pulse += 1) {
          pulseStarts.push(
            firstPulseFrame + group * groupGapFrames + pulse * withinGapFrames,
          );
        }
      }

      for (let index = 0; index < totalFrames; index += 1) {
        const inPulse = pulseStarts.some(
          (pulseStart) =>
            index >= pulseStart && index < pulseStart + params.pulseWidthFrames,
        );

        timestampsMs.push(params.startOffsetMs + index * frameDurationMs);
        frames.push(
          solidFrame(dims.width, dims.height, inPulse ? params.bright : params.dark),
        );
      }

      // The first group's last pulse ends at this frame; the flash is
      // timestamped on the following dark sample.
      const firstGroupLastFlashFrame =
        firstPulseFrame +
        (params.pulsesPerGroup - 1) * withinGapFrames +
        params.pulseWidthFrames;

      return {
        width: dims.width,
        height: dims.height,
        fps: params.fps,
        frames,
        timestampsMs,
        earliestTieWindowEndMs: timestampsMs[firstGroupLastFlashFrame]!,
      };
    }),
);

const sequence: fc.Arbitrary<TestSequence> = fc.oneof(
  { weight: 5, arbitrary: segmentSequence },
  { weight: 2, arbitrary: boundaryPulseSequence },
  { weight: 2, arbitrary: tiedWindowSequence },
);

/** Area-focused sequences: a region flash first, then arbitrary segments. */
const areaSequence: fc.Arbitrary<TestSequence> = dimensions.chain((dims) =>
  fc
    .record({
      fps: fc.constantFrom(...FRAME_RATES),
      startOffsetMs: fc.constantFrom(0, 250, 500),
      regionLength: fc.integer({ min: 1, max: 4 }),
      region: regionSpec(dims.width, dims.height),
      rest: fc.array(
        fc.record({
          length: fc.integer({ min: 1, max: MAX_SEGMENT_FRAMES }),
          spec: frameSpec(dims.width, dims.height),
        }),
        { maxLength: 6 },
      ),
    })
    .map(({ fps, startOffsetMs, regionLength, region, rest }) =>
      buildSegmentSequence(dims, fps, startOffsetMs, [
        { length: regionLength, spec: region },
        ...rest,
      ]),
    ),
);

interface EffectSpec {
  readonly kind: EffectKind;
  readonly startFrame: number;
  readonly durationFrames: number;
}

interface Scene {
  readonly width: number;
  readonly height: number;
  readonly frameDurationMs: number;
  readonly renderCount: number;
  readonly effects: readonly Effect[];
  readonly effectCount: number;
}

const scene: fc.Arbitrary<Scene> = fc
  .record({
    width: fc.integer({ min: 16, max: 64 }),
    height: fc.integer({ min: 16, max: 48 }),
    frameDurationMs: fc.constantFrom(...FRAME_RATES.map((fps) => 1000 / fps)),
    renderCount: fc.integer({ min: 2, max: 10 }),
    includeBase: fc.boolean(),
    extraSpecs: fc.array(
      fc.record({
        kind: fc.constantFrom<EffectKind>('lightning', 'glitch'),
        startFrame: fc.integer({ min: 0, max: 9 }),
        durationFrames: fc.integer({ min: 1, max: 20 }),
      }),
      { maxLength: 3 },
    ),
  })
  .map((params) => {
    const toEffect = (spec: EffectSpec): Effect => {
      const startMs =
        (spec.startFrame % (params.renderCount - 1)) * params.frameDurationMs;
      return spec.kind === 'lightning'
        ? effects.lightning({ startMs })
        : effects.glitch({
            startMs,
            durationMs: spec.durationFrames * params.frameDurationMs,
          });
    };

    const registered: Effect[] = [];
    if (params.includeBase) {
      registered.push(effects.lightning({ startMs: 0 }));
    }
    registered.push(...params.extraSpecs.map(toEffect));

    return {
      width: params.width,
      height: params.height,
      frameDurationMs: params.frameDurationMs,
      renderCount: params.renderCount,
      effects: registered,
      effectCount: registered.length,
    };
  });

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function writeFrame(fake: FakeCanvas, frame: TestFrame): void {
  const image = {
    data: new Uint8ClampedArray(frame.data),
    width: frame.width,
    height: frame.height,
    colorSpace: 'srgb',
  } as ImageData;
  fake.context.putImageData(image, 0, 0);
}

function expectReport(actual: MeterReport, expected: MeterReport): void {
  expect({
    maxGeneralPerSecond: actual.maxGeneralPerSecond,
    maxRedPerSecond: actual.maxRedPerSecond,
    areaExceeded: actual.areaExceeded,
    window: actual.window,
  }).toEqual({
    maxGeneralPerSecond: expected.maxGeneralPerSecond,
    maxRedPerSecond: expected.maxRedPerSecond,
    areaExceeded: expected.areaExceeded,
    window: expected.window,
  });
}

describe('meter report', () => {
  // Feature: strobe-guard-core, Property 2: The area exception is a
  // report-level pass rule.
  it('R1.2/R3.4: area exception is a report-level pass rule', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(areaSequence, (generated) => {
        const report = measureSequence(generated);
        const reference = referenceReport(samplesOf(generated));

        expect(report.areaExceeded).toBe(reference.areaExceeded);
        expect(withinLimits(report)).toBe(
          (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
            !report.areaExceeded,
        );
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 4: The meter samples the composited
  // canvas once per rendered frame.
  it('R2.1/R2.2: meter samples the composited canvas once per rendered frame', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(scene, (generated) => {
        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), {
          width: generated.width,
          height: generated.height,
          frameDurationMs: generated.frameDurationMs,
          effects: generated.effects,
        });
        const meter = createMeter(asCanvas(fake));
        const opaqueBlack = solidFrame(generated.width, generated.height, BLACK).data;
        const snapshots: TestFrame[] = [];
        const timestampsMs: number[] = [];
        let changed = false;

        for (let index = 0; index < generated.renderCount; index += 1) {
          const timestampMs = index * generated.frameDurationMs;
          const paintsBefore = fake.paintCount;
          const readsBefore = fake.readCount;

          compositor.render(timestampMs);

          // One composited paint and one meter read per rendered frame,
          // regardless of how many effects are registered.
          expect(fake.paintCount - paintsBefore).toBe(1);
          expect(fake.readCount - readsBefore).toBe(1);

          const snapshot = {
            width: generated.width,
            height: generated.height,
            data: fake.snapshot(),
          };
          snapshots.push(snapshot);
          timestampsMs.push(timestampMs);

          if (!framesEqual(snapshot.data, opaqueBlack)) {
            changed = true;
          }
        }

        expect(fake.paintCount).toBe(generated.renderCount);
        expect(fake.readCount).toBe(generated.renderCount);

        // Guard against a vacuous pass: effects must actually draw, and an
        // empty scene must stay at the black baseline.
        expect(changed).toBe(generated.effectCount > 0);

        // The report must equal the oracle over the composited canvas
        // snapshots, proving each sample saw the final canvas rather than an
        // effect's intermediate frame.
        const reference = referenceReport(
          snapshots.map((frame, index) => ({
            frame,
            timestampMs: timestampsMs[index]!,
          })),
        );
        expectReport(meter.report(), reference);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 5: The meter report equals the
  // independent reference model.
  it('R3.1-R3.5/R10.2/R10.4: meter report equals the independent reference model', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(sequence, (generated) => {
        const report = measureSequence(generated);
        const reference = referenceReport(samplesOf(generated));

        expectReport(report, reference);

        if (generated.earliestTieWindowEndMs !== null) {
          // Multiple windows tie for the maximum in this sequence; the
          // earliest-occurring one must be reported.
          expect(report.maxGeneralPerSecond).toBeGreaterThan(0);
          expect(report.window.endMs).toBe(generated.earliestTieWindowEndMs);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 6: Reset restores a fresh meter.
  it('R3.6: reset restores a fresh meter', { timeout: 30_000 }, () => {
    const withSplit = sequence.chain((generated) =>
      fc
        .integer({ min: 0, max: generated.frames.length - 1 })
        .map((split) => ({ generated, split })),
    );

    fc.assert(
      fc.property(withSplit, ({ generated, split }) => {
        const resetFake = createFakeCanvas(generated.width, generated.height);
        const meter = createMeter(asCanvas(resetFake));

        for (let index = 0; index < split; index += 1) {
          writeFrame(resetFake, generated.frames[index]!);
          meter.sample(generated.timestampsMs[index]!);
        }

        meter.reset();
        expectReport(meter.report(), INITIAL_REPORT);

        const freshFake = createFakeCanvas(generated.width, generated.height);
        const fresh = createMeter(asCanvas(freshFake));

        for (let index = split; index < generated.frames.length; index += 1) {
          const frame = generated.frames[index]!;
          const timestampMs = generated.timestampsMs[index]!;

          writeFrame(resetFake, frame);
          meter.sample(timestampMs);
          writeFrame(freshFake, frame);
          fresh.sample(timestampMs);

          expectReport(meter.report(), fresh.report());
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('meter hand-computed sequences', () => {
  it('R3.2: counts dark-light-dark pulses exactly', () => {
    const frames = [
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, WHITE),
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, WHITE),
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, WHITE),
      solidFrame(10, 10, BLACK),
    ];
    const timestampsMs = [0, 100, 200, 300, 400, 500, 600];
    const engine = createMeterEngine(10, 10);

    const reports = frames.map((frame, index) =>
      engine.sample(frame.data, 10, 10, timestampsMs[index]!),
    );

    expect(reports.map((report) => report.maxGeneralPerSecond)).toEqual([
      0, 0, 1, 1, 2, 2, 3,
    ]);
    expect(reports[6]!.window).toEqual({ startMs: -400, endMs: 600 });
  });

  it('R3.2: 0.09/0.10/0.11 luminance-change edges', () => {
    // Mean luminance is exactly whitePixels / 100 on these 10 x 10 frames,
    // and the dark baseline is 0, so the change is exactly 0.09/0.10/0.11.
    const cases = [
      { targetWhite: 9, expected: 0, label: '0.09' },
      { targetWhite: 10, expected: 1, label: '0.10' },
      { targetWhite: 11, expected: 1, label: '0.11' },
    ];

    for (const { targetWhite, expected, label } of cases) {
      const sequenceFrames = [
        fractionFrame(10, 10, 0),
        fractionFrame(10, 10, targetWhite),
        fractionFrame(10, 10, 0),
      ];
      const engine = createMeterEngine(10, 10);
      let report = engine.report();

      sequenceFrames.forEach((frame, index) => {
        report = engine.sample(frame.data, 10, 10, index * 100);
      });

      expect(report.maxGeneralPerSecond, label).toBe(expected);
    }
  });

  it('R3.2: 0.79/0.80/0.81 darker-image edges', () => {
    const cases = [
      { darkWhite: 79, expected: 1, label: '0.79' },
      { darkWhite: 80, expected: 0, label: '0.80' },
      { darkWhite: 81, expected: 0, label: '0.81' },
    ];

    for (const { darkWhite, expected, label } of cases) {
      const sequenceFrames = [
        fractionFrame(10, 10, darkWhite),
        fractionFrame(10, 10, 100),
        fractionFrame(10, 10, darkWhite),
      ];
      const engine = createMeterEngine(10, 10);
      let report = engine.report();

      sequenceFrames.forEach((frame, index) => {
        report = engine.sample(frame.data, 10, 10, index * 100);
      });

      expect(report.maxGeneralPerSecond, label).toBe(expected);
    }
  });

  it('R3.3: 0.79/0.80/0.81 saturated-red ratio edges', () => {
    const cases = [
      { color: { r: 79, g: 21, b: 0 }, expected: 0, label: '0.79' },
      { color: { r: 80, g: 20, b: 0 }, expected: 1, label: '0.80' },
      { color: { r: 81, g: 19, b: 0 }, expected: 1, label: '0.81' },
    ];

    for (const { color, expected, label } of cases) {
      const sequenceFrames = [
        solidFrame(8, 8, color),
        solidFrame(8, 8, BLACK),
        solidFrame(8, 8, color),
      ];
      const engine = createMeterEngine(8, 8);
      let report = engine.report();

      sequenceFrames.forEach((frame, index) => {
        report = engine.sample(frame.data, 8, 8, index * 100);
      });

      expect(report.maxRedPerSecond, label).toBe(expected);
    }
  });

  it('R3.3: 0.19/0.20/0.21 CIE 1976 UCS distance edges', () => {
    const red = { r: 255, g: 0, b: 0 };
    const cases = [
      { color: { r: 250, g: 173, b: 40 }, expected: 0, label: '0.19' },
      { color: { r: 255, g: 187, b: 40 }, expected: 0, label: '0.20' },
      { color: { r: 250, g: 194, b: 60 }, expected: 1, label: '0.21' },
    ];

    for (const { color, expected, label } of cases) {
      const sequenceFrames = [
        solidFrame(8, 8, red),
        solidFrame(8, 8, color),
        solidFrame(8, 8, red),
      ];
      const engine = createMeterEngine(8, 8);
      let report = engine.report();

      sequenceFrames.forEach((frame, index) => {
        report = engine.sample(frame.data, 8, 8, index * 100);
      });

      expect(report.maxRedPerSecond, label).toBe(expected);
    }
  });

  it('R3.4: flashing area inside versus outside the scaled rectangle', () => {
    // 24 x 24 scales the 341 x 256 reference rectangle to 63.9375 pixels.
    const inside = [
      solidFrame(24, 24, BLACK),
      regionFrame(24, 24, BLACK, WHITE, { x: 0, y: 0, w: 7, h: 9 }),
      solidFrame(24, 24, BLACK),
    ];
    const outside = [
      solidFrame(24, 24, BLACK),
      regionFrame(24, 24, BLACK, WHITE, { x: 0, y: 0, w: 8, h: 8 }),
      solidFrame(24, 24, BLACK),
    ];

    const insideEngine = createMeterEngine(24, 24);
    const outsideEngine = createMeterEngine(24, 24);
    let insideReport = insideEngine.report();
    let outsideReport = outsideEngine.report();

    inside.forEach((frame, index) => {
      insideReport = insideEngine.sample(frame.data, 24, 24, index * 100);
    });
    outside.forEach((frame, index) => {
      outsideReport = outsideEngine.sample(frame.data, 24, 24, index * 100);
    });

    expect(insideReport.areaExceeded).toBe(false);
    expect(outsideReport.areaExceeded).toBe(true);
  });

  it('R3.5: the earliest of two tied maximum windows wins', () => {
    const frames = [
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, WHITE),
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, BLACK),
      solidFrame(10, 10, WHITE),
      solidFrame(10, 10, BLACK),
    ];
    const timestampsMs = [0, 100, 200, 1201, 1300, 1400];
    const engine = createMeterEngine(10, 10);
    let report = engine.report();

    frames.forEach((frame, index) => {
      report = engine.sample(frame.data, 10, 10, timestampsMs[index]!);
    });

    expect(report.maxGeneralPerSecond).toBe(1);
    expect(report.window).toEqual({ startMs: -800, endMs: 200 });
  });
});