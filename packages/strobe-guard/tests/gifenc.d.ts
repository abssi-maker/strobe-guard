/**
 * Minimal test-only declarations for the pinned `gifenc` devDependency.
 *
 * gifenc ships JavaScript without TypeScript types. Only the encoder surface
 * used by `gifFixtures.ts` is declared here; this file is part of the test
 * suite and is never imported by production source.
 */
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
    /** GIF disposal method; -1 leaves gifenc's default. */
    readonly dispose?: number;
  }

  export interface GifEncoder {
    reset(): void;
    finish(): void;
    /** Encoded GIF bytes as a copy. */
    bytes(): Uint8Array;
    /** Encoded GIF bytes as a view over the internal buffer. */
    bytesView(): Uint8Array;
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