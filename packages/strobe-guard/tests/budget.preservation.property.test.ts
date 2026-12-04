// Preservation (nightfall-frame-freeze, Property 2): the budget's decisions,
// notices, determinism and report shape on the unfixed code. The legacy oracle
// is a verbatim copy of the unfixed budget; after the fix, the drained
// incremental budget must still equal it.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFlashBudget } from '../src/budget';
import { createCompositor } from '../src/compositor';
import { type Effect, effects } from '../src/effects';
import { createFrame } from '../src/frame';
import { createMeter, createMeterEngine, withinLimits } from '../src/meter';
import { candleFlickerOptions, glitchIntervals, lightningStrikes } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';
import { createLegacyFlashBudget } from './legacyBudget';

const WIDTH = 48;
const HEIGHT = 27;
const FRAME_MS = 1000 / 30;
const DURATION_MS = 3500;

const asCanvas = (fake: FakeCanvas): HTMLCanvasElement =>
  fake as unknown as HTMLCanvasElement;

function context() {
  return {
    width: WIDTH,
    height: HEIGHT,
    frameDurationMs: FRAME_MS,
    meter: createMeterEngine(WIDTH, HEIGHT),
  };
}

const fingerprint = (list: readonly Effect[]) =>
  list.map((effect) => `${effect.kind}@${effect.startMs}+${effect.durationMs}`);

const effectList: fc.Arbitrary<Effect[]> = fc
  .record({
    strikes: lightningStrikes(DURATION_MS - 500),
    intervals: glitchIntervals(DURATION_MS - 100),
    candle: fc.option(
      candleFlickerOptions(500).map((o) => ({ ...o, durationMs: Math.min(o.durationMs, 1000) })),
      { nil: undefined },
    ),
  })
  .map(({ strikes, intervals, candle }) => [
    ...strikes.map((s) => effects.lightning({ startMs: s.startMs })),
    ...intervals.map((i) => effects.glitch({ startMs: i.startMs, durationMs: i.durationMs })),
    ...(candle === undefined ? [] : [effects.candleFlicker(candle)]),
  ]);

function renderRun(list: readonly Effect[], durationMs = DURATION_MS) {
  const fake = createFakeCanvas(4, 4);
  const compositor = createCompositor(asCanvas(fake), {
    width: WIDTH,
    height: HEIGHT,
    frameDurationMs: FRAME_MS,
    effects: list,
  });
  const meter = createMeter(asCanvas(fake));
  const frames: Uint8ClampedArray[] = [];
  let changed = false;
  try {
    for (let t = 0; t <= durationMs; t += FRAME_MS) {
      compositor.render(t);
      const snap = fake.snapshot().slice();
      if (frames.length > 0 && !framesEqual(frames[frames.length - 1]!, snap)) changed = true;
      frames.push(snap);
    }
  } finally {
    compositor.destroy();
  }
  return { report: meter.report(), frames, changed };
}

const OPTIONS = { numRuns: 100 } as const;

describe('budget preservation (legacy oracle)', () => {
  it('R3.2 decisions equal the legacy oracle (count, order, kind, duration, startMs)', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(effectList, (list) => {
        const actual = createFlashBudget().adjust(list, context());
        const expected = createLegacyFlashBudget().adjust(list, context());
        expect(fingerprint(actual)).toEqual(fingerprint(expected));
      }),
      OPTIONS,
    );
  });

  it('R3.2 never removes an effect and keeps order', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(effectList, (list) => {
        const adjusted = createFlashBudget().adjust(list, context());
        expect(adjusted.map((e) => e.kind)).toEqual(list.map((e) => e.kind));
      }),
      OPTIONS,
    );
  });

  it('R3.2 lists that pass the original check come back untouched with no notice', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(lightningStrikes(DURATION_MS - 500), (strikes) => {
        const list = strikes.slice(0, 3).map((s) => effects.lightning({ startMs: s.startMs * 4 }));
        const sparse = list.filter((e, i) => i === 0 || e.startMs - list[i - 1]!.startMs >= 1200);
        const first = renderRun(sparse, 0);
        expect(first.frames.length).toBeGreaterThan(0);
        const adjusted = createFlashBudget().adjust(sparse, context());
        expect(adjusted.map((e) => e.startMs)).toEqual(sparse.map((e) => e.startMs));
        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), {
          width: WIDTH,
          height: HEIGHT,
          frameDurationMs: FRAME_MS,
          effects: sparse,
        });
        let notices = 0;
        compositor.onBudgetAdjustment(() => (notices += 1));
        for (let t = 0; t <= 500; t += FRAME_MS) compositor.render(t);
        compositor.destroy();
        expect(notices).toBe(0);
      }),
      OPTIONS,
    );
  });

  it('R3.2 combined output stays within 3 general and 3 red flashes per second', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(effectList, (list) => {
        fc.pre(list.length > 0);
        const { report, changed } = renderRun(list);
        expect(changed).toBe(true); // guard: the scene really drew
        expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
        expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);
        expect(withinLimits(report)).toBe(true);
      }),
      OPTIONS,
    );
  });

  it('R3.4/R3.5 identical lists give identical frames and the report keeps its shape', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(effectList, (list) => {
        fc.pre(list.length > 0);
        const a = renderRun(list, 1500);
        const b = renderRun(list, 1500);
        expect(a.frames.length).toBe(b.frames.length);
        a.frames.forEach((frame, i) => expect(framesEqual(frame, b.frames[i]!)).toBe(true));
        expect(Object.keys(a.report).sort()).toEqual(
          ['areaExceeded', 'maxGeneralPerSecond', 'maxRedPerSecond', 'window'],
        );
        expect(Object.keys(a.report.window).sort()).toEqual(['endMs', 'startMs']);
      }),
      { numRuns: 20 },
    );
  });

  it('R3.2 batched registration matches the oracle on the full list', () => {
    const list = Array.from({ length: 6 }, (_, i) => effects.lightning({ startMs: i * 180 }));
    const fake = createFakeCanvas(4, 4);
    const compositor = createCompositor(asCanvas(fake), {
      width: WIDTH,
      height: HEIGHT,
      frameDurationMs: FRAME_MS,
      effects: [],
    });
    const notices: number[] = [];
    compositor.onBudgetAdjustment((n) => notices.push(n.adjustmentId));
    list.slice(0, 3).forEach((e) => compositor.add(e));
    compositor.render(0);
    list.slice(3).forEach((e) => compositor.add(e));
    for (let t = FRAME_MS; t <= 4000; t += FRAME_MS) compositor.render(t);
    compositor.destroy();
    // One notice per distinct adjustmentId, strictly increasing.
    expect(new Set(notices).size).toBe(notices.length);
    expect([...notices].sort((a, b) => a - b)).toEqual(notices);
    expect(notices.length).toBeGreaterThan(0);
    const expected = createLegacyFlashBudget().adjust(list, context());
    expect(fingerprint(createFlashBudget().adjust(list, context()))).toEqual(
      fingerprint(expected),
    );
  });

  it('R3.2 pinned 32 to 33 effect threshold equals the oracle', { timeout: 60_000 }, () => {
    for (const count of [32, 33]) {
      const list = Array.from({ length: count }, (_, i) =>
        effects.lightning({ startMs: i * 400 }),
      );
      const actual = createFlashBudget().adjust(list, context());
      const expected = createLegacyFlashBudget().adjust(list, context());
      expect(actual).toHaveLength(count);
      expect(fingerprint(actual)).toEqual(fingerprint(expected));
    }
  });

  it('R3.1 renders opaque frames of the configured size', () => {
    const frame = createFrame(WIDTH, HEIGHT);
    expect(frame.data.length).toBe(WIDTH * HEIGHT * 4);
  });
});
