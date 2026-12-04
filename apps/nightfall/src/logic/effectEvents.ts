import {
  type Compositor,
  type Effect,
  effects,
} from 'strobe-guard';
import { type NightfallConfig } from '../../strobe.config';

export type EffectEvent =
  | { readonly kind: 'lightning'; readonly startMs: number }
  | {
      readonly kind: 'glitch';
      readonly startMs: number;
      readonly durationMs: number;
    }
  | {
      readonly kind: 'candleFlicker';
      readonly startMs: number;
      readonly durationMs: number;
    };

/** Length of one registered candle-flicker segment. */
export const CANDLE_SEGMENT_MS = 4000;
/** Segments are registered this far ahead of the clock. */
export const CANDLE_LOOKAHEAD_MS = CANDLE_SEGMENT_MS;

/**
 * Candle segments that should be registered once the clock reaches `clockMs`,
 * starting at segment `fromIndex`. Segments tile [0, totalMs) with no gaps or
 * overlap; the last one is clipped to the session length. Each segment is
 * added through compositor.add like every other effect.
 */
export function candleSegmentsDue(
  fromIndex: number,
  clockMs: number,
  totalMs: number,
): EffectEvent[] {
  const events: EffectEvent[] = [];
  for (let index = fromIndex; ; index += 1) {
    const startMs = index * CANDLE_SEGMENT_MS;
    if (startMs >= totalMs || startMs > clockMs + CANDLE_LOOKAHEAD_MS) {
      break;
    }
    events.push({
      kind: 'candleFlicker',
      startMs,
      durationMs: Math.min(CANDLE_SEGMENT_MS, totalMs - startMs),
    });
  }
  return events;
}

/** The only app module that turns Effect_Events into core Effect values. */
export function createEffect(event: EffectEvent, config: NightfallConfig): Effect {
  if (!config.allowedEffects.includes(event.kind)) {
    throw new RangeError(`Effect kind ${event.kind} is not allowed by Strobe_Config`);
  }

  switch (event.kind) {
    case 'lightning':
      return effects.lightning({ startMs: event.startMs });
    case 'glitch':
      return effects.glitch({
        startMs: event.startMs,
        durationMs: event.durationMs,
      });
    case 'candleFlicker':
      return effects.candleFlicker({
        startMs: event.startMs,
        durationMs: event.durationMs,
        flames: config.effectDefaults.candleFlicker.flames,
        intensity: config.effectDefaults.candleFlicker.intensity,
      });
  }
}

export function registerEvent(
  compositor: Compositor,
  event: EffectEvent,
  config: NightfallConfig,
): void {
  compositor.add(createEffect(event, config));
}
