import { type MeterReport } from 'strobe-guard';
import { type NightfallConfig } from '../../strobe.config';
import { type EffectEvent } from './effectEvents';
import { type HiddenKey, placeHiddenKeys } from './keys';
import {
  type GhostProximity,
  currentNearEndMs,
  firstStormStrikeAtOrAfter,
  ghostProximityAt,
  nextStormStrikeAfter,
} from './storm';

export type GamePhase = 'ready' | 'playing' | 'escaped' | 'candleOut';
export type { GhostProximity } from './storm';

export interface GameState {
  readonly phase: GamePhase;
  readonly sessionSeed: number;
  readonly clockMs: number;
  readonly candleDurationMs: number;
  readonly stormIntensity: number;
  readonly keys: readonly HiddenKey[];
  readonly discoveredCount: number;
  readonly ghostProximity: GhostProximity;
  readonly nextStormStrikeMs: number | null;
  readonly nextGhostGlitchMs: number | null;
  readonly effectEvents: readonly EffectEvent[];
  readonly finalReport: MeterReport | null;
  readonly searchResponse: string | null;
  readonly elapsedMs: number | null;
}

export type GameInput =
  | { readonly type: 'start'; readonly atMs: number }
  | { readonly type: 'restart'; readonly atMs: number }
  | {
      readonly type: 'activateObject';
      readonly objectId: string;
      readonly atMs: number;
    }
  | {
      readonly type: 'setStormIntensity';
      readonly value: number;
      readonly atMs: number;
    }
  | { readonly type: 'frame'; readonly atMs: number }
  | { readonly type: 'setFinalReport'; readonly report: MeterReport };

export interface ReduceResult {
  readonly state: GameState;
  readonly events: readonly EffectEvent[];
}

export function createInitialGameState(
  config: NightfallConfig,
  sessionSeed = 0,
): GameState {
  return {
    phase: 'ready',
    sessionSeed,
    clockMs: 0,
    candleDurationMs: config.candleTimerMs,
    stormIntensity: config.storm.defaultValue,
    keys: placeHiddenKeys(sessionSeed),
    discoveredCount: 0,
    ghostProximity: 'far',
    nextStormStrikeMs: null,
    nextGhostGlitchMs: null,
    effectEvents: [],
    finalReport: null,
    searchResponse: null,
    elapsedMs: null,
  };
}

/** Pure game reducer: no DOM, rendering, wall-clock, or randomness. */
export function reduceGame(
  state: GameState,
  input: GameInput,
  config: NightfallConfig,
): ReduceResult {
  switch (input.type) {
    case 'start':
      return startSession(state, config, false);
    case 'restart':
      return startSession(state, config, true);
    case 'activateObject':
      return activateObject(state, input.objectId, input.atMs);
    case 'setStormIntensity':
      return setStormIntensity(state, input.value, input.atMs, config);
    case 'frame':
      return advanceFrame(state, input.atMs, config);
    case 'setFinalReport':
      return {
        state: { ...state, finalReport: input.report },
        events: [],
      };
  }
}

function startSession(
  state: GameState,
  config: NightfallConfig,
  incrementSeed: boolean,
): ReduceResult {
  const sessionSeed = state.sessionSeed + (incrementSeed ? 1 : 0);
  const stormIntensity = config.storm.defaultValue;
  return {
    state: {
      phase: 'playing',
      sessionSeed,
      clockMs: 0,
      candleDurationMs: config.candleTimerMs,
      stormIntensity,
      keys: placeHiddenKeys(sessionSeed),
      discoveredCount: 0,
      ghostProximity: 'far',
      nextStormStrikeMs: firstStormStrikeAtOrAfter(0, stormIntensity, config),
      nextGhostGlitchMs: null,
      effectEvents: [],
      finalReport: null,
      searchResponse: null,
      elapsedMs: null,
    },
    events: [],
  };
}

function activateObject(
  state: GameState,
  objectId: string,
  atMs: number,
): ReduceResult {
  if (state.phase !== 'playing') {
    return { state, events: [] };
  }
  if (atMs > state.candleDurationMs) {
    return expireCandle(state);
  }

  const keyIndex = state.keys.findIndex(
    (key) => key.objectId === objectId && !key.found,
  );
  if (keyIndex < 0) {
    const alreadySearched = state.keys.some((key) => key.objectId === objectId);
    return {
      state: {
        ...state,
        clockMs: Math.max(state.clockMs, atMs),
        searchResponse: alreadySearched
          ? 'You already searched there.'
          : 'Only dust and cold air.',
      },
      events: [],
    };
  }

  const keys = state.keys.map((key, index) =>
    index === keyIndex ? { ...key, found: true } : key,
  );
  const discoveredCount = state.discoveredCount + 1;
  const escaped = discoveredCount === 3;

  return {
    state: {
      ...state,
      phase: escaped ? 'escaped' : 'playing',
      clockMs: Math.max(state.clockMs, atMs),
      keys,
      discoveredCount,
      searchResponse: escaped
        ? 'The final key turns. The door opens.'
        : 'You found a hidden key.',
      elapsedMs: escaped ? atMs : state.elapsedMs,
    },
    events: [],
  };
}

function setStormIntensity(
  state: GameState,
  value: number,
  atMs: number,
  config: NightfallConfig,
): ReduceResult {
  if (state.phase !== 'playing') {
    return { state, events: [] };
  }

  const { min, max } = config.storm;
  const stormIntensity = Math.min(max, Math.max(min, value));
  return {
    state: {
      ...state,
      stormIntensity,
      nextStormStrikeMs: firstStormStrikeAtOrAfter(atMs, stormIntensity, config),
    },
    events: [],
  };
}

function advanceFrame(
  state: GameState,
  atMs: number,
  config: NightfallConfig,
): ReduceResult {
  if (state.phase !== 'playing') {
    return { state, events: [] };
  }

  const clockMs = Math.max(state.clockMs, atMs);
  const scheduleUntilMs = Math.min(clockMs, state.candleDurationMs);
  const events: EffectEvent[] = [];

  let nextStormStrikeMs = state.nextStormStrikeMs;
  let guard = 0;
  while (
    nextStormStrikeMs !== null &&
    nextStormStrikeMs <= scheduleUntilMs &&
    guard < 10000
  ) {
    events.push({ kind: 'lightning', startMs: nextStormStrikeMs });
    nextStormStrikeMs = nextStormStrikeAfter(
      nextStormStrikeMs,
      state.stormIntensity,
      config,
    );
    guard += 1;
  }

  const nextProximity = ghostProximityAt(clockMs, config);
  let nextGhostGlitchMs = state.nextGhostGlitchMs;

  if (state.ghostProximity === 'far' && nextProximity === 'near') {
    events.push({
      kind: 'glitch',
      startMs: clockMs,
      durationMs: config.effectDefaults.glitch.durationMs,
    });
    nextGhostGlitchMs = clockMs + config.ghost.glitchIntervalMs;
  } else if (state.ghostProximity === 'near' && nextProximity === 'near') {
    const nearEndMs = currentNearEndMs(clockMs, config);
    while (
      nextGhostGlitchMs !== null &&
      nextGhostGlitchMs <= clockMs &&
      nextGhostGlitchMs < nearEndMs
    ) {
      events.push({
        kind: 'glitch',
        startMs: nextGhostGlitchMs,
        durationMs: config.effectDefaults.glitch.durationMs,
      });
      nextGhostGlitchMs += config.ghost.glitchIntervalMs;
    }
    if (nextGhostGlitchMs !== null && nextGhostGlitchMs >= nearEndMs) {
      nextGhostGlitchMs = null;
    }
  } else if (nextProximity === 'far') {
    nextGhostGlitchMs = null;
  }

  const expired = clockMs >= state.candleDurationMs;
  return {
    state: {
      ...state,
      phase: expired ? 'candleOut' : 'playing',
      clockMs,
      ghostProximity: nextProximity,
      nextStormStrikeMs,
      nextGhostGlitchMs,
      effectEvents: events,
      elapsedMs: expired ? state.candleDurationMs : state.elapsedMs,
    },
    events,
  };
}

function expireCandle(state: GameState): ReduceResult {
  return {
    state: {
      ...state,
      phase: 'candleOut',
      clockMs: state.candleDurationMs,
      elapsedMs: state.candleDurationMs,
      effectEvents: [],
    },
    events: [],
  };
}
