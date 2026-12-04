import {
  type ParsedFrame,
  type ParsedGif,
  decompressFrames,
  parseGIF,
} from 'gifuct-js';
import {
  type MeterReport,
  createMeterEngine,
  withinLimits,
} from './meter';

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

/** Thrown when a verified slowed GIF cannot be produced. */
export class MediaSlowdownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaSlowdownError';
  }
}

const GIF_MIME_TYPE = 'image/gif';

/** GIF delays are 10 ms units; zero/absent delays follow browser behaviour. */
const DEFAULT_FRAME_DURATION_MS = 100;

/** WCAG 2.3.1 allows at most three general and three red flashes per second. */
const FLASH_LIMIT_PER_SECOND = 3;

/** GIF stores each frame delay as an unsigned 16-bit count of 10 ms units. */
const GIF_DELAY_UNIT_MS = 10;
const MIN_GIF_DELAY_UNITS = 1;
const MAX_GIF_DELAY_UNITS = 0xffff;
const MIN_GIF_DELAY_MS = MIN_GIF_DELAY_UNITS * GIF_DELAY_UNIT_MS;
const MAX_GIF_DELAY_MS = MAX_GIF_DELAY_UNITS * GIF_DELAY_UNIT_MS;

/** GIF block markers used by the duration rewriter. */
const GIF_HEADER_BYTES = 6;
const GIF_LOGICAL_SCREEN_BYTES = 7;
const GIF_EXTENSION_INTRODUCER = 0x21;
const GIF_IMAGE_DESCRIPTOR = 0x2c;
const GIF_TRAILER = 0x3b;
const GIF_GCE_LABEL = 0xf9;
const GIF_PLAIN_TEXT_LABEL = 0x01;
const GIF_GCE_DATA_BYTES = 4;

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
 *
 * When the report exceeds the flash limits and the area exception does not
 * apply, a verified slowed GIF is produced by extending frame durations. The
 * returned `report` always describes the source media.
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
  const report = measureFrames(frames);

  // Skip slowdown when the report already passes. `withinLimits` is the
  // shared pass rule: counters within the limits, or the area exception.
  if (withinLimits(report)) {
    return { report };
  }

  const slowedVersion = await createSlowedVersion(bytes, frames, report);
  return { report, slowedVersion };
}

/**
 * Measures decoded frames with the shared meter engine at cumulative
 * frame-start timestamps. A GIF's logical screen is fixed for the whole
 * animation, so both decode paths produce frames with one shared session
 * size.
 */
function measureFrames(frames: readonly DecodedFrame[]): MeterReport {
  const firstFrame = frames[0];
  if (firstFrame === undefined) {
    throw new MediaDecodeError('GIF contains no decodable frames');
  }

  const engine = createMeterEngine(firstFrame.width, firstFrame.height);

  let timestampMs = 0;
  for (const frame of frames) {
    engine.sample(frame.rgba, frame.width, frame.height, timestampMs);
    timestampMs += frame.durationMs;
  }

  return engine.report();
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

// ---------------------------------------------------------------------------
// Slowed version: deterministic GIF duration rewriting
// ---------------------------------------------------------------------------

type GifBlockKind =
  | 'header'
  | 'logical-screen'
  | 'table'
  | 'extension'
  | 'gce'
  | 'image'
  | 'trailer'
  | 'other';

/**
 * One contiguous byte range of the source GIF. `frameIndex` links an image
 * descriptor to its decoded frame and links the GCE that controls it. The
 * GCE delay offset is absolute within the source bytes when the GCE has the
 * standard 4-byte payload.
 */
interface GifBlock {
  readonly kind: GifBlockKind;
  readonly start: number;
  readonly end: number;
  frameIndex: number | null;
  readonly gceDelayOffset: number | null;
}

interface GifBlockLayout {
  readonly blocks: readonly GifBlock[];
  readonly frameCount: number;
  /** Decoder-normalised durations derived from each frame's GCE. */
  readonly frameDurationsMs: readonly number[];
}

interface GifExtension {
  readonly end: number;
  readonly isGce: boolean;
  readonly gceDelayOffset: number | null;
  readonly isPlainText: boolean;
}

/**
 * Produces a verified slowed GIF. The source bytes are parsed into blocks;
 * only the GCE delay fields (or a GCE inserted for a frame that has none) are
 * rewritten, so image descriptors, palettes, LZW data, frame count, order,
 * and content stay intact. Each candidate is re-decoded and re-measured with
 * the shared meter engine; the first candidate within the limits (or covered
 * by the area exception) is returned.
 *
 * The factor starts from the worst counter and doubles deterministically
 * until every frame exceeds one second, at which point no rolling window can
 * contain two transitions. The GIF's 655350 ms per-frame cap bounds the
 * search; hitting it without a verified pass throws `MediaSlowdownError`.
 */
async function createSlowedVersion(
  bytes: ArrayBuffer,
  frames: readonly DecodedFrame[],
  sourceReport: MeterReport,
): Promise<Blob> {
  const sourceBytes = new Uint8Array(bytes);
  let layout: GifBlockLayout;
  try {
    layout = parseGifBlocks(sourceBytes);
  } catch (error) {
    if (error instanceof MediaDecodeError) {
      throw new MediaSlowdownError(
        'The GIF block structure could not be parsed for slowing',
      );
    }
    throw error;
  }

  // Prefer the durations the source report was actually measured with. The
  // parsed GCE durations are the fallback when a decoder reports a different
  // frame count, so the rewrite still covers every parsed image block.
  const sourceDurations =
    layout.frameCount === frames.length
      ? frames.map((frame) => frame.durationMs)
      : layout.frameDurationsMs;

  let factor = Math.max(
    1,
    sourceReport.maxGeneralPerSecond / FLASH_LIMIT_PER_SECOND,
    sourceReport.maxRedPerSecond / FLASH_LIMIT_PER_SECOND,
  );

  for (;;) {
    const targetDurations = sourceDurations.map((durationMs) =>
      scaledDurationMs(durationMs, factor),
    );
    const candidateBytes = rewriteGifDurations(
      sourceBytes,
      layout,
      targetDurations,
    );
    const candidateBuffer = toArrayBuffer(candidateBytes);

    let candidateFrames: readonly DecodedFrame[];
    try {
      candidateFrames = await decodeFrames(candidateBuffer);
    } catch (error) {
      if (error instanceof MediaDecodeError) {
        throw new MediaSlowdownError(
          'The slowed GIF could not be decoded for verification',
        );
      }
      throw error;
    }

    const candidateReport = measureFrames(candidateFrames);

    if (isVerifiedSlowdown(frames, candidateFrames, candidateReport)) {
      return new Blob([candidateBuffer], { type: GIF_MIME_TYPE });
    }

    if (
      targetDurations.every((durationMs) => durationMs >= MAX_GIF_DELAY_MS)
    ) {
      throw new MediaSlowdownError(
        'The GIF cannot be slowed within the maximum frame duration',
      );
    }

    factor *= 2;
  }
}

/**
 * Deterministic duration curve: scale, round up to whole 10 ms units, keep at
 * least one unit, and cap at the GIF maximum. For a factor of at least one
 * the result is never shorter than the source duration.
 */
function scaledDurationMs(durationMs: number, factor: number): number {
  const scaled =
    Math.ceil((durationMs * factor) / GIF_DELAY_UNIT_MS) * GIF_DELAY_UNIT_MS;
  return Math.min(
    MAX_GIF_DELAY_MS,
    Math.max(MIN_GIF_DELAY_MS, scaled),
  );
}

/**
 * A candidate may be returned only when it passes the shared limits/area
 * rule and preserves frame count, dimensions, and non-decreasing durations
 * with at least one strictly extended duration. Content preservation follows
 * from the block-level rewrite: no image data is re-encoded.
 */
function isVerifiedSlowdown(
  sourceFrames: readonly DecodedFrame[],
  candidateFrames: readonly DecodedFrame[],
  candidateReport: MeterReport,
): boolean {
  if (!withinLimits(candidateReport)) {
    return false;
  }
  if (candidateFrames.length !== sourceFrames.length) {
    return false;
  }

  let extended = false;
  for (let index = 0; index < sourceFrames.length; index += 1) {
    const source = sourceFrames[index]!;
    const candidate = candidateFrames[index]!;

    if (
      candidate.width !== source.width ||
      candidate.height !== source.height ||
      candidate.durationMs < source.durationMs
    ) {
      return false;
    }
    if (candidate.durationMs > source.durationMs) {
      extended = true;
    }
  }

  return extended;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/**
 * Parses the GIF block structure without decoding image data. Every byte is
 * covered by exactly one block, so serialising the untouched blocks preserves
 * headers, descriptors, palettes, LZW data, and trailers byte-for-byte.
 *
 * A GCE applies to the next graphic rendering block. Non-rendering
 * extensions (comment/application) leave it pending; a plain-text extension
 * consumes it without producing a frame; an image descriptor consumes it as
 * that frame's GCE.
 */
function parseGifBlocks(bytes: Uint8Array): GifBlockLayout {
  if (bytes.length < GIF_HEADER_BYTES + GIF_LOGICAL_SCREEN_BYTES) {
    throw new MediaDecodeError('The file is not a decodable GIF');
  }
  if (bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) {
    throw new MediaDecodeError('The file is not a GIF');
  }

  const blocks: GifBlock[] = [];
  const frameDurationsMs: number[] = [];
  let frameCount = 0;

  blocks.push({
    kind: 'header',
    start: 0,
    end: GIF_HEADER_BYTES,
    frameIndex: null,
    gceDelayOffset: null,
  });

  const logicalScreenStart = GIF_HEADER_BYTES;
  const logicalScreenPacked = bytes[logicalScreenStart + 4]!;
  let cursor = logicalScreenStart + GIF_LOGICAL_SCREEN_BYTES;
  blocks.push({
    kind: 'logical-screen',
    start: logicalScreenStart,
    end: cursor,
    frameIndex: null,
    gceDelayOffset: null,
  });

  if ((logicalScreenPacked & 0x80) !== 0) {
    const tableBytes = colorTableBytes(logicalScreenPacked);
    if (cursor + tableBytes > bytes.length) {
      throw new MediaDecodeError('GIF global colour table is truncated');
    }
    blocks.push({
      kind: 'table',
      start: cursor,
      end: cursor + tableBytes,
      frameIndex: null,
      gceDelayOffset: null,
    });
    cursor += tableBytes;
  }

  let pendingGce: GifBlock | null = null;

  while (cursor < bytes.length) {
    const introducer = bytes[cursor]!;

    if (introducer === GIF_TRAILER) {
      blocks.push({
        kind: 'trailer',
        start: cursor,
        end: cursor + 1,
        frameIndex: null,
        gceDelayOffset: null,
      });
      cursor += 1;

      // Preserve any bytes after the trailer verbatim.
      if (cursor < bytes.length) {
        blocks.push({
          kind: 'other',
          start: cursor,
          end: bytes.length,
          frameIndex: null,
          gceDelayOffset: null,
        });
        cursor = bytes.length;
      }
      break;
    }

    if (introducer === GIF_EXTENSION_INTRODUCER) {
      const extension = parseGifExtension(bytes, cursor);
      const block: GifBlock = {
        kind: extension.isGce ? 'gce' : 'extension',
        start: cursor,
        end: extension.end,
        frameIndex: null,
        gceDelayOffset: extension.gceDelayOffset,
      };
      blocks.push(block);

      if (extension.isGce) {
        // A later GCE supersedes an unconsumed earlier one.
        pendingGce = block;
      } else if (extension.isPlainText) {
        pendingGce = null;
      }
      cursor = extension.end;
      continue;
    }

    if (introducer === GIF_IMAGE_DESCRIPTOR) {
      if (cursor + 10 > bytes.length) {
        throw new MediaDecodeError('GIF image descriptor is truncated');
      }

      const imagePacked = bytes[cursor + 9]!;
      let imageCursor = cursor + 10;
      if ((imagePacked & 0x80) !== 0) {
        imageCursor += colorTableBytes(imagePacked);
      }
      if (imageCursor >= bytes.length) {
        throw new MediaDecodeError('GIF image data is truncated');
      }

      // Skip the LZW minimum code size byte, then the data sub-blocks.
      const end = skipGifSubBlocks(bytes, imageCursor + 1);
      blocks.push({
        kind: 'image',
        start: cursor,
        end,
        frameIndex: frameCount,
        gceDelayOffset: null,
      });

      let durationMs = DEFAULT_FRAME_DURATION_MS;
      if (pendingGce !== null) {
        pendingGce.frameIndex = frameCount;
        if (pendingGce.gceDelayOffset !== null) {
          const low = bytes[pendingGce.gceDelayOffset]!;
          const high = bytes[pendingGce.gceDelayOffset + 1]!;
          const rawDelay = low | (high << 8);
          durationMs =
            rawDelay === 0
              ? DEFAULT_FRAME_DURATION_MS
              : rawDelay * GIF_DELAY_UNIT_MS;
        }
        pendingGce = null;
      }

      frameDurationsMs.push(durationMs);
      frameCount += 1;
      cursor = end;
      continue;
    }

    if (introducer === 0x00) {
      // Padding between blocks: preserve the byte and keep scanning.
      blocks.push({
        kind: 'other',
        start: cursor,
        end: cursor + 1,
        frameIndex: null,
        gceDelayOffset: null,
      });
      cursor += 1;
      continue;
    }

    // Unknown data: preserve the remainder verbatim rather than re-encoding.
    blocks.push({
      kind: 'other',
      start: cursor,
      end: bytes.length,
      frameIndex: null,
      gceDelayOffset: null,
    });
    cursor = bytes.length;
  }

  return { blocks, frameCount, frameDurationsMs };
}

function parseGifExtension(bytes: Uint8Array, start: number): GifExtension {
  const label = bytes[start + 1];
  if (label === undefined) {
    throw new MediaDecodeError('GIF extension is truncated');
  }

  if (label === GIF_GCE_LABEL) {
    const sizeOffset = start + 2;
    const dataStart = sizeOffset + 1;
    const terminatorOffset = dataStart + GIF_GCE_DATA_BYTES;

    if (
      bytes[sizeOffset] === GIF_GCE_DATA_BYTES &&
      terminatorOffset < bytes.length &&
      bytes[terminatorOffset] === 0x00
    ) {
      return {
        end: terminatorOffset + 1,
        isGce: true,
        // Packed byte first, then little-endian delay in 10 ms units.
        gceDelayOffset: dataStart + 1,
        isPlainText: false,
      };
    }
  }

  return {
    end: skipGifSubBlocks(bytes, start + 2),
    isGce: label === GIF_GCE_LABEL,
    gceDelayOffset: null,
    isPlainText: label === GIF_PLAIN_TEXT_LABEL,
  };
}

/** Returns the byte length of a global/local colour table. */
function colorTableBytes(packed: number): number {
  return 3 * (1 << ((packed & 0x07) + 1));
}

/** Skips a GIF data sub-block chain, returning the offset after its terminator. */
function skipGifSubBlocks(bytes: Uint8Array, offset: number): number {
  let cursor = offset;

  while (cursor < bytes.length) {
    const size = bytes[cursor]!;
    cursor += 1;
    if (size === 0) {
      return cursor;
    }

    cursor += size;
    if (cursor > bytes.length) {
      throw new MediaDecodeError('GIF data sub-block is truncated');
    }
  }

  throw new MediaDecodeError('GIF data sub-block is not terminated');
}

/**
 * Serialises the block layout with new GCE delays. Frames without a GCE get
 * one inserted immediately before their image descriptor, using the GIF
 * defaults (disposal 0, no transparency) that applied while no GCE existed.
 * All non-GCE bytes are copied verbatim.
 */
function rewriteGifDurations(
  bytes: Uint8Array,
  layout: GifBlockLayout,
  frameDurationsMs: readonly number[],
): Uint8Array {
  const framesWithGce = new Set<number>();
  for (const block of layout.blocks) {
    if (block.kind === 'gce' && block.frameIndex !== null) {
      framesWithGce.add(block.frameIndex);
    }
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  for (const block of layout.blocks) {
    if (
      block.kind === 'gce' &&
      block.frameIndex !== null &&
      block.gceDelayOffset !== null
    ) {
      const durationMs = frameDurationsMs[block.frameIndex];
      if (durationMs !== undefined) {
        const clone = bytes.slice(block.start, block.end);
        writeGceDelay(clone, block.gceDelayOffset - block.start, durationMs);
        chunks.push(clone);
        totalBytes += clone.length;
        continue;
      }
    }

    if (block.kind === 'image' && block.frameIndex !== null) {
      const durationMs = frameDurationsMs[block.frameIndex];
      if (durationMs !== undefined && !framesWithGce.has(block.frameIndex)) {
        const gce = createGce(durationMs);
        chunks.push(gce);
        totalBytes += gce.length;
      }
    }

    const original = bytes.subarray(block.start, block.end);
    chunks.push(original);
    totalBytes += original.length;
  }

  const result = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function writeGceDelay(
  gce: Uint8Array,
  delayOffset: number,
  durationMs: number,
): void {
  const units = durationUnits(durationMs);
  gce[delayOffset] = units & 0xff;
  gce[delayOffset + 1] = (units >>> 8) & 0xff;
}

/** Builds a GCE with default disposal/transparency for a frame that had none. */
function createGce(durationMs: number): Uint8Array {
  const units = durationUnits(durationMs);
  return new Uint8Array([
    GIF_EXTENSION_INTRODUCER,
    GIF_GCE_LABEL,
    GIF_GCE_DATA_BYTES,
    0x00, // disposal 0, no user input, no transparent colour
    units & 0xff,
    (units >>> 8) & 0xff,
    0x00, // transparent colour index
    0x00, // block terminator
  ]);
}

function durationUnits(durationMs: number): number {
  return Math.min(
    MAX_GIF_DELAY_UNITS,
    Math.max(
      MIN_GIF_DELAY_UNITS,
      Math.round(durationMs / GIF_DELAY_UNIT_MS),
    ),
  );
}