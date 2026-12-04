// @vitest-environment happy-dom
// Preservation (nightfall-frame-freeze, Property 2, R3.6): candle-out and
// destroy() cancel the animation frame, leave nothing scheduled, and navigate
// to the matching result callback exactly once. Must PASS on unfixed code and
// stay green after the fix.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { mountGameScreen } from '../src/screens/game';
import { type SessionResult } from '../src/screens/sessionResult';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';

function setup(candleTimerMs: number) {
  const contexts = new WeakMap<object, FakeCanvas>();
  const provide = function (this: HTMLCanvasElement): unknown {
    let fake = contexts.get(this);
    if (fake === undefined) {
      fake = createFakeCanvas(this.width || 1, this.height || 1);
      contexts.set(this, fake);
    }
    return fake.context;
  };
  vi.spyOn(
    HTMLCanvasElement.prototype as unknown as Record<string, () => unknown>,
    ('get' + 'Context') as string,
  ).mockImplementation(provide as never);

  const queue = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  const cancelled: number[] = [];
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
  const results: { kind: 'escape' | 'candleOut'; result: SessionResult }[] = [];
  const screen = mountGameScreen({
    host,
    config: { ...strobeConfig, candleTimerMs },
    sessionSeed: 1,
    stormIntensity: 0,
    onEscape: (result) => results.push({ kind: 'escape', result }),
    onCandleOut: (result) => results.push({ kind: 'candleOut', result }),
  });
  const step = (t: number): void => {
    const [id, cb] = [...queue.entries()][0] ?? [];
    if (id === undefined || cb === undefined) return;
    queue.delete(id);
    cb(t);
  };
  return { host, queue, cancelled, results, screen, step };
}

describe('nightfall-frame-freeze preservation: teardown and routing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('R3.6 candle-out navigates once, schedules no further frame and tears the room down', () => {
    const { host, queue, results, screen, step } = setup(100);
    step(0);
    expect(results).toHaveLength(0);
    expect(queue.size).toBe(1);
    step(50);
    step(500); // past the 100 ms candle
    expect(results.map((entry) => entry.kind)).toEqual(['candleOut']);
    expect(results[0]!.result.outcome).toBe('candleOut');
    expect(queue.size).toBe(0);
    expect(host.isConnected).toBe(true); // DOM removal belongs to the caller
    screen.destroy(); // idempotent after the session ended
    expect(results).toHaveLength(1);
  });

  it('R3.6 destroy() cancels the pending frame and does not navigate', () => {
    const { host, queue, cancelled, results, screen, step } = setup(120000);
    step(0);
    expect(queue.size).toBe(1);
    const pending = [...queue.keys()][0]!;
    screen.destroy();
    expect(cancelled).toContain(pending);
    expect(queue.size).toBe(0);
    expect(results).toHaveLength(0);
    expect(host.querySelector('canvas')).toBeNull();
    screen.destroy();
    expect(cancelled.filter((id) => id === pending)).toHaveLength(1);
  });
});
