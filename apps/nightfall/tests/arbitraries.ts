import fc from 'fast-check';
import { type MeterReport } from 'strobe-guard';
import { type EffectEvent } from '../src/logic/effectEvents';
import { type NightfallConfig, strobeConfig } from '../strobe.config';

export interface ObjectActivation {
  readonly objectId: string;
  readonly atMs: number;
}

export interface NoticeSample {
  readonly adjustmentId: number;
  readonly effectCount: number;
  readonly changedCount: number;
}

const OBJECT_IDS = ['clock', 'portrait', 'cabinet', 'mirror', 'bookshelf', 'chest'] as const;

export const objectId = fc.constantFrom(...OBJECT_IDS);

export const objectActivations = fc.array(
  fc.record({
    objectId,
    atMs: fc.integer({ min: 0, max: 120000 }),
  }),
  { maxLength: 30 },
);

export const nonDecreasingTimes = fc
  .array(fc.integer({ min: 0, max: 130000 }), { maxLength: 60 })
  .map((times) => [...times].sort((a, b) => a - b));

export const meterReport: fc.Arbitrary<MeterReport> = fc
  .record({
    maxGeneralPerSecond: fc.integer({ min: 0, max: 8 }),
    maxRedPerSecond: fc.integer({ min: 0, max: 8 }),
    areaExceeded: fc.boolean(),
    windowStartMs: fc.integer({ min: 0, max: 60000 }),
  })
  .map(({ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, windowStartMs }) => ({
    maxGeneralPerSecond,
    maxRedPerSecond,
    areaExceeded,
    window: { startMs: windowStartMs, endMs: windowStartMs + 1000 },
  }));

export const noticeSequence: fc.Arbitrary<NoticeSample[]> = fc
  .array(fc.integer({ min: 1, max: 5 }), { maxLength: 20 })
  .map((changes) => {
    let adjustmentId = 0;
    return changes.map((changedCount) => {
      adjustmentId += 1;
      return {
        adjustmentId,
        effectCount: 5,
        changedCount,
      };
    });
  });

export const validConfigs: fc.Arbitrary<NightfallConfig> = fc
  .record({
    width: fc.integer({ min: 32, max: 128 }),
    height: fc.integer({ min: 24, max: 96 }),
    frameDurationMs: fc.constantFrom(1000 / 30, 1000 / 60, 1000 / 120),
    candleTimerMs: fc.integer({ min: 20000, max: 180000 }),
    stormDefault: fc.integer({ min: 0, max: 100 }),
  })
  .map(({ width, height, frameDurationMs, candleTimerMs, stormDefault }) => ({
    ...strobeConfig,
    width,
    height,
    frameDurationMs,
    candleTimerMs,
    storm: { ...strobeConfig.storm, defaultValue: stormDefault },
    effectDefaults: {
      ...strobeConfig.effectDefaults,
      candleFlicker: {
        ...strobeConfig.effectDefaults.candleFlicker,
        durationMs: candleTimerMs,
      },
    },
  }));

export const effectEvents: fc.Arbitrary<EffectEvent[]> = fc.array(
  fc.oneof(
    fc.record({
      kind: fc.constant('lightning' as const),
      startMs: fc.integer({ min: 0, max: 1500 }),
    }),
    fc.record({
      kind: fc.constant('glitch' as const),
      startMs: fc.integer({ min: 0, max: 1500 }),
      durationMs: fc.integer({ min: 100, max: 1200 }),
    }),
    fc.record({
      kind: fc.constant('candleFlicker' as const),
      startMs: fc.integer({ min: 0, max: 1500 }),
      durationMs: fc.integer({ min: 500, max: 3000 }),
    }),
  ),
  { maxLength: 8 },
);
