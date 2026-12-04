import { describe, expect, it } from 'vitest';
import { FlashMeter } from '../src/flashMeter';

const WIDTH = 8;
const HEIGHT = 8;

function solidFrame(r: number, g: number, b: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let pixel = 0; pixel < WIDTH * HEIGHT; pixel += 1) {
    const offset = pixel * 4;
    data[offset] = r;
    data[offset + 1] = g;
    data[offset + 2] = b;
    data[offset + 3] = 255;
  }
  return data;
}

describe('FlashMeter', () => {
  it('counts a known synthetic frame sequence exactly', () => {
    const meter = new FlashMeter();
    const black = solidFrame(0, 0, 0);
    const white = solidFrame(255, 255, 255);

    // Three dark -> light -> dark pulses. Each pulse is one general flash.
    const sequence = [
      { timeMs: 0, frame: black },
      { timeMs: 100, frame: white },
      { timeMs: 200, frame: black },
      { timeMs: 300, frame: white },
      { timeMs: 400, frame: black },
      { timeMs: 500, frame: white },
      { timeMs: 600, frame: black },
    ];

    const counts = sequence.map(({ timeMs, frame }) =>
      meter.sampleRgba(frame, WIDTH, HEIGHT, timeMs),
    );

    expect(counts).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(meter.maxFlashesInAnyWindow).toBe(3);
  });

  it('reports the most general flashes in any rolling one-second window', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);

    // One flash every 400 ms. Five flashes overall, but only three fit in
    // any one-second window.
    for (const flashTime of [200, 600, 1000, 1400, 1800]) {
      meter.sampleLuminance(1, flashTime - 100);
      meter.sampleLuminance(0, flashTime);
    }

    expect(meter.maxFlashesInAnyWindow).toBe(3);
  });

  it('reports four flashes when four occur inside one second', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);

    for (const flashTime of [150, 300, 450, 600]) {
      meter.sampleLuminance(1, flashTime - 75);
      meter.sampleLuminance(0, flashTime);
    }

    expect(meter.maxFlashesInAnyWindow).toBe(4);
  });

  it('ignores changes smaller than 10% of relative luminance', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0.1, 0);
    meter.sampleLuminance(0.19, 100);
    meter.sampleLuminance(0.1, 200);

    expect(meter.maxFlashesInAnyWindow).toBe(0);
  });

  it('ignores pairs whose darker image is not below 0.80', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0.8, 0);
    meter.sampleLuminance(0.95, 100);
    meter.sampleLuminance(0.8, 200);

    expect(meter.maxFlashesInAnyWindow).toBe(0);
  });

  it('counts a pair whose darker image is below 0.80', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0.79, 0);
    meter.sampleLuminance(0.95, 100);
    meter.sampleLuminance(0.79, 200);

    expect(meter.maxFlashesInAnyWindow).toBe(1);
  });

  it('does not count a single sustained change as a flash', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0.1, 0);
    meter.sampleLuminance(0.5, 100);
    meter.sampleLuminance(0.9, 200);

    expect(meter.maxFlashesInAnyWindow).toBe(0);
  });
});
