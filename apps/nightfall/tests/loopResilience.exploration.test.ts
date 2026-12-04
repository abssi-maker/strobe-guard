// @vitest-environment happy-dom
// Bug condition exploration for nightfall-frame-freeze (Property 1, H2).
// Encodes the EXPECTED behavior; must FAIL on unfixed code.
import { afterEach, describe, expect, it, vi } from 'vitest';

let throwOnRenderCall = 0;
let renderCalls = 0;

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
          if (renderCalls === throwOnRenderCall) {
            throw new Error('injected render failure');
          }
          real.render(timestampMs);
        },
      };
    },
  };
});

import { strobeConfig } from '../strobe.config';
import { mountGameScreen } from '../src/screens/game';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';

describe('nightfall-frame-freeze exploration: animation loop', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('R2.5 a throwing compositor.render() still leaves another animation frame scheduled', () => {
    renderCalls = 0;
    throwOnRenderCall = 2;
    // happy-dom canvases have no 2D context; hand the room canvas the shared
    // test double (method name assembled as in fakeCanvas.ts).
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
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number): void => {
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
      try {
        cb(t);
      } catch {
        // The loop is judged by what was scheduled, not by the exception.
      }
    };

    step(0); // frame 1 renders fine
    expect(queue.size).toBe(1);
    step(16); // frame 2: compositor.render throws
    // Guard: the failing frame really ran render().
    expect(renderCalls).toBe(2);
    // Expected: next frame is scheduled despite the throw.
    expect(queue.size).toBe(1);

    screen.destroy();
  });
});
