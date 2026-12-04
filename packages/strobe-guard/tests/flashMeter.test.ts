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
describe('FlashMeter worst window', () => {
  it('R3.5: has no window before the first sample', () => {
    const meter = new FlashMeter();

    expect(meter.worstWindow).toBeNull();
  });

  it('R3.5: initialises the first window on the first sample', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 500);

    expect(meter.worstWindow).toEqual({ startMs: 500, endMs: 1500 });
  });

  it('R3.5: keeps the initial window while the maximum stays zero', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);
    meter.sampleLuminance(0, 2000);

    expect(meter.maxFlashesInAnyWindow).toBe(0);
    expect(meter.worstWindow).toEqual({ startMs: 0, endMs: 1000 });
  });

  it('R3.2/R3.5: moves the window when a new maximum is reached', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);
    meter.sampleLuminance(1, 100);
    meter.sampleLuminance(0, 200); // one general flash at 200 ms

    expect(meter.maxFlashesInAnyWindow).toBe(1);
    expect(meter.worstWindow).toEqual({ startMs: -800, endMs: 200 });
  });

  it('R3.5: keeps the earliest window when a later window ties the maximum', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);
    meter.sampleLuminance(1, 100);
    meter.sampleLuminance(0, 200); // flash at 200 ms: max 1, window [-800, 200]

    // Let the first flash age out of the rolling window, then create a
    // second one-flash window that only ties the maximum.
    meter.sampleLuminance(0, 1201);
    meter.sampleLuminance(1, 1300);
    meter.sampleLuminance(0, 1400); // flash at 1400 ms: still max 1

    expect(meter.flashesInCurrentWindow).toBe(1);
    expect(meter.maxFlashesInAnyWindow).toBe(1);
    expect(meter.worstWindow).toEqual({ startMs: -800, endMs: 200 });
  });

  it('R3.5: replaces the window when a later window exceeds the maximum', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);
    meter.sampleLuminance(1, 100);
    meter.sampleLuminance(0, 200); // flash at 200 ms
    meter.sampleLuminance(0, 1201);
    meter.sampleLuminance(1, 1300);
    meter.sampleLuminance(0, 1400); // flash at 1400 ms: ties max 1
    meter.sampleLuminance(1, 1500);
    meter.sampleLuminance(0, 1600); // flash at 1600 ms: two in [600, 1600]

    expect(meter.maxFlashesInAnyWindow).toBe(2);
    expect(meter.worstWindow).toEqual({ startMs: 600, endMs: 1600 });
  });

  it('R3.6: reset restores the window state', () => {
    const meter = new FlashMeter();
    meter.sampleLuminance(0, 0);
    meter.sampleLuminance(1, 100);
    meter.sampleLuminance(0, 200);
    expect(meter.worstWindow).not.toBeNull();

    meter.reset();

    expect(meter.worstWindow).toBeNull();
    expect(meter.maxFlashesInAnyWindow).toBe(0);

    meter.sampleLuminance(0, 50);
    expect(meter.worstWindow).toEqual({ startMs: 50, endMs: 1050 });
  });
});
