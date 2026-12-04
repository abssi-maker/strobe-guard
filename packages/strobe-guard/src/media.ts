import {
  type ParsedFrame,
  type ParsedGif,
  decompressFrames,
  parseGIF,
} from 'gifuct-js';
import { type MeterReport, createMeterEngine } from './meter';

/** Stable result of a local GIF check. */
export interface MediaCheckResult {
  readonly report: MeterReport;
  /** Present only when an over-limit GIF was successfully slowed. */
  readonly slowedVersion?: Blob;
}

/** Thrown when a GIF cannot be decoded locally. */
export class MediaDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaDecodeError';
  }
}

/** Thrown when `checkMedia` receives a media type other than GIF. */
export class UnsupportedMediaTypeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedMediaTypeError';
  }
}

const GIF_MIME_TYPE = 'image/gif';

/** GIF delays are 10 ms units; zero/absent delays follow browser behaviour. */
const DEFAULT_FRAME_DURATION_MS = 100;

/** One decoded full frame, shared by both decode paths. */
interface DecodedFrame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
}

/*
 * Minimal structural WebCodecs/canvas surfaces. They keep the module
 * compilable without depending on a particular TypeScript DOM lib revision
 * and make the local-only decode path easy to exercise with test doubles.
 */
interface VideoFrameLike {
  readonly duration?: number | null;
  readonly displayWidth?: number;
  readonly displayHeight?: number;
  readonly codedWidth?: number;
  readonly codedHeight?: number;
  readonly visibleRect?: {
    readonly width: number;
    readonly height: number;
  } | null;
  close?(): void;
}

interface ImageDecodeResultLike {
  readonly image: VideoFrameLike;
  readonly complete?: boolean;
}

interface ImageTrackLike {
  readonly frameCount: number;
}

interface ImageTrackListLike {
  readonly ready?: Promise<void>;
  readonly selectedTrack?: ImageTrackLike | null;
}

interface ImageDecoderLike {
  readonly tracks: ImageTrackListLike;
  decode(options: { readonly frameIndex: number }): Promise<ImageDecodeResultLike>;
  close?(): void;
}

interface ImageDecoderInit {
  readonly data: ArrayBuffer;
  readonly type: string;
}

interface ImageDecoderConstructor {
  new (init: ImageDecoderInit): ImageDecoderLike;
  isTypeSupported?(type: string): Promise<boolean>;
}

interface DecodeContext2d {
  clearRect(x: number, y: number, width: number, height: number): void;
  drawImage(image: unknown, dx: number, dy: number): void;
  getImageData(
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): { readonly data: Uint8ClampedArray };
}

interface DecodeSurface {
  readonly width: number;
  readonly height: number;
  readonly context: DecodeContext2d;
}

interface FrameRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes a GIF locally and checks it against the WCAG 2.3.1 flash limits.
 *
 * The source file is never uploaded. ImageDecoder is preferred when it
 * reports GIF support; a failure after selection is retried exactly once
 * through the bundled gifuct-js fallback. Frames are measured with the same
 * meter engine as composited canvas output, sampled at cumulative frame-start
 * timestamps.
 */
export async function checkMedia(file: Blob): Promise<MediaCheckResult> {
  if (
    file === null ||
    typeof file !== 'object' ||
    typeof file.arrayBuffer !== 'function'
  ) {
    throw new TypeError('checkMedia requires a Blob');
  }

  const mimeType = normaliseMimeType(file.type);
  if (mimeType !== '' && mimeType !== GIF_MIME_TYPE) {
    throw new UnsupportedMediaTypeError(
      `Unsupported media type "${file.type}"; expected ${GIF_MIME_TYPE}`,
    );
  }

  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    throw new MediaDecodeError('Unable to read the GIF file');
  }

  if (bytes.byteLength === 0) {
    throw new MediaDecodeError('Cannot decode an empty GIF');
  }

  const frames = await decodeFrames(bytes);

  // A GIF's logical screen is fixed for the whole animation, so both decode
  // paths produce frames with one shared session size.
  const firstFrame = frames[0]!;
  const engine = createMeterEngine(firstFrame.width, firstFrame.height);

  let timestampMs = 0;
  for (const frame of frames) {
    engine.sample(frame.rgba, frame.width, frame.height, timestampMs);
    timestampMs += frame.durationMs;
  }

  return { report: engine.report() };
}

/** Selects ImageDecoder when GIF is supported, otherwise the fallback. */
async function decodeFrames(bytes: ArrayBuffer): Promise<readonly DecodedFrame[]> {
  const Decoder = imageDecoderConstructor();

  if (Decoder !== null && (await supportsGif(Decoder))) {
    try {
      return await decodeWithImageDecoder(Decoder, bytes);
    } catch {
      // One fallback attempt, e.g. for partial WebCodecs implementations.
    }
  }

  return decodeWithFallback(bytes);
}

function imageDecoderConstructor(): ImageDecoderConstructor | null {
  const candidate = (globalThis as { ImageDecoder?: unknown }).ImageDecoder;
  return typeof candidate === 'function'
    ? (candidate as ImageDecoderConstructor)
    : null;
}

async function supportsGif(Decoder: ImageDecoderConstructor): Promise<boolean> {
  if (typeof Decoder.isTypeSupported !== 'function') {
    // Match the design: only an explicit false rejects the path.
    return true;
  }

  try {
    return (await Decoder.isTypeSupported(GIF_MIME_TYPE)) !== false;
  } catch {
    return false;
  }
}

/**
 * WebCodecs path. ImageDecoder returns fully composited GIF frames; each is
 * copied through a local canvas so the meter sees RGBA pixels.
 */
async function decodeWithImageDecoder(
  Decoder: ImageDecoderConstructor,
  bytes: ArrayBuffer,
): Promise<readonly DecodedFrame[]> {
  let decoder: ImageDecoderLike | null = null;
  let surface: DecodeSurface | null = null;
  const frames: DecodedFrame[] = [];

  try {
    decoder = new Decoder({ data: bytes, type: GIF_MIME_TYPE });

    if (decoder.tracks.ready !== undefined) {
      await decoder.tracks.ready;
    }

    const frameCount = decoder.tracks.selectedTrack?.frameCount;
    if (!Number.isInteger(frameCount) || (frameCount ?? 0) <= 0) {
      throw new MediaDecodeError('GIF contains no decodable frames');
    }

    for (let frameIndex = 0; frameIndex < frameCount!; frameIndex += 1) {
      const result = await decoder.decode({ frameIndex });
      const videoFrame = result?.image;
      if (videoFrame === undefined || videoFrame === null) {
        throw new MediaDecodeError(`GIF frame ${frameIndex} could not be decoded`);
      }

      try {
        const dimensions = videoFrameDimensions(videoFrame);
        if (surface === null) {
          surface = createDecodeSurface(dimensions.width, dimensions.height);
        }

        surface.context.clearRect(0, 0, surface.width, surface.height);
        surface.context.drawImage(videoFrame, 0, 0);
        const image = surface.context.getImageData(0, 0, surface.width, surface.height);

        frames.push({
          rgba: new Uint8ClampedArray(image.data),
          width: surface.width,
          height: surface.height,
          durationMs: normaliseDurationMs(
            typeof videoFrame.duration === 'number'
              ? videoFrame.duration / 1000
              : null,
          ),
        });
      } finally {
        if (typeof videoFrame.close === 'function') {
          try {
            videoFrame.close();
          } catch {
            // Resource cleanup must not mask decode results.
          }
        }
      }
    }
  } catch (error) {
    if (error instanceof MediaDecodeError) {
      throw error;
    }
    throw new MediaDecodeError('ImageDecoder could not decode the GIF');
  } finally {
    if (decoder !== null && typeof decoder.close === 'function') {
      try {
        decoder.close();
      } catch {
        // Resource cleanup must not mask decode results.
      }
    }
  }

  if (frames.length === 0) {
    throw new MediaDecodeError('GIF contains no decodable frames');
  }

  return frames;
}

function videoFrameDimensions(frame: VideoFrameLike): {
  readonly width: number;
  readonly height: number;
} {
  const width = firstPositive(
    frame.displayWidth,
    frame.visibleRect?.width,
    frame.codedWidth,
  );
  const height = firstPositive(
    frame.displayHeight,
    frame.visibleRect?.height,
    frame.codedHeight,
  );

  if (width === null || height === null) {
    throw new MediaDecodeError('Decoded GIF frame has invalid dimensions');
  }

  return { width, height };
}

function firstPositive(...values: readonly (number | undefined)[]): number | null {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      return Math.floor(value);
    }
  }
  return null;
}

/** Creates a canvas for the ImageDecoder path: OffscreenCanvas, then DOM. */
function createDecodeSurface(width: number, height: number): DecodeSurface {
  const Offscreen = (globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas;
  if (typeof Offscreen === 'function') {
    try {
      const canvas = new (
        Offscreen as new (
          width: number,
          height: number,
        ) => { getContext(type: string): unknown }
      )(width, height);
      const context = canvas.getContext('2d');
      if (context !== null && context !== undefined) {
        return { width, height, context: context as DecodeContext2d };
      }
    } catch {
      // Fall through to a detached DOM canvas.
    }
  }

  const doc = (
    globalThis as {
      document?: { createElement?: (tag: string) => unknown };
    }
  ).document;

  if (doc !== undefined && typeof doc.createElement === 'function') {
    const canvas = doc.createElement('canvas') as {
      width: number;
      height: number;
      getContext(type: string): unknown;
    };
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context !== null && context !== undefined) {
      return { width, height, context: context as DecodeContext2d };
    }
  }

  throw new MediaDecodeError('GIF decoding requires a 2D canvas');
}

/**
 * Fallback path. gifuct-js is bundled at build time; patches are composited
 * into full logical-screen frames with GIF disposal methods 0-3 and binary
 * transparency. No canvas or network API is used.
 */
function decodeWithFallback(bytes: ArrayBuffer): readonly DecodedFrame[] {
  let parsed: ParsedGif;
  let patches: ParsedFrame[];

  try {
    parsed = parseGIF(bytes);
    assertGifHeader(parsed);
    patches = decompressFrames(parsed, true);
  } catch (error) {
    if (error instanceof MediaDecodeError) {
      throw error;
    }
    throw new MediaDecodeError('The file is not a decodable GIF');
  }

  if (patches.length === 0) {
    throw new MediaDecodeError('GIF contains no frames');
  }

  return compositeFallbackFrames(parsed, patches);
}

function assertGifHeader(parsed: ParsedGif): void {
  const signature = parsed?.header?.signature;
  const version = parsed?.header?.version;
  if (
    signature !== 'GIF' ||
    (version !== '87a' && version !== '89a')
  ) {
    throw new MediaDecodeError('The file is not a GIF');
  }
}

/**
 * GIF compositing: patches are drawn in order over the logical screen.
 * Disposal 0/1 leave the canvas untouched, 2 clears the frame rectangle to
 * the transparent background, and 3 restores the snapshot taken before the
 * frame was drawn. Transparent patch pixels are skipped (binary alpha), so
 * partial frames and transparency survive into the measured RGBA output.
 */
function compositeFallbackFrames(
  parsed: ParsedGif,
  patches: readonly ParsedFrame[],
): readonly DecodedFrame[] {
  const width = parsed.lsd?.width;
  const height = parsed.lsd?.height;

  if (!isPositiveInteger(width) || !isPositiveInteger(height)) {
    throw new MediaDecodeError('GIF logical screen has invalid dimensions');
  }

  // Browser-style logical screen: transparent black rather than a palette
  // background, matching how GIFs are presented on the web.
  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames: DecodedFrame[] = [];
  let previousDisposal = 1;
  let previousRect: FrameRect | null = null;
  let restoreSnapshot: Uint8ClampedArray | null = null;

  for (const patch of patches) {
    const rect = frameRect(patch, width, height);
    const disposal = normaliseDisposal(patch.disposalType);

    if (previousDisposal === 2 && previousRect !== null) {
      clearRect(canvas, width, height, previousRect);
    } else if (previousDisposal === 3 && restoreSnapshot !== null) {
      canvas.set(restoreSnapshot);
    }
    restoreSnapshot = null;

    if (disposal === 3) {
      restoreSnapshot = canvas.slice();
    }

    drawPatch(canvas, width, height, patch, rect);

    frames.push({
      rgba: canvas.slice(),
      width,
      height,
      durationMs: normaliseDurationMs(patch.delay),
    });

    previousDisposal = disposal;
    previousRect = rect;
  }

  return frames;
}

function frameRect(
  patch: ParsedFrame,
  canvasWidth: number,
  canvasHeight: number,
): FrameRect {
  const dims = patch.dims;
  if (dims === undefined || dims === null) {
    throw new MediaDecodeError('GIF frame is missing its descriptor');
  }

  const { left, top, width, height } = dims;
  if (
    !Number.isInteger(left) ||
    !Number.isInteger(top) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    left < 0 ||
    top < 0 ||
    width < 0 ||
    height < 0 ||
    left >= canvasWidth ||
    top >= canvasHeight
  ) {
    throw new MediaDecodeError('GIF frame has invalid patch dimensions');
  }

  return { left, top, width, height };
}

function normaliseDisposal(disposal: number | undefined): number {
  return disposal === 2 || disposal === 3 ? disposal : 1;
}

function drawPatch(
  canvas: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  patch: ParsedFrame,
  rect: FrameRect,
): void {
  const source = patch.patch;
  if (
    !(source instanceof Uint8ClampedArray) ||
    source.length < rect.width * rect.height * 4
  ) {
    throw new MediaDecodeError('GIF frame is missing pixel data');
  }

  for (let y = 0; y < rect.height; y += 1) {
    const destY = rect.top + y;
    if (destY >= canvasHeight) {
      break;
    }

    for (let x = 0; x < rect.width; x += 1) {
      const destX = rect.left + x;
      if (destX >= canvasWidth) {
        break;
      }

      const sourceOffset = (y * rect.width + x) * 4;
      if (source[sourceOffset + 3] === 0) {
        continue;
      }

      const targetOffset = (destY * canvasWidth + destX) * 4;
      canvas[targetOffset] = source[sourceOffset]!;
      canvas[targetOffset + 1] = source[sourceOffset + 1]!;
      canvas[targetOffset + 2] = source[sourceOffset + 2]!;
      canvas[targetOffset + 3] = 255;
    }
  }
}

function clearRect(
  canvas: Uint8ClampedArray,
  canvasWidth: number,
  canvasHeight: number,
  rect: FrameRect,
): void {
  for (let y = 0; y < rect.height; y += 1) {
    const destY = rect.top + y;
    if (destY >= canvasHeight) {
      break;
    }

    for (let x = 0; x < rect.width; x += 1) {
      const destX = rect.left + x;
      if (destX >= canvasWidth) {
        break;
      }

      const offset = (destY * canvasWidth + destX) * 4;
      canvas[offset] = 0;
      canvas[offset + 1] = 0;
      canvas[offset + 2] = 0;
      canvas[offset + 3] = 0;
    }
  }
}

function normaliseDurationMs(durationMs: number | null | undefined): number {
  return typeof durationMs === 'number' &&
    Number.isFinite(durationMs) &&
    durationMs > 0
    ? durationMs
    : DEFAULT_FRAME_DURATION_MS;
}

function normaliseMimeType(type: string | undefined): string {
  if (typeof type !== 'string') {
    return '';
  }
  return type.split(';', 1)[0]!.trim().toLowerCase();
}

function isPositiveInteger(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}