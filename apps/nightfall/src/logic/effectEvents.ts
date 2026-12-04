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
