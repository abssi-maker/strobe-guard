/** A raw RGBA frame. Row-major, 4 bytes per pixel, 8 bits per channel. */
export interface RgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export type Canvas2dContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Allocates an opaque black frame. */
export function createFrame(width: number, height: number): RgbaFrame {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`Frame dimensions must be positive integers, got ${width}x${height}`);
  }

  const data = new Uint8ClampedArray(width * height * 4);
  for (let offset = 3; offset < data.length; offset += 4) {
    data[offset] = 255;
  }

  return { width, height, data };
}

/** Fills a frame with an opaque colour. */
export function fillFrame(frame: RgbaFrame, r: number, g: number, b: number): void {
  const { data } = frame;
  for (let offset = 0; offset < data.length; offset += 4) {
    data[offset] = r;
    data[offset + 1] = g;
    data[offset + 2] = b;
    data[offset + 3] = 255;
  }
}

/** Copies a frame into a canvas 2D context. */
export function paintFrame(context: Canvas2dContext, frame: RgbaFrame): void {
  const image = context.createImageData(frame.width, frame.height);
  image.data.set(frame.data);
  context.putImageData(image, 0, 0);
}
