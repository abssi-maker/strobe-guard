import { type NightfallConfig } from '../../strobe.config';

export type GhostProximity = 'near' | 'far';

/** Gap between lightning strikes at one intensity. */
export function stormGapMs(intensity: number, config: NightfallConfig): number {
  const { min, max, baseGapMs, maxStride } = config.storm;
  const clamped = Math.min(max, Math.max(min, intensity));
  const normalized = max === min ? 1 : (clamped - min) / (max - min);
  const level = Math.round((1 - normalized) * Math.log2(maxStride));
  return baseGapMs * 2 ** level;
}

/** First grid strike at or after `timeMs`. */
export function firstStormStrikeAtOrAfter(
  timeMs: number,
  intensity: number,
  config: NightfallConfig,
): number {
  const gap = stormGapMs(intensity, config);
  return Math.ceil(timeMs / gap) * gap;
}

/** Next grid strike strictly after `timeMs`. */
export function nextStormStrikeAfter(
  timeMs: number,
  intensity: number,
  config: NightfallConfig,
): number {
  const gap = stormGapMs(intensity, config);
  return (Math.floor(timeMs / gap) + 1) * gap;
}

/** All strike times in the half-open interval [fromMs, toMs). */
export function stormStrikeTimes(
  intensity: number,
  fromMs: number,
  toMs: number,
  config: NightfallConfig,
): number[] {
  if (toMs <= fromMs) {
    return [];
  }
  const gap = stormGapMs(intensity, config);
  const times: number[] = [];
  for (let time = Math.ceil(fromMs / gap) * gap; time < toMs; time += gap) {
    times.push(time);
  }
  return times;
}

export function ghostProximityAt(
  clockMs: number,
  config: NightfallConfig,
): GhostProximity {
  const { firstNearMs, cycleMs, nearDurationMs } = config.ghost;
  if (clockMs < firstNearMs) {
    return 'far';
  }
  const phase = (clockMs - firstNearMs) % cycleMs;
  return phase < nearDurationMs ? 'near' : 'far';
}

/** End of the current near window, used to stop the glitch timeline. */
export function currentNearEndMs(
  clockMs: number,
  config: NightfallConfig,
): number {
  const { firstNearMs, cycleMs, nearDurationMs } = config.ghost;
  if (clockMs < firstNearMs) {
    return firstNearMs + nearDurationMs;
  }
  const phase = (clockMs - firstNearMs) % cycleMs;
  return clockMs + (nearDurationMs - phase);
}

/** Glitch times for one near window, clipped to [fromMs, toMs). */
export function ghostGlitchTimes(
  nearStartMs: number,
  fromMs: number,
  toMs: number,
  config: NightfallConfig,
): number[] {
  const { nearDurationMs, glitchIntervalMs } = config.ghost;
  const nearEndMs = nearStartMs + nearDurationMs;
  const times: number[] = [];
  for (let time = nearStartMs; time < nearEndMs && time < toMs; time += glitchIntervalMs) {
    if (time >= fromMs) {
      times.push(time);
    }
  }
  return times;
}
