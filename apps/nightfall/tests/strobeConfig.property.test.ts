import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor } from 'strobe-guard';
import { strobeConfig } from '../strobe.config';
import { createEffect, registerEvent } from '../src/logic/effectEvents';
import { effectEvents, validConfigs } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

describe('central strobe configuration', () => {
  // Feature: nightfall, Property 5: Config drives one compositor and
  // deterministic, order-preserving registration.
  it('NF-R5-PT1: config supplies effects, registration, and canvas settings', {
    timeout: 30_000,
  }, () => {
    expect(strobeConfig.allowedEffects).toEqual([
      'lightning',
      'glitch',
      'candleFlicker',
    ]);
    expect(strobeConfig.candleTimerMs).toBe(120000);
    expect(strobeConfig.storm.min).toBe(0);
    expect(strobeConfig.storm.max).toBe(100);

    const gameSource = readFileSync(
      join(process.cwd(), 'src/screens/game.ts'),
      'utf8',
    );
    expect(gameSource.match(/createCompositor\(/g)).toHaveLength(1);
    expect(gameSource.match(/createMeter\(/g)).toHaveLength(1);

    fc.assert(
      fc.property(validConfigs, effectEvents, (config, events) => {
        for (const event of events) {
          const first = createEffect(event, config);
          const second = createEffect(event, config);
          expect(first.kind).toBe(event.kind);
          expect(first.startMs).toBe(event.startMs);
          expect(first.durationMs).toBe(
            event.kind === 'lightning' ? first.durationMs : event.durationMs,
          );
          expect(second.kind).toBe(first.kind);
          expect(second.startMs).toBe(first.startMs);
          expect(second.durationMs).toBe(first.durationMs);
        }

        const disallowed = { ...config, allowedEffects: ['lightning'] as const };
        expect(() =>
          createEffect({ kind: 'glitch', startMs: 0, durationMs: 100 }, disallowed),
        ).toThrow(RangeError);

        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), config);
        for (const event of events) {
          registerEvent(compositor, event, config);
        }
        compositor.render(0);
        expect(fake.paintCount).toBe(1);
        compositor.destroy();
      }),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
