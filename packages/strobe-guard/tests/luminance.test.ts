import { describe, expect, it } from 'vitest';
import { lineariseChannel, relativeLuminance } from '../src/luminance';

describe('relativeLuminance', () => {
  it('uses the WCAG linearised sRGB coefficients', () => {
    expect(relativeLuminance(255, 255, 255)).toBeCloseTo(1, 12);
    expect(relativeLuminance(0, 0, 0)).toBe(0);
    expect(relativeLuminance(255, 0, 0)).toBeCloseTo(0.2126, 12);
    expect(relativeLuminance(0, 255, 0)).toBeCloseTo(0.7152, 12);
    expect(relativeLuminance(0, 0, 255)).toBeCloseTo(0.0722, 12);
  });
});

describe('lineariseChannel', () => {
  it('linearises 8-bit sRGB channels', () => {
    expect(lineariseChannel(0)).toBe(0);
    expect(lineariseChannel(255)).toBeCloseTo(1, 12);
    expect(lineariseChannel(10)).toBeCloseTo(10 / 255 / 12.92, 12);
  });
});
