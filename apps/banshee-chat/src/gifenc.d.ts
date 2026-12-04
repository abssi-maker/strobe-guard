/** Minimal local types for the untyped `gifenc` package. */
declare module 'gifenc' {
  export interface GifEncoderFrameOptions {
    readonly transparent?: boolean;
    readonly transparentIndex?: number;
    /** Frame delay in milliseconds; encoded in GIF's 10 ms units. */
    readonly delay?: number;
    readonly palette?: readonly (readonly [number, number, number])[];
    /** -1 = once, 0 = forever, >0 = repeat count. */
    readonly repeat?: number;
    readonly colorDepth?: number;
    readonly dispose?: number;
  }
  export interface GifEncoder {
    finish(): void;
    /** Encoded GIF bytes as a copy. */
    bytes(): Uint8Array;
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: GifEncoderFrameOptions,
    ): void;
  }
  export function GIFEncoder(options?: {
    readonly initialCapacity?: number;
    readonly auto?: boolean;
  }): GifEncoder;
}
