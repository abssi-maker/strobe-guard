import { type RgbaFrame } from './frame';
import {
  GENERAL_FLASH_DARKER_THRESHOLD,
  GENERAL_FLASH_MIN_CHANGE,
  meanRelativeLuminance,
} from './luminance';

export interface FlashMeterOptions {
  /** Rolling window length in milliseconds. WCAG 2.3.1 uses one second. */
  windowMs?: number;
  /** Minimum relative-luminance change for a transition to be significant. */
  minLuminanceChange?: number;
  /** A general flash requires the darker image to be below this luminance. */
  darkerImageThreshold?: number;
}

/** Inclusive rolling-window bounds in milliseconds. */
export interface FlashWindow {
  readonly startMs: number;
  readonly endMs: number;
}

interface PendingTransition {
  direction: 1 | -1;
  fromLuminance: number;
  toLuminance: number;
}

/**
 * Samples a canvas once per frame and counts WCAG 2.3.1 general flashes.
 *
 * A general flash is a pair of opposite changes in relative luminance of at
 * least 0.10 where the darker image is below 0.80. Pairs are non-overlapping:
 * each significant transition is used in at most one pair.
 *
 * The meter reports the most flashes found in any rolling one-second window.
 */
export class FlashMeter {
  readonly windowMs: number;
  readonly minLuminanceChange: number;
  readonly darkerImageThreshold: number;

  private lastExtremum: number | null = null;
  private lastDirection: 1 | -1 | 0 = 0;
  private pending: PendingTransition | null = null;
  private flashTimes: number[] = [];
  /** Every general-flash timestamp since reset, for internal budgeting. */
  private allFlashTimes: number[] = [];
  private maxFlashes = 0;
  private maxWindow: FlashWindow | null = null;
  private lastCount = 0;

  constructor(options: FlashMeterOptions = {}) {
    this.windowMs = options.windowMs ?? 1000;
    this.minLuminanceChange = options.minLuminanceChange ?? GENERAL_FLASH_MIN_CHANGE;
    this.darkerImageThreshold = options.darkerImageThreshold ?? GENERAL_FLASH_DARKER_THRESHOLD;
  }

  /** Samples the current canvas contents. Call once per rendered frame. */
  sampleCanvas(canvas: HTMLCanvasElement, timestampMs: number): number;
  sampleCanvas(canvas: OffscreenCanvas, timestampMs: number): number;
  sampleCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, timestampMs: number): number {
    const context = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;

    if (context === null) {
      throw new Error('FlashMeter requires a 2D canvas context.');
    }

    const { width, height } = canvas;
    const image = context.getImageData(0, 0, width, height);
    return this.sampleRgba(image.data, width, height, timestampMs);
  }

  /** Samples a raw RGBA frame. Call once per rendered frame. */
  sampleFrame(frame: RgbaFrame, timestampMs: number): number {
    return this.sampleRgba(frame.data, frame.width, frame.height, timestampMs);
  }

  /** Samples raw RGBA pixels and returns the flashes in the current window. */
  sampleRgba(
    data: Uint8ClampedArray,
    width: number,
    height: number,
    timestampMs: number,
  ): number {
    return this.sampleLuminance(meanRelativeLuminance(data, width, height), timestampMs);
  }

  /**
   * Feeds one already-computed relative luminance sample.
   * Returns the number of general flashes in the trailing one-second window.
   */
  sampleLuminance(luminance: number, timestampMs: number): number {
    this.trackTransition(luminance, timestampMs);

    const cutoff = timestampMs - this.windowMs;
    while (this.flashTimes.length > 0 && this.flashTimes[0]! < cutoff) {
      this.flashTimes.shift();
    }

    this.lastCount = this.flashTimes.length;
    if (this.maxWindow === null) {
      // The first sample establishes the initial window even before any
      // flash exists, so a report always has a window once sampling starts.
      this.maxWindow = {
        startMs: timestampMs,
        endMs: timestampMs + this.windowMs,
      };
    }
    if (this.lastCount > this.maxFlashes) {
      this.maxFlashes = this.lastCount;
      // Strict improvement only: later windows tied at the same maximum do
      // not replace the earliest-occurring worst window.
      this.maxWindow = {
        startMs: timestampMs - this.windowMs,
        endMs: timestampMs,
      };
    }

    return this.lastCount;
  }

  /** Most general flashes found in any rolling one-second window so far. */
  get maxFlashesInAnyWindow(): number {
    return this.maxFlashes;
  }

  /**
   * Every general-flash timestamp observed since the last reset, in sample
   * order. Internal: used by the shared flash budget to place effects. Not
   * part of the package entry point.
   *
   * @internal
   */
  get flashTimestamps(): readonly number[] {
    return this.allFlashTimes;
  }

  /** General flashes in the trailing one-second window at the last sample. */
  get flashesInCurrentWindow(): number {
    return this.lastCount;
  }

  /**
   * Earliest rolling one-second window that attained the maximum general-flash
   * count. Returns null until the first sample.
   */
  get worstWindow(): FlashWindow | null {
    if (this.maxWindow === null) {
      return null;
    }
    return { startMs: this.maxWindow.startMs, endMs: this.maxWindow.endMs };
  }

  reset(): void {
    this.lastExtremum = null;
    this.lastDirection = 0;
    this.pending = null;
    this.flashTimes = [];
    this.allFlashTimes = [];
    this.maxFlashes = 0;
    this.maxWindow = null;
    this.lastCount = 0;
  }

  private trackTransition(luminance: number, timestampMs: number): void {
    if (this.lastExtremum === null) {
      this.lastExtremum = luminance;
      return;
    }

    const delta = luminance - this.lastExtremum;
    if (Math.abs(delta) < this.minLuminanceChange) {
      // Sub-threshold wiggles do not create transitions and do not move the
      // extremum, so a slow drift still accumulates against the last extremum.
      return;
    }

    const direction: 1 | -1 = delta > 0 ? 1 : -1;

    if (direction === this.lastDirection) {
      // Same-direction run: extend the current extremum and any pending
      // transition that is still waiting for its opposite change.
      this.lastExtremum = luminance;
      if (this.pending !== null) {
        this.pending.toLuminance = luminance;
      }
      return;
    }

    const fromLuminance = this.lastExtremum;
    this.lastExtremum = luminance;
    this.lastDirection = direction;

    if (this.pending === null) {
      this.pending = { direction, fromLuminance, toLuminance: luminance };
      return;
    }

    // Opposite change: the two transitions form one general-flash candidate.
    const darker = Math.min(this.pending.fromLuminance, this.pending.toLuminance, luminance);
    if (darker < this.darkerImageThreshold) {
      this.flashTimes.push(timestampMs);
      this.allFlashTimes.push(timestampMs);
    }

    // Pairs do not overlap; both transitions are consumed.
    this.pending = null;
  }
}
