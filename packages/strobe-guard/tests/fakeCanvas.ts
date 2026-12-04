/**
 * Deterministic canvas test double for compositor and meter tests.
 *
 * Implements the minimal HTMLCanvasElement/OffscreenCanvas surface used by the
 * core: width, height, getContext('2d'), createImageData, putImageData, and
 * getImageData. The context owns one real RGBA backing store so tests can
 * compare composited output byte-for-byte. `paintCount` counts putImageData
 * calls (compositor paints) and `readCount` counts getImageData calls (meter
 * reads), which lets tests prove one composite paint and one meter read per
 * rendered frame (R2.1, R2.2).
 *
 * Test-only: no production module imports this file.
 */

interface FakeCanvasState {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  paintCount: number;
  readCount: number;
}

function assertPositiveInteger(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer, got ${value}`);
  }
}

function createImageData(width: number, height: number): ImageData {
  assertPositiveInteger(width, 'ImageData width');
  assertPositiveInteger(height, 'ImageData height');

  return {
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
    colorSpace: 'srgb',
  };
}

/** Minimal 2D context backed by the fake canvas's real RGBA bytes. */
export class FakeCanvas2dContext {
  private readonly state: FakeCanvasState;

  constructor(state: FakeCanvasState) {
    this.state = state;
  }

  /** Number of putImageData calls, i.e. paints to the canvas. */
  get paintCount(): number {
    return this.state.paintCount;
  }

  /** Number of getImageData calls, i.e. reads from the canvas. */
  get readCount(): number {
    return this.state.readCount;
  }

  /** The live RGBA backing store. */
  get data(): Uint8ClampedArray {
    return this.state.data;
  }

  createImageData(width: number, height: number): ImageData;
  createImageData(image: ImageData): ImageData;
  createImageData(widthOrImage: number | ImageData, height?: number): ImageData {
    if (typeof widthOrImage === 'object') {
      return createImageData(widthOrImage.width, widthOrImage.height);
    }

    if (height === undefined) {
      throw new TypeError('createImageData requires both width and height');
    }

    return createImageData(widthOrImage, height);
  }

  /** Copies the canvas region into a fresh ImageData, as a real canvas does. */
  getImageData(sx: number, sy: number, sw: number, sh: number): ImageData {
    this.state.readCount += 1;

    const sourceX = Math.trunc(sx);
    const sourceY = Math.trunc(sy);
    const width = Math.trunc(sw);
    const height = Math.trunc(sh);

    if (width <= 0 || height <= 0) {
      throw new RangeError(`getImageData dimensions must be positive, got ${sw}x${sh}`);
    }

    const image = createImageData(width, height);
    const startX = Math.max(0, -sourceX);
    const startY = Math.max(0, -sourceY);
    const endX = Math.min(width, this.state.width - sourceX);
    const endY = Math.min(height, this.state.height - sourceY);

    for (let y = startY; y < endY; y += 1) {
      const sourceOffset = ((sourceY + y) * this.state.width + sourceX + startX) * 4;
      const targetOffset = (y * width + startX) * 4;
      const rowLength = (endX - startX) * 4;
      image.data.set(
        this.state.data.subarray(sourceOffset, sourceOffset + rowLength),
        targetOffset,
      );
    }

    return image;
  }

  /** Copies image pixels into the backing store, clipped to the canvas. */
  putImageData(image: ImageData, dx: number, dy: number): void {
    this.state.paintCount += 1;

    const destX = Math.trunc(dx);
    const destY = Math.trunc(dy);
    const startX = Math.max(0, -destX);
    const startY = Math.max(0, -destY);
    const endX = Math.min(image.width, this.state.width - destX);
    const endY = Math.min(image.height, this.state.height - destY);

    for (let y = startY; y < endY; y += 1) {
      const sourceOffset = (y * image.width + startX) * 4;
      const targetOffset = ((destY + y) * this.state.width + destX + startX) * 4;
      const rowLength = (endX - startX) * 4;
      this.state.data.set(
        image.data.subarray(sourceOffset, sourceOffset + rowLength),
        targetOffset,
      );
    }
  }
}

/**
 * Fake canvas. Cast to HTMLCanvasElement or OffscreenCanvas at the test
 * boundary, e.g. `fake as unknown as HTMLCanvasElement`.
 */
export class FakeCanvas {
  private readonly state: FakeCanvasState;
  readonly context: FakeCanvas2dContext;

  constructor(width: number, height: number) {
    assertPositiveInteger(width, 'Canvas width');
    assertPositiveInteger(height, 'Canvas height');

    this.state = {
      width,
      height,
      data: new Uint8ClampedArray(width * height * 4),
      paintCount: 0,
      readCount: 0,
    };
    this.context = new FakeCanvas2dContext(this.state);
  }

  get width(): number {
    return this.state.width;
  }

  set width(value: number) {
    assertPositiveInteger(value, 'Canvas width');
    if (value === this.state.width) {
      return;
    }
    this.state.width = value;
    this.state.data = new Uint8ClampedArray(value * this.state.height * 4);
  }

  get height(): number {
    return this.state.height;
  }

  set height(value: number) {
    assertPositiveInteger(value, 'Canvas height');
    if (value === this.state.height) {
      return;
    }
    this.state.height = value;
    this.state.data = new Uint8ClampedArray(this.state.width * value * 4);
  }

  /** The live RGBA backing store, for byte-for-byte frame comparisons. */
  get data(): Uint8ClampedArray {
    return this.state.data;
  }

  get paintCount(): number {
    return this.state.paintCount;
  }

  get readCount(): number {
    return this.state.readCount;
  }

  getContext(contextId: '2d'): FakeCanvas2dContext;
  getContext(contextId: string): FakeCanvas2dContext | null;
  getContext(contextId: string): FakeCanvas2dContext | null {
    return contextId === '2d' ? this.context : null;
  }

  /** Returns a copy of the current backing store. */
  snapshot(): Uint8ClampedArray {
    return new Uint8ClampedArray(this.state.data);
  }

  /** Resets paint/read counters without touching pixels. */
  resetCounts(): void {
    this.state.paintCount = 0;
    this.state.readCount = 0;
  }

  /** Alias for resetCounts. */
  resetCounters(): void {
    this.resetCounts();
  }
}

/** Creates a deterministic fake canvas with a real RGBA backing store. */
export function createFakeCanvas(width: number, height: number): FakeCanvas {
  return new FakeCanvas(width, height);
}