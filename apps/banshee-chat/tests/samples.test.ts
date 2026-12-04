import { describe, expect, it } from 'vitest';
import { checkMedia } from 'strobe-guard';
import {
  generateCalmSample,
  generateOverLimitSample,
} from '../src/logic/sampleGifs';
import { isWithinFlashLimits } from '../src/logic/reports';
import { formatRateNote } from '../src/logic/rateNote';

const TIMEOUT_MS = 30_000;

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('sample GIFs', () => {
  it('generates non-empty image/gif Blobs, byte-identical across runs', async () => {
    for (const generate of [generateCalmSample, generateOverLimitSample]) {
      const a = generate();
      const b = generate();
      expect(a.type).toBe('image/gif');
      expect(a.size).toBeGreaterThan(0);
      expect(Array.from(await bytesOf(a))).toEqual(Array.from(await bytesOf(b)));
    }
  }, TIMEOUT_MS);

  it('checks the calm sample as within the flash limits', async () => {
    const result = await checkMedia(generateCalmSample());
    expect(isWithinFlashLimits(result.report)).toBe(true);
  }, TIMEOUT_MS);

  it('checks the over-limit sample, slows it, and re-checks within limits', async () => {
    const result = await checkMedia(generateOverLimitSample());
    expect(isWithinFlashLimits(result.report)).toBe(false);
    expect(result.slowedVersion).toBeDefined();

    const slowed = await checkMedia(result.slowedVersion as Blob);
    expect(isWithinFlashLimits(slowed.report)).toBe(true);

    expect(formatRateNote(result.report, slowed.report)).toBe(
      `Slowed from ${result.report.maxGeneralPerSecond} to ${slowed.report.maxGeneralPerSecond} flashes per second`,
    );
  }, TIMEOUT_MS);
});
