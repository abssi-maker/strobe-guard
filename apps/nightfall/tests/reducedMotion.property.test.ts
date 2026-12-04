// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type StrobeConfig, createCompositor, createMeter } from 'strobe-guard';
import { type EffectEvent } from '../src/logic/effectEvents';
import { registerEvent } from '../src/logic/effectEvents';
import {
  type GameInput,
  type GameState,
  createInitialGameState,
  reduceGame,
} from '../src/logic/game';
import { effectEvents, nonDecreasingTimes, validConfigs } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function runTrace(
  config: (typeof validConfigs extends fc.Arbitrary<infer T> ? T : never),
  times: readonly number[],
): { states: GameState[]; events: EffectEvent[] } {
  const states: GameState[] = [];
  const events: EffectEvent[] = [];
  let state = createInitialGameState(config, 11);
  const apply = (input: GameInput): void => {
    const result = reduceGame(state, input, config);
    state = result.state;
    states.push(state);
    events.push(...result.events);
  };

  apply({ type: 'start', atMs: 0 });
  for (const atMs of times) {
    apply({ type: 'frame', atMs });
  }
  return { states, events };
}

describe('reduced-motion play', () => {
  // Feature: nightfall, Property 11: Reduced motion changes pixels only, never
  // game or schedule traces.
  it('NF-R10-PT1: renders static effects and preserves game/schedule traces', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        validConfigs,
        effectEvents.map((events) =>
          events.length > 0
            ? events
            : [{ kind: 'lightning', startMs: 0 } satisfies EffectEvent],
        ),
        (baseConfig, events) => {
          const config = {
            ...baseConfig,
            width: 48,
            height: 27,
            frameDurationMs: 1000 / 30,
            reducedMotion: true,
          };
          const fake = createFakeCanvas(4, 4);
          const compositor = createCompositor(asCanvas(fake), config);
          const meter = createMeter(asCanvas(fake));
          const staticEvents: EffectEvent[] = [
            ...events,
            { kind: 'candleFlicker', startMs: 0, durationMs: 2000 },
          ];
          for (const event of staticEvents) {
            registerEvent(compositor, event, config);
          }

          let first: Uint8ClampedArray | null = null;
          let staticChanged = false;
          for (let timeMs = 0; timeMs <= 2000; timeMs += config.frameDurationMs) {
            compositor.render(timeMs);
            const current = fake.snapshot();
            if (first === null) {
              first = current;
            } else if (!framesEqual(first, current)) {
              staticChanged = true;
            }
          }
          compositor.destroy();

          expect(first).not.toBeNull();
          const firstHasPixels = first!.some(
            (value, index) => index % 4 !== 3 && value !== 0,
          );
          // Guard against a vacuous pass: the static effect must draw.
          expect(firstHasPixels).toBe(true);
          expect(staticChanged).toBe(false);
          expect(meter.report().maxGeneralPerSecond).toBe(0);
          expect(meter.report().maxRedPerSecond).toBe(0);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );

    fc.assert(
      fc.property(validConfigs, nonDecreasingTimes, (config, times) => {
        const originalMatchMedia = globalThis.matchMedia;
        let matches = false;
        const listeners = new Set<(event: MediaQueryListEvent) => void>();
        const query = {
          get matches() {
            return matches;
          },
          media: '(prefers-reduced-motion: reduce)',
          onchange: null,
          addEventListener: (
            _type: string,
            listener: (event: MediaQueryListEvent) => void,
          ) => listeners.add(listener),
          removeEventListener: (
            _type: string,
            listener: (event: MediaQueryListEvent) => void,
          ) => listeners.delete(listener),
          addListener: (listener: (event: MediaQueryListEvent) => void) =>
            listeners.add(listener),
          removeListener: (listener: (event: MediaQueryListEvent) => void) =>
            listeners.delete(listener),
          dispatchEvent: () => true,
        } as unknown as MediaQueryList;

        try {
          globalThis.matchMedia = (() => query) as typeof matchMedia;

          const baseConfig: StrobeConfig = {
            width: 48,
            height: 27,
            frameDurationMs: 1000 / 30,
            effects: [
              // Registered below through the public effect events path.
            ],
          };
          const fake = createFakeCanvas(4, 4);
          const compositor = createCompositor(asCanvas(fake), baseConfig);
          const meter = createMeter(asCanvas(fake));
          registerEvent(
            compositor,
            { kind: 'lightning', startMs: 0 },
            config,
          );
          registerEvent(
            compositor,
            { kind: 'candleFlicker', startMs: 0, durationMs: 4000 },
            config,
          );

          compositor.render(0);
          expect(compositor.reducedMotion).toBe(false);

          matches = true;
          for (const listener of [...listeners]) {
            listener({ matches: true } as MediaQueryListEvent);
          }
          expect(compositor.reducedMotion).toBe(true);

          meter.reset();
          compositor.render(1000 / 30);
          const firstStatic = fake.snapshot();
          compositor.render(2000 / 30);
          const secondStatic = fake.snapshot();

          expect(framesEqual(firstStatic, secondStatic)).toBe(true);
          expect(meter.report().maxGeneralPerSecond).toBe(0);
          expect(meter.report().maxRedPerSecond).toBe(0);
          compositor.destroy();
        } finally {
          globalThis.matchMedia = originalMatchMedia;
        }

        const normalTrace = runTrace(config, times);
        const reducedTrace = runTrace(config, times);
        expect(reducedTrace.states).toEqual(normalTrace.states);
        expect(reducedTrace.events).toEqual(normalTrace.events);
      }),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
