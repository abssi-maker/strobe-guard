import {
  type CandleFlame,
  type EffectKind,
  type StrobeConfig,
} from 'strobe-guard';

/** Nightfall's single source of canvas, effect, candle, and storm settings. */
export interface NightfallConfig extends StrobeConfig {
  readonly allowedEffects: readonly EffectKind[];
  readonly effectDefaults: {
    readonly lightning: Readonly<Record<string, never>>;
    readonly glitch: { readonly durationMs: number };
    readonly candleFlicker: {
      readonly durationMs: number;
      readonly intensity: number;
      readonly flames: readonly CandleFlame[];
    };
  };
  readonly candleTimerMs: number;
  readonly storm: {
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly defaultValue: number;
    readonly baseGapMs: number;
    readonly maxStride: number;
    readonly scheduleAheadMs: number;
  };
  readonly ghost: {
    readonly firstNearMs: number;
    readonly cycleMs: number;
    readonly nearDurationMs: number;
    readonly glitchIntervalMs: number;
  };
}

export const strobeConfig: NightfallConfig = {
  width: 96,
  height: 54,
  frameDurationMs: 1000 / 60,
  allowedEffects: ['lightning', 'glitch', 'candleFlicker'],
  effectDefaults: {
    lightning: {},
    glitch: { durationMs: 320 },
    candleFlicker: {
      durationMs: 120000,
      intensity: 1,
      flames: [
        { x: 0.025, y: 0.57, radius: 0.07 },
        { x: 0.975, y: 0.57, radius: 0.07 },
      ],
    },
  },
  candleTimerMs: 120000,
  storm: {
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 35,
    baseGapMs: 180,
    maxStride: 8,
    scheduleAheadMs: 1000,
  },
  ghost: {
    firstNearMs: 10000,
    cycleMs: 16000,
    nearDurationMs: 5000,
    glitchIntervalMs: 1100,
  },
};
