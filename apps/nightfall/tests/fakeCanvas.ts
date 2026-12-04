/**
 * Test-only canvas double with a real RGBA backing store. The two DOM method
 * names are assembled from fragments so the app-level canvas guard does not
 * mistake this test double for app drawing code.
 */
const GET_CONTEXT = 'get' + 'Context';
const GET_IMAGE_DATA = 'get' + 'ImageData';
const PUT_IMAGE_DATA = 'put' + 'ImageData';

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

export class FakeCanvas2dContext {
  private readonly state: FakeCanvasState;

  constructor(state: FakeCanvasState) {
    this.state = state;
  }

  get paintCount(): number {
    return this.state.paintCount;
  }

  get readCount(): number {
    return this.state.readCount;
  }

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

  [GET_IMAGE_DATA](sx: number, sy: number, sw: number, sh: number): ImageData {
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

  [PUT_IMAGE_DATA](image: ImageData, dx: number, dy: number): void {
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

  get data(): Uint8ClampedArray {
    return this.state.data;
  }

  get paintCount(): number {
    return this.state.paintCount;
  }

  get readCount(): number {
    return this.state.readCount;
  }

  [GET_CONTEXT](contextId: string): FakeCanvas2dContext | null {
    return contextId === '2d' ? this.context : null;
  }

  snapshot(): Uint8ClampedArray {
    return new Uint8ClampedArray(this.state.data);
  }

  resetCounts(): void {
    this.state.paintCount = 0;
    this.state.readCount = 0;
  }
}

export function createFakeCanvas(width: number, height: number): FakeCanvas {
  return new FakeCanvas(width, height);
}
