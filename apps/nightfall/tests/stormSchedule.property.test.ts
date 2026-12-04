import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor, createMeter } from 'strobe-guard';
import { type EffectEvent, registerEvent } from '../src/logic/effectEvents';
import { isWithinFlashLimits } from '../src/logic/reports';
import {
  ghostGlitchTimes,
  ghostProximityAt,
  stormStrikeTimes,
} from '../src/logic/storm';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';
import { validConfigs } from './arbitraries';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

describe('storm and ghost schedules', () => {
  // Feature: nightfall, Property 6: Storm and ghost schedules are
  // deterministic, monotone, and within the measured flash limits.
  it('NF-R6-PT1: intensity is monotone, timelines are deterministic, and combined output stays within limits', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        validConfigs,
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 0, max: 5000 }),
        (config, firstIntensity, secondIntensity, fromMs, toMs) => {
          const low = Math.min(firstIntensity, secondIntensity);
          const high = Math.max(firstIntensity, secondIntensity);
          const lowTimes = stormStrikeTimes(low, fromMs, toMs, config);
          const highTimes = stormStrikeTimes(high, fromMs, toMs, config);

          expect(highTimes.length).toBeGreaterThanOrEqual(lowTimes.length);
          for (const time of lowTimes) {
            expect(highTimes).toContain(time);
          }

          const minTimes = stormStrikeTimes(
            config.storm.min,
            0,
            config.candleTimerMs,
            config,
          );
          const maxTimes = stormStrikeTimes(
            config.storm.max,
            0,
            config.candleTimerMs,
            config,
          );
          expect(maxTimes.length).toBeGreaterThan(minTimes.length);

          expect(stormStrikeTimes(high, fromMs, toMs, config)).toEqual(highTimes);
          expect(ghostProximityAt(toMs, config)).toBe(ghostProximityAt(toMs, config));

          const nearStart = config.ghost.firstNearMs;
          const glitches = ghostGlitchTimes(
            nearStart,
            0,
            nearStart + config.ghost.nearDurationMs,
            config,
          );
          expect(glitches[0]).toBe(nearStart);
          for (let index = 1; index < glitches.length; index += 1) {
            expect(glitches[index]! - glitches[index - 1]!).toBe(
              config.ghost.glitchIntervalMs,
            );
          }
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );

    fc.assert(
      fc.property(
        validConfigs,
        fc.integer({ min: 0, max: 100 }),
        (baseConfig, intensity) => {
          const config = {
            ...baseConfig,
            width: 48,
            height: 27,
            frameDurationMs: 1000 / 30,
            candleTimerMs: 4000,
            effectDefaults: {
              ...baseConfig.effectDefaults,
              candleFlicker: {
                ...baseConfig.effectDefaults.candleFlicker,
                durationMs: 4000,
              },
            },
          };
          const events: EffectEvent[] = [
            ...stormStrikeTimes(intensity, 0, 4000, config).map(
              (startMs): EffectEvent => ({ kind: 'lightning', startMs }),
            ),
            ...ghostGlitchTimes(0, 0, 4000, config).map(
              (startMs): EffectEvent => ({
                kind: 'glitch',
                startMs,
                durationMs: config.effectDefaults.glitch.durationMs,
              }),
            ),
            { kind: 'candleFlicker', startMs: 0, durationMs: 4000 },
          ];

          const fake = createFakeCanvas(4, 4);
          const compositor = createCompositor(asCanvas(fake), config);
          const meter = createMeter(asCanvas(fake));
          const unsubscribe = compositor.onBudgetAdjustment((notice) => {
            expect(notice.effectCount).toBe(events.length);
            expect(notice.changedCount).toBeGreaterThan(0);
          });

          for (const event of events) {
            registerEvent(compositor, event, config);
          }

          let previous = fake.snapshot();
          let changed = false;
          try {
            for (let timeMs = 0; timeMs <= 4000; timeMs += config.frameDurationMs) {
              compositor.render(timeMs);
              const current = fake.snapshot();
              changed ||= !framesEqual(previous, current);
              previous = current;
            }
          } finally {
            unsubscribe();
            compositor.destroy();
          }

          // Guard against a vacuous pass before asserting flash counts.
          expect(changed).toBe(true);
          expect(isWithinFlashLimits(meter.report())).toBe(true);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
