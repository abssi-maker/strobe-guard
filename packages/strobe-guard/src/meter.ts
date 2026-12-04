import { CompositorError, subscribeToFrames } from './compositor';
import { type Canvas2dContext } from './frame';
import { FlashMeter, type FlashWindow } from './flashMeter';
import {
  GENERAL_FLASH_DARKER_THRESHOLD,
  GENERAL_FLASH_MIN_CHANGE,
  lineariseChannel,
  relativeLuminanceFromLinear,
} from './luminance';

export { type FlashWindow } from './flashMeter';

/** Stable report shape shared by UI, tests, media, and Ghost. */
export interface MeterReport {
  readonly maxGeneralPerSecond: number;
  readonly maxRedPerSecond: number;
  readonly areaExceeded: boolean;
  readonly window: FlashWindow;
}

/**
 * Measures the composited canvas once per rendered frame.
 *
 * The compositor drives automatic sampling through the canvas frame session;
 * `sample(timestampMs)` is the manual/deterministic path. Both read the
 * composited canvas exactly once per sample.
 */
export interface Meter {
  /** Manual/deterministic sampling. The compositor also drives this once per paint. */
  sample(timestampMs: number): void;
  report(): MeterReport;
  reset(): void;
}

/** WCAG 2.3.1 allows at most three general and three red flashes per second. */
const FLASH_LIMIT_PER_SECOND = 3;
const WINDOW_MS = 1000;

/** WCAG 2.2 note 3 working definition of a saturated-red state. */
const RED_RATIO_THRESHOLD = 0.8;
const RED_UCS_MIN_DISTANCE = 0.2;

/** WCAG 2.3.1 area exception reference rectangle at 1024 x 768. */
const AREA_REFERENCE_WIDTH = 341;
const AREA_REFERENCE_HEIGHT = 256;
const AREA_REFERENCE_CANVAS_WIDTH = 1024;
const AREA_REFERENCE_CANVAS_HEIGHT = 768;

/**
 * Shared pass rule: within the general/red limits, or covered by the area
 * exception. Used by Ghost and, later, the shared flash budget.
 *
 * Internal: exported from this module but not from the package entry point.
 *
 * @internal
 */
export function withinLimits(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= FLASH_LIMIT_PER_SECOND &&
      report.maxRedPerSecond <= FLASH_LIMIT_PER_SECOND) ||
    !report.areaExceeded
  );
}

/**
 * Internal meter engine shared with the media checker. It owns only
 * measurement state and has no DOM dependency, so decoded GIF frames can be
 * fed through the same general/red/area rules as rendered output.
 *
 * Constructed with the frame dimensions so area scaling is fixed per
 * measurement session. Not re-exported from `src/index.ts`.
 *
 * @internal
 */
export interface MeterEngine {
  /** Feeds one RGBA frame; returns the report after this sample. */
  sample(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    timestampMs: number,
  ): MeterReport;
  report(): MeterReport;
  reset(): void;
}

/** Creates the internal measurement engine for a fixed frame size. @internal */
export function createMeterEngine(width: number, height: number): MeterEngine {
  return new MeterEngineImpl(width, height);
}

/**
 * Creates a Meter over `canvas`. The canvas dimensions at construction fix
 * the area-exception scaling; resizing later requires a new meter.
 */
export function createMeter(canvas: HTMLCanvasElement | OffscreenCanvas): Meter {
  if (
    canvas === null ||
    typeof canvas !== 'object' ||
    typeof canvas.getContext !== 'function'
  ) {
    throw new CompositorError('createMeter requires a canvas with a 2D context');
  }

  const context = canvas.getContext('2d') as Canvas2dContext | null;
  if (context === null) {
    throw new CompositorError('createMeter requires a canvas 2D context');
  }

  const { width, height } = canvas;
  const engine = createMeterEngine(width, height);

  const sample = (timestampMs: number): void => {
    // Exactly one composited-canvas read per sample. The compositor calls
    // this same function through the frame session after each paint.
    const image = context.getImageData(0, 0, width, height);
    engine.sample(image.data, width, height, timestampMs);
  };

  // Automatic path: one sample per composited paint, independent of the
  // number of registered effects. reset() keeps this subscription alive.
  subscribeToFrames(canvas, sample);

  return {
    sample,
    report: (): MeterReport => engine.report(),
    reset: (): void => {
      engine.reset();
    },
  };
}

interface UcsChromaticity {
  readonly u: number;
  readonly v: number;
}

const UCS_ORIGIN: UcsChromaticity = { u: 0, v: 0 };

interface PendingRedTransition {
  readonly direction: 1 | -1;
  readonly fromUcs: UcsChromaticity;
  readonly toUcs: UcsChromaticity;
}

/**
 * Private red-flash state machine. A red transition is a change of the
 * saturated-red boolean state (R / (R + G + B) >= 0.8). Consecutive opposite
 * transitions form one non-overlapping candidate pair; the pair counts when
 * at least one transition moves more than 0.2 in CIE 1976 UCS.
 */
class RedFlashTracker {
  private previousSaturated: boolean | null = null;
  private previousUcs: UcsChromaticity | null = null;
  private pending: PendingRedTransition | null = null;
  private flashTimes: number[] = [];
  private maxFlashes = 0;
  private maxWindow: FlashWindow | null = null;

  sample(redRatio: number, ucs: UcsChromaticity, timestampMs: number): void {
    const saturated = redRatio >= RED_RATIO_THRESHOLD;

    if (this.previousSaturated !== null && saturated !== this.previousSaturated) {
      const direction: 1 | -1 = saturated ? 1 : -1;
      const fromUcs = this.previousUcs ?? UCS_ORIGIN;

      if (this.pending === null) {
        this.pending = { direction, fromUcs, toUcs: ucs };
      } else if (direction === this.pending.direction) {
        // A boolean state cannot produce same-direction runs, but mirror the
        // general-flash pairing rule: extend the pending transition.
        this.pending = {
          direction: this.pending.direction,
          fromUcs: this.pending.fromUcs,
          toUcs: ucs,
        };
      } else {
        const firstDistance = ucsDistance(this.pending.fromUcs, this.pending.toUcs);
        const secondDistance = ucsDistance(fromUcs, ucs);
        if (firstDistance > RED_UCS_MIN_DISTANCE || secondDistance > RED_UCS_MIN_DISTANCE) {
          this.flashTimes.push(timestampMs);
        }

        // Pairs do not overlap; both transitions are consumed.
        this.pending = null;
      }
    }

    const cutoff = timestampMs - WINDOW_MS;
    while (this.flashTimes.length > 0 && this.flashTimes[0]! < cutoff) {
      this.flashTimes.shift();
    }

    if (this.maxWindow === null) {
      this.maxWindow = { startMs: timestampMs, endMs: timestampMs + WINDOW_MS };
    }
    if (this.flashTimes.length > this.maxFlashes) {
      this.maxFlashes = this.flashTimes.length;
      // Strict improvement only: later ties keep the earliest window.
      this.maxWindow = { startMs: timestampMs - WINDOW_MS, endMs: timestampMs };
    }

    this.previousSaturated = saturated;
    this.previousUcs = ucs;
  }

  get maxFlashesInAnyWindow(): number {
    return this.maxFlashes;
  }

  get worstWindow(): FlashWindow | null {
    if (this.maxWindow === null) {
      return null;
    }
    return { startMs: this.maxWindow.startMs, endMs: this.maxWindow.endMs };
  }

  reset(): void {
    this.previousSaturated = null;
    this.previousUcs = null;
    this.pending = null;
    this.flashTimes = [];
    this.maxFlashes = 0;
    this.maxWindow = null;
  }
}

/**
 * Private per-pixel flashing-area accounting. A pixel flashes in a sample
 * when the darker of its previous/current luminance is below 0.80 and the
 * change is at least 0.10. `areaExceeded` latches until reset.
 */
class AreaTracker {
  private readonly scaledReferenceArea: number;
  private previousLuminance: Float64Array | null = null;
  private exceeded = false;

  constructor(width: number, height: number) {
    this.scaledReferenceArea =
      ((AREA_REFERENCE_WIDTH * width) / AREA_REFERENCE_CANVAS_WIDTH) *
      ((AREA_REFERENCE_HEIGHT * height) / AREA_REFERENCE_CANVAS_HEIGHT);
  }

  sample(luminance: Float64Array, pixelCount: number): void {
    const previous = this.previousLuminance;

    // The first sample has no previous frame and therefore no flashing
    // pixels. A dimension change also restarts area history.
    if (previous !== null && previous.length === luminance.length) {
      let flashingPixels = 0;
      for (let pixel = 0; pixel < pixelCount; pixel += 1) {
        const before = previous[pixel]!;
        const after = luminance[pixel]!;
        const darker = Math.min(before, after);
        const change = Math.abs(after - before);
        if (darker < GENERAL_FLASH_DARKER_THRESHOLD && change >= GENERAL_FLASH_MIN_CHANGE) {
          flashingPixels += 1;
        }
      }

      if (flashingPixels > this.scaledReferenceArea) {
        this.exceeded = true;
      }
    }

    this.previousLuminance = luminance;
  }

  get areaExceeded(): boolean {
    return this.exceeded;
  }

  reset(): void {
    this.previousLuminance = null;
    this.exceeded = false;
  }
}

class MeterEngineImpl implements MeterEngine {
  private readonly general = new FlashMeter();
  private readonly red = new RedFlashTracker();
  private readonly area: AreaTracker;
  private lastTimestampMs: number | null = null;

  constructor(width: number, height: number) {
    this.area = new AreaTracker(width, height);
  }

  sample(
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
    timestampMs: number,
  ): MeterReport {
    if (!Number.isFinite(timestampMs)) {
      throw new RangeError(`Sample timestamp must be finite, got ${timestampMs}`);
    }
    if (this.lastTimestampMs !== null && timestampMs < this.lastTimestampMs) {
      throw new RangeError(
        `Sample timestamp must be non-decreasing, got ${timestampMs} after ${this.lastTimestampMs}`,
      );
    }
    this.lastTimestampMs = timestampMs;

    const pixelCount = width * height;
    const luminance = new Float64Array(pixelCount);
    let luminanceTotal = 0;
    let redTotal = 0;
    let greenTotal = 0;
    let blueTotal = 0;
    let linearRedTotal = 0;
    let linearGreenTotal = 0;
    let linearBlueTotal = 0;

    // One pass feeds all three trackers. The luminance mean is identical to
    // FlashMeter.sampleRgba's mean, so general counting semantics stay in
    // FlashMeter while area and red reuse the same pixel work.
    for (let pixel = 0; pixel < pixelCount; pixel += 1) {
      const offset = pixel * 4;
      const r = rgba[offset]!;
      const g = rgba[offset + 1]!;
      const b = rgba[offset + 2]!;
      const linearR = lineariseChannel(r);
      const linearG = lineariseChannel(g);
      const linearB = lineariseChannel(b);
      const pixelLuminance = relativeLuminanceFromLinear(linearR, linearG, linearB);

      luminance[pixel] = pixelLuminance;
      luminanceTotal += pixelLuminance;
      redTotal += r;
      greenTotal += g;
      blueTotal += b;
      linearRedTotal += linearR;
      linearGreenTotal += linearG;
      linearBlueTotal += linearB;
    }

    const meanLuminance = pixelCount === 0 ? 0 : luminanceTotal / pixelCount;
    this.general.sampleLuminance(meanLuminance, timestampMs);

    const channelSum = redTotal + greenTotal + blueTotal;
    const redRatio = channelSum === 0 ? 0 : redTotal / channelSum;
    const ucs =
      pixelCount === 0
        ? UCS_ORIGIN
        : toUcs(linearRedTotal / pixelCount, linearGreenTotal / pixelCount, linearBlueTotal / pixelCount);
    this.red.sample(redRatio, ucs, timestampMs);

    this.area.sample(luminance, pixelCount);

    return this.report();
  }

  report(): MeterReport {
    const worstWindow = this.general.worstWindow;

    return {
      maxGeneralPerSecond: this.general.maxFlashesInAnyWindow,
      maxRedPerSecond: this.red.maxFlashesInAnyWindow,
      areaExceeded: this.area.areaExceeded,
      window:
        worstWindow === null
          ? { startMs: 0, endMs: 0 }
          : { startMs: worstWindow.startMs, endMs: worstWindow.endMs },
    };
  }

  reset(): void {
    this.general.reset();
    this.red.reset();
    this.area.reset();
    this.lastTimestampMs = null;
  }
}

/** Mean linear-light RGB to CIE 1976 UCS chromaticity (u', v'). */
function toUcs(r: number, g: number, b: number): UcsChromaticity {
  const x = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const denominator = x + 15 * y + 3 * z;

  if (denominator === 0) {
    return UCS_ORIGIN;
  }

  return { u: (4 * x) / denominator, v: (9 * y) / denominator };
}

function ucsDistance(a: UcsChromaticity, b: UcsChromaticity): number {
  return Math.hypot(a.u - b.u, a.v - b.v);
}