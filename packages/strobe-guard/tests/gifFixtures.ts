/**
 * Test-only GIF fixtures and WebCodecs doubles.
 *
 * GIFs are generated with the pinned `gifenc` devDependency from explicit
 * palette indices, so every decoded byte is known by construction: frames are
 * full-screen, opaque, use a power-of-two palette, and leave the previous
 * frame in place (disposal 1). The same known frame sequence drives the fake
 * `ImageDecoder`, which lets media tests exercise the WebCodecs path in Node
 * without a browser. The fake decoder also reports the WebCodecs surface used
 * by `src/media.ts`: `isTypeSupported`, `tracks.ready`,
 * `selectedTrack.frameCount`, `decode()` with VideoFrame-like frames carrying
 * microsecond `duration`, and `close()`.
 *
 * Nothing here is imported by production source.
 */

import { GIFEncoder } from 'gifenc';
import {
  type ReferenceFrame,
  type ReferenceSample,
  cumulativeSamples,
} from './referenceMeter';

/** An 8-bit RGB colour in a fixture palette. */
export type RgbColor = readonly [number, number, number];

/** Exact decoder-visible frame: full logical-screen RGBA plus its duration. */
export interface KnownGifFrame extends ReferenceFrame {
  /** Decoder-normalised frame duration in milliseconds. */
  readonly durationMs: number;
}

/** One generated frame: palette indices and an explicit GIF delay. */
export interface GifFrameSpec {
  /** One palette index per pixel, row-major; length must be width * height. */
  readonly indices: Uint8Array;
  /**
   * GIF delay in milliseconds. Must be 0 or a positive multiple of 10 ms.
   * A raw zero delay is normalised to 100 ms by GIF decoders, so the known
   * frame duration is reported as 100 ms.
   */
  readonly durationMs: number;
}

/** A generated GIF together with the exact frames a decoder must produce. */
export interface KnownGif {
  readonly width: number;
  readonly height: number;
  readonly palette: readonly RgbColor[];
  readonly frames: readonly KnownGifFrame[];
  /** Encoded GIF89a bytes. */
  readonly bytes: Uint8Array;
  /** The same bytes as an `image/gif` Blob for `checkMedia(file)`. */
  readonly blob: Blob;
}

/** Default palette: black, white, red, blue. Power-of-two and exact in GIF. */
export const FIXTURE_PALETTE: readonly RgbColor[] = [
  [0, 0, 0],
  [255, 255, 255],
  [255, 0, 0],
  [0, 0, 255],
];

/** GIF stores delays in 10 ms units; zero delays behave as 100 ms. */
const GIF_DELAY_UNIT_MS = 10;
const MAX_GIF_DELAY_MS = 65535 * GIF_DELAY_UNIT_MS;
const DEFAULT_GIF_DELAY_MS = 100;

/** Creates a row-major palette-index plane filled with one colour. */
export function solidIndices(
  width: number,
  height: number,
  paletteIndex: number,
): Uint8Array {
  assertPositiveInteger(width, 'Frame width');
  assertPositiveInteger(height, 'Frame height');
  if (
    !Number.isInteger(paletteIndex) ||
    paletteIndex < 0 ||
    paletteIndex > 255
  ) {
    throw new RangeError(
      `Palette index must be an integer in [0, 255], got ${paletteIndex}`,
    );
  }

  const indices = new Uint8Array(width * height);
  indices.fill(paletteIndex);
  return indices;
}

/**
 * Encodes a GIF from palette-indexed frames and returns the exact RGBA frames
 * and decoder-normalised durations alongside it. Frame content, order, and
 * duration can therefore be asserted without trusting the decoder under test.
 */
export function createKnownGif(options: {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly GifFrameSpec[];
  readonly palette?: readonly RgbColor[];
}): KnownGif {
  const { width, height } = options;
  assertPositiveInteger(width, 'GIF width');
  assertPositiveInteger(height, 'GIF height');

  if (options.frames.length === 0) {
    throw new RangeError('A GIF fixture requires at least one frame');
  }

  const palette = options.palette ?? FIXTURE_PALETTE;
  assertPalette(palette);

  const pixelCount = width * height;
  const encoder = GIFEncoder();
  const knownFrames: KnownGifFrame[] = [];

  for (const frame of options.frames) {
    if (frame.indices.length !== pixelCount) {
      throw new RangeError(
        `Frame index data must contain ${pixelCount} palette indices, got ${frame.indices.length}`,
      );
    }

    const encodedDelayMs = normaliseDelayForEncoding(frame.durationMs);

    encoder.writeFrame(frame.indices, width, height, {
      palette,
      delay: encodedDelayMs,
      repeat: 0,
      transparent: false,
      dispose: 1,
    });

    knownFrames.push({
      width,
      height,
      data: expandIndices(frame.indices, palette, width, height),
      durationMs:
        encodedDelayMs === 0 ? DEFAULT_GIF_DELAY_MS : encodedDelayMs,
    });
  }

  encoder.finish();
  const bytes = encoder.bytes();
  // Copy into a plain ArrayBuffer so the Blob does not depend on the
  // encoder's ArrayBufferLike-backed view.
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);

  return {
    width,
    height,
    palette,
    frames: knownFrames,
    bytes,
    blob: new Blob([buffer], { type: 'image/gif' }),
  };
}

/**
 * Builds reference-model samples at cumulative frame-start timestamps from a
 * known GIF, matching how `checkMedia` measures decoded frames.
 */
export function knownGifSamples(gif: KnownGif): ReferenceSample[] {
  return cumulativeSamples(
    gif.frames,
    gif.frames.map((frame) => frame.durationMs),
  );
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer, got ${value}`);
  }
}

function assertPalette(palette: readonly RgbColor[]): void {
  const size = palette.length;
  const isPowerOfTwo = size >= 2 && (size & (size - 1)) === 0;
  if (!isPowerOfTwo || size > 256) {
    throw new RangeError(
      `Fixture palette must hold a power-of-two number of colours (2-256), got ${size}`,
    );
  }

  for (const color of palette) {
    for (const channel of color) {
      if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
        throw new RangeError(
          `Fixture palette channels must be 8-bit integers, got ${channel}`,
        );
      }
    }
  }
}

function normaliseDelayForEncoding(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    throw new RangeError(
      `Frame duration must be finite and non-negative, got ${durationMs}`,
    );
  }
  if (durationMs > MAX_GIF_DELAY_MS) {
    throw new RangeError(
      `Frame duration ${durationMs} ms exceeds the GIF maximum of ${MAX_GIF_DELAY_MS} ms`,
    );
  }
  if (durationMs % GIF_DELAY_UNIT_MS !== 0) {
    throw new RangeError(
      `Frame duration ${durationMs} ms is not a multiple of ${GIF_DELAY_UNIT_MS} ms`,
    );
  }
  return durationMs;
}

/** Expands palette indices to the exact RGBA bytes GIF decoding produces. */
function expandIndices(
  indices: Uint8Array,
  palette: readonly RgbColor[],
  width: number,
  height: number,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let pixel = 0; pixel < width * height; pixel += 1) {
    const paletteIndex = indices[pixel]!;
    const color = palette[paletteIndex];
    if (color === undefined) {
      throw new RangeError(
        `Palette index ${paletteIndex} is outside the ${palette.length}-colour fixture palette`,
      );
    }

    const offset = pixel * 4;
    rgba[offset] = color[0];
    rgba[offset + 1] = color[1];
    rgba[offset + 2] = color[2];
    rgba[offset + 3] = 255;
  }

  return rgba;
}

// ---------------------------------------------------------------------------
// Fake WebCodecs surface
// ---------------------------------------------------------------------------

export interface FakeImageDecoderInit {
  readonly data: ArrayBuffer;
  readonly type: string;
}

/**
 * VideoFrame-like object returned by the fake decoder. `duration` is in
 * microseconds, matching WebCodecs; `rgba` is a fixture convenience used by
 * the fake canvas surface.
 */
export class FakeVideoFrame {
  readonly duration: number;
  readonly timestamp = 0;
  readonly displayWidth: number;
  readonly displayHeight: number;
  readonly codedWidth: number;
  readonly codedHeight: number;
  readonly visibleRect: {
    readonly width: number;
    readonly height: number;
  };
  readonly rgba: Uint8ClampedArray;
  readonly durationMs: number;
  private closeState = false;

  constructor(frame: KnownGifFrame) {
    this.duration = frame.durationMs * 1000;
    this.durationMs = frame.durationMs;
    this.displayWidth = frame.width;
    this.displayHeight = frame.height;
    this.codedWidth = frame.width;
    this.codedHeight = frame.height;
    this.visibleRect = { width: frame.width, height: frame.height };
    this.rgba = new Uint8ClampedArray(frame.data);
  }

  get closed(): boolean {
    return this.closeState;
  }

  close(): void {
    this.closeState = true;
  }
}

export interface FakeImageDecodeResult {
  readonly image: FakeVideoFrame;
  readonly complete: boolean;
}

export interface FakeImageDecoderInstance {
  readonly tracks: {
    readonly ready: Promise<void>;
    readonly selectedTrack: { readonly frameCount: number };
  };
  readonly closed: boolean;
  decode(options: {
    readonly frameIndex: number;
  }): Promise<FakeImageDecodeResult>;
  close(): void;
}

export interface FakeImageDecoderConstructor {
  new (init: FakeImageDecoderInit): FakeImageDecoderInstance;
  isTypeSupported(type: string): Promise<boolean>;
  /** Every decoder constructed by this fake, for resource-cleanup checks. */
  readonly instances: readonly FakeImageDecoderInstance[];
}

export interface FakeImageDecoderOptions {
  /** Set false to exercise the fallback selection path. */
  readonly gifSupported?: boolean;
}

/**
 * Creates a fake `ImageDecoder` constructor that replays `frames` in order.
 * It ignores the encoded bytes, so callers must pass the same known frames
 * used to build the GIF.
 */
export function createFakeImageDecoder(
  frames: readonly KnownGifFrame[],
  options: FakeImageDecoderOptions = {},
): FakeImageDecoderConstructor {
  const gifSupported = options.gifSupported ?? true;
  const instances: FakeImageDecoderInstance[] = [];

  return class FakeImageDecoder implements FakeImageDecoderInstance {
    static isTypeSupported(type: string): Promise<boolean> {
      return Promise.resolve(
        gifSupported && type.trim().toLowerCase() === 'image/gif',
      );
    }

    static get instances(): readonly FakeImageDecoderInstance[] {
      return instances;
    }

    readonly tracks: {
      readonly ready: Promise<void>;
      readonly selectedTrack: { readonly frameCount: number };
    };
    private closeState = false;

    constructor(_init: FakeImageDecoderInit) {
      this.tracks = {
        ready: Promise.resolve(),
        selectedTrack: { frameCount: frames.length },
      };
      instances.push(this);
    }

    get closed(): boolean {
      return this.closeState;
    }

    async decode(options: {
      readonly frameIndex: number;
    }): Promise<FakeImageDecodeResult> {
      if (this.closeState) {
        throw new Error('ImageDecoder is closed');
      }

      const frame = frames[options.frameIndex];
      if (frame === undefined) {
        throw new RangeError(
          `GIF frame index ${options.frameIndex} is out of range`,
        );
      }

      return { image: new FakeVideoFrame(frame), complete: true };
    }

    close(): void {
      this.closeState = true;
    }
  };
}

export interface FakeWebCodecsHarness {
  readonly Decoder: FakeImageDecoderConstructor;
  restore(): void;
}

/**
 * Installs the fake `ImageDecoder` and a minimal `OffscreenCanvas` on
 * `globalThis`, returning a restore function. The canvas surface is required
 * because `media.ts` copies decoded frames through a 2D context before
 * measuring them.
 */
export function installFakeWebCodecs(
  frames: readonly KnownGifFrame[],
  options?: FakeImageDecoderOptions,
): FakeWebCodecsHarness {
  const decoder = installFakeImageDecoder(frames, options);
  const canvas = installFakeOffscreenCanvas();

  return {
    Decoder: decoder.Decoder,
    restore(): void {
      canvas.restore();
      decoder.restore();
    },
  };
}

/** Installs only the fake `ImageDecoder`; restores the previous global. */
export function installFakeImageDecoder(
  frames: readonly KnownGifFrame[],
  options: FakeImageDecoderOptions = {},
): { readonly Decoder: FakeImageDecoderConstructor; restore(): void } {
  const Decoder = createFakeImageDecoder(frames, options);
  const scope = globalThis as { ImageDecoder?: unknown };
  const previous = scope.ImageDecoder;
  scope.ImageDecoder = Decoder;

  return {
    Decoder,
    restore(): void {
      if (previous === undefined) {
        delete scope.ImageDecoder;
      } else {
        scope.ImageDecoder = previous;
      }
    },
  };
}

interface FakeImageData {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** Minimal OffscreenCanvas double used only by the WebCodecs decode path. */
export class FakeOffscreenCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  private readonly context: FakeOffscreenCanvasContext;

  constructor(width: number, height: number) {
    assertPositiveInteger(width, 'Canvas width');
    assertPositiveInteger(height, 'Canvas height');
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
    this.context = new FakeOffscreenCanvasContext(this);
  }

  getContext(contextId: string): FakeOffscreenCanvasContext | null {
    return contextId === '2d' ? this.context : null;
  }
}

class FakeOffscreenCanvasContext {
  constructor(private readonly canvas: FakeOffscreenCanvas) {}

  clearRect(x: number, y: number, width: number, height: number): void {
    const startX = Math.max(0, Math.trunc(x));
    const startY = Math.max(0, Math.trunc(y));
    const endX = Math.min(this.canvas.width, Math.trunc(x + width));
    const endY = Math.min(this.canvas.height, Math.trunc(y + height));
    const data = this.canvas.data;

    for (let row = startY; row < endY; row += 1) {
      const from = (row * this.canvas.width + startX) * 4;
      const to = (row * this.canvas.width + endX) * 4;
      data.fill(0, from, to);
    }
  }

  drawImage(image: unknown, dx: number, dy: number): void {
    if (!(image instanceof FakeVideoFrame)) {
      throw new TypeError(
        'FakeOffscreenCanvas can only draw FakeVideoFrame images',
      );
    }
    if (image.closed) {
      throw new Error('Cannot draw a closed VideoFrame');
    }

    const destX = Math.trunc(dx);
    const destY = Math.trunc(dy);
    const source = image.rgba;
    const target = this.canvas.data;

    for (let y = 0; y < image.displayHeight; y += 1) {
      const targetY = destY + y;
      if (targetY < 0 || targetY >= this.canvas.height) {
        continue;
      }

      for (let x = 0; x < image.displayWidth; x += 1) {
        const targetX = destX + x;
        if (targetX < 0 || targetX >= this.canvas.width) {
          continue;
        }

        const sourceOffset = (y * image.displayWidth + x) * 4;
        const targetOffset = (targetY * this.canvas.width + targetX) * 4;
        target[targetOffset] = source[sourceOffset]!;
        target[targetOffset + 1] = source[sourceOffset + 1]!;
        target[targetOffset + 2] = source[sourceOffset + 2]!;
        target[targetOffset + 3] = source[sourceOffset + 3]!;
      }
    }
  }

  getImageData(
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): FakeImageData {
    const width = Math.trunc(sw);
    const height = Math.trunc(sh);
    if (width <= 0 || height <= 0) {
      throw new RangeError(
        `getImageData dimensions must be positive, got ${sw}x${sh}`,
      );
    }

    const sourceX = Math.trunc(sx);
    const sourceY = Math.trunc(sy);
    const data = new Uint8ClampedArray(width * height * 4);

    for (let y = 0; y < height; y += 1) {
      const canvasY = sourceY + y;
      if (canvasY < 0 || canvasY >= this.canvas.height) {
        continue;
      }

      for (let x = 0; x < width; x += 1) {
        const canvasX = sourceX + x;
        if (canvasX < 0 || canvasX >= this.canvas.width) {
          continue;
        }

        const sourceOffset = (canvasY * this.canvas.width + canvasX) * 4;
        const targetOffset = (y * width + x) * 4;
        data[targetOffset] = this.canvas.data[sourceOffset]!;
        data[targetOffset + 1] = this.canvas.data[sourceOffset + 1]!;
        data[targetOffset + 2] = this.canvas.data[sourceOffset + 2]!;
        data[targetOffset + 3] = this.canvas.data[sourceOffset + 3]!;
      }
    }

    return { data, width, height };
  }
}

/** Installs the fake OffscreenCanvas used by the fake WebCodecs harness. */
export function installFakeOffscreenCanvas(): { restore(): void } {
  const scope = globalThis as { OffscreenCanvas?: unknown };
  const previous = scope.OffscreenCanvas;
  scope.OffscreenCanvas = FakeOffscreenCanvas;

  return {
    restore(): void {
      if (previous === undefined) {
        delete scope.OffscreenCanvas;
      } else {
        scope.OffscreenCanvas = previous;
      }
    },
  };
}