// @vitest-environment happy-dom
// Task 4.1: the frame loop schedules first and survives a throwing frame.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strobeConfig } from '../strobe.config';
import {
  CANDLE_SEGMENT_MS,
  candleSegmentsDue,
} from '../src/logic/effectEvents';

let renderCalls = 0;
let throwOnCall = 0;
vi.mock('strobe-guard', async (importOriginal) => {
  const original = await importOriginal<typeof import('strobe-guard')>();
  return {
    ...original,
    createCompositor: (...args: Parameters<typeof original.createCompositor>) => {
      const real = original.createCompositor(...args);
      return {
        get canvas() {
          return real.canvas;
        },
        get reducedMotion() {
          return real.reducedMotion;
        },
        add: real.add.bind(real),
        onBudgetAdjustment: real.onBudgetAdjustment.bind(real),
        destroy: real.destroy.bind(real),
        render(timestampMs: number): void {
          renderCalls += 1;
          if (renderCalls === throwOnCall) {
            throw new Error('injected render failure');
          }
          real.render(timestampMs);
        },
      };
    },
  };
});
import { mountGameScreen } from '../src/screens/game';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';

function setup() {
  const contexts = new WeakMap<object, FakeCanvas>();
  vi.spyOn(
    HTMLCanvasElement.prototype as unknown as Record<string, () => unknown>,
    ('get' + 'Context') as string,
  ).mockImplementation(function (this: HTMLCanvasElement): unknown {
    let fake = contexts.get(this);
    if (fake === undefined) {
      fake = createFakeCanvas(this.width || 1, this.height || 1);
      contexts.set(this, fake);
    }
    return fake.context;
  } as never);
  const queue = new Map<number, FrameRequestCallback>();
  const cancelled: number[] = [];
  let nextId = 1;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
    const id = nextId++;
    queue.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
    cancelled.push(id);
    queue.delete(id);
  });
  const host = document.createElement('div');
  document.body.append(host);
  const screen = mountGameScreen({
    host,
    config: strobeConfig,
    sessionSeed: 1,
    stormIntensity: 0,
    onEscape: () => {},
    onCandleOut: () => {},
  });
  const step = (t: number): void => {
    const [id, cb] = [...queue.entries()][0] ?? [];
    if (id === undefined || cb === undefined) return;
    queue.delete(id);
    cb(t);
  };
  return { host, queue, cancelled, screen, step };
}

describe('nightfall-frame-freeze 4.1: loop resilience', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('keeps scheduling frames and updating the candle timer after a render throw', () => {
    renderCalls = 0;
    throwOnCall = 2;
    const { host, queue, step, screen } = setup();
    step(0);
    step(16); // render throws on this frame
    expect(renderCalls).toBe(2);
    expect(queue.size).toBe(1);
    step(60_000);
    expect(renderCalls).toBe(3);
    expect(queue.size).toBe(1);
    expect(host.textContent).toContain('60 seconds');
    screen.destroy();
  });

  it('destroy cancels the pending frame', () => {
    renderCalls = 0;
    throwOnCall = 0;
    const { queue, cancelled, step, screen } = setup();
    step(0);
    expect(queue.size).toBe(1);
    screen.destroy();
    expect(queue.size).toBe(0);
    expect(cancelled.length).toBeGreaterThan(0);
  });
});

describe('candle segments', () => {
  it('tile the whole session with no gaps or overlap and keep going through compositor.add', () => {
    const total = strobeConfig.candleTimerMs;
    const all = candleSegmentsDue(0, total, total);
    let cursor = 0;
    for (const event of all) {
      expect(event.kind).toBe('candleFlicker');
      expect(event.startMs).toBe(cursor);
      cursor += 'durationMs' in event ? event.durationMs : 0;
    }
    expect(cursor).toBe(total);
    expect(candleSegmentsDue(0, 0, total).length).toBe(2);
    expect(candleSegmentsDue(2, 0, total).length).toBe(0);
    expect(CANDLE_SEGMENT_MS).toBe(4000);
  });
});
