import {
  Ghost,
  type MeterReport,
  createCompositor,
  createMeter,
} from 'strobe-guard';
import { type NightfallConfig } from '../../strobe.config';
import { type EffectEvent } from '../logic/effectEvents';
import { registerEvent } from '../logic/effectEvents';
import {
  type GameInput,
  type GameState,
  createInitialGameState,
  reduceGame,
} from '../logic/game';
import {
  type BudgetGhostController,
  type GhostPresenter,
  createBudgetGhostController,
  createLazyGhostPresenter,
} from './budgetGhost';
import { setMeterPanelVisible, updateMeterPanel } from './meterPanel';
import { type RoomScene, createRoomScene } from './room';
import { type SessionResult } from './sessionResult';

export interface GameScreen {
  readonly element: HTMLElement;
  destroy(): void;
}

export interface GameScreenOptions {
  readonly host: HTMLElement;
  readonly config: NightfallConfig;
  readonly sessionSeed: number;
  readonly stormIntensity: number;
  readonly onEscape: (result: SessionResult) => void;
  readonly onCandleOut: (result: SessionResult) => void;
}

type PendingInput =
  | { readonly type: 'activateObject'; readonly objectId: string }
  | { readonly type: 'setStormIntensity'; readonly value: number };

/** Mounts one compositor, meter, and rAF-driven game session. */
export function mountGameScreen(options: GameScreenOptions): GameScreen {
  const { host, config } = options;
  const room: RoomScene = createRoomScene(config);
  host.replaceChildren(room.element);

  const compositor = createCompositor(room.canvas, config);
  const meter = createMeter(room.canvas);
  meter.reset();

  let ghostPresenter: GhostPresenter | null = null;
  let budgetGhost: BudgetGhostController | null = null;
  try {
    ghostPresenter = createLazyGhostPresenter(
      room.ghostHost,
      () => new Ghost({ host: room.ghostHost }),
    );
    budgetGhost = createBudgetGhostController({
      compositor,
      ghost: ghostPresenter,
      host: room.ghostHost,
    });
  } catch {
    // The budget and meter still work if a DOM implementation lacks shadow DOM.
    ghostPresenter = null;
    budgetGhost = null;
  }

  let state: GameState = reduceGame(
    createInitialGameState(config, options.sessionSeed),
    { type: 'start', atMs: 0 },
    config,
  ).state;
  state = reduceGame(
    state,
    { type: 'setStormIntensity', value: options.stormIntensity, atMs: 0 },
    config,
  ).state;

  const pending: PendingInput[] = [];
  let epochMs: number | null = null;
  let clockMs = 0;
  let rafId: number | null = null;
  let destroyed = false;
  let released = false;
  let candleRegistered = false;
  let meterVisible = true;

  const registerEvents = (events: readonly EffectEvent[]): void => {
    for (const event of events) {
      registerEvent(compositor, event, config);
    }
  };

  const updateRoom = (report: MeterReport): void => {
    room.keyReadout.textContent = `${state.discoveredCount} / 3 keys`;
    room.searchResponse.textContent = state.searchResponse ?? '';
    const remainingMs = Math.max(0, config.candleTimerMs - clockMs);
    room.candleTimer.textContent = `${Math.ceil(remainingMs / 1000)} seconds`;
    room.candle.style.setProperty(
      '--candle-remaining',
      String(remainingMs / config.candleTimerMs),
    );
    room.element.setAttribute('data-ghost-proximity', state.ghostProximity);
    updateMeterPanel(room.meter, report);
  };

  const objectListeners: (() => void)[] = [];
  for (const button of room.objectButtons) {
    const objectId = button.dataset.objectId!;
    const listener = (): void => {
      pending.push({ type: 'activateObject', objectId });
    };
    button.addEventListener('click', listener);
    objectListeners.push(() => button.removeEventListener('click', listener));
  }

  const stormListener = (): void => {
    const value = Number(room.stormSlider.value);
    room.stormValue.value = room.stormSlider.value;
    room.stormValue.textContent = room.stormSlider.value;
    pending.push({ type: 'setStormIntensity', value });
  };
  room.stormSlider.addEventListener('input', stormListener);

  const meterToggleListener = (): void => {
    meterVisible = !meterVisible;
    setMeterPanelVisible(room.meter, meterVisible);
  };
  room.meter.toggle.addEventListener('click', meterToggleListener);

  const release = (): void => {
    if (released) {
      return;
    }
    released = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    for (const remove of objectListeners) {
      remove();
    }
    room.stormSlider.removeEventListener('input', stormListener);
    room.meter.toggle.removeEventListener('click', meterToggleListener);
    budgetGhost?.destroy();
    budgetGhost = null;
    ghostPresenter?.destroy?.();
    ghostPresenter = null;
    compositor.destroy();
  };

  const finish = (): void => {
    const report = meter.report();
    const result: SessionResult = {
      outcome: state.phase === 'escaped' ? 'escaped' : 'candleOut',
      elapsedMs: state.elapsedMs ?? clockMs,
      discoveredCount: state.discoveredCount,
      report,
    };
    release();
    if (result.outcome === 'escaped') {
      options.onEscape(result);
    } else {
      options.onCandleOut(result);
    }
  };

  const frame = (timestampMs: number): void => {
    if (destroyed || released) {
      return;
    }
    if (epochMs === null) {
      epochMs = timestampMs;
    }
    clockMs = timestampMs - epochMs;

    const queued = pending.splice(0);
    for (const input of queued) {
      const gameInput: GameInput =
        input.type === 'activateObject'
          ? { type: 'activateObject', objectId: input.objectId, atMs: clockMs }
          : { type: 'setStormIntensity', value: input.value, atMs: clockMs };
      const result = reduceGame(state, gameInput, config);
      state = result.state;
      registerEvents(result.events);
    }

    const frameResult = reduceGame(state, { type: 'frame', atMs: clockMs }, config);
    state = frameResult.state;
    registerEvents(frameResult.events);

    if (!candleRegistered) {
      registerEvents([
        {
          kind: 'candleFlicker',
          startMs: 0,
          durationMs: config.candleTimerMs,
        },
      ]);
      candleRegistered = true;
    }

    compositor.render(clockMs);
    updateRoom(meter.report());

    if (state.phase === 'escaped' || state.phase === 'candleOut') {
      finish();
      return;
    }

    rafId = requestAnimationFrame(frame);
  };

  updateRoom(meter.report());
  rafId = requestAnimationFrame(frame);

  return {
    element: room.element,
    destroy(): void {
      if (destroyed) {
        return;
      }
      destroyed = true;
      release();
      host.replaceChildren();
    },
  };
}
