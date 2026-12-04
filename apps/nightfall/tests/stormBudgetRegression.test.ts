// @vitest-environment happy-dom
import {
  type BudgetAdjustmentNotice,
  Ghost,
  createCompositor,
  createMeter,
} from 'strobe-guard';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { type EffectEvent, registerEvent } from '../src/logic/effectEvents';
import { createInitialGameState, reduceGame } from '../src/logic/game';
import { isWithinFlashLimits } from '../src/logic/reports';
import { stormStrikeTimes } from '../src/logic/storm';
import {
  BUDGET_GHOST_ACTION,
  BUDGET_GHOST_SENTENCE,
  createBudgetGhostController,
  createLazyGhostPresenter,
} from '../src/screens/budgetGhost';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function maximumStormEvents(durationMs: number): EffectEvent[] {
  const frameDurationMs = strobeConfig.frameDurationMs ?? 1000 / 60;
  let state = reduceGame(
    createInitialGameState(strobeConfig, 0),
    { type: 'start', atMs: 0 },
    strobeConfig,
  ).state;
  state = reduceGame(
    state,
    { type: 'setStormIntensity', value: strobeConfig.storm.max, atMs: 0 },
    strobeConfig,
  ).state;

  const events: EffectEvent[] = [];
  for (let timeMs = 0; timeMs <= durationMs; timeMs += frameDurationMs) {
    state = reduceGame(state, { type: 'frame', atMs: timeMs }, strobeConfig).state;
    events.push(...state.effectEvents);
  }
  events.push({ kind: 'candleFlicker', startMs: 0, durationMs });
  return events;
}

function renderEvents(
  compositor: ReturnType<typeof createCompositor>,
  fake: FakeCanvas,
  events: readonly EffectEvent[],
  durationMs: number,
): boolean {
  for (const event of events) {
    registerEvent(compositor, event, strobeConfig);
  }

  const frameDurationMs = strobeConfig.frameDurationMs ?? 1000 / 60;
  let previous = fake.snapshot();
  let changed = false;
  for (let timeMs = 0; timeMs <= durationMs; timeMs += frameDurationMs) {
    compositor.render(timeMs);
    const current = fake.snapshot();
    changed ||= !framesEqual(previous, current);
    previous = current;
  }
  return changed;
}

describe('maximum storm budget regressions', () => {
  it('NF-R6-PT2: maximum storm requests at least five strikes per second and the budget keeps combined output within limits', () => {
    const requested = stormStrikeTimes(
      strobeConfig.storm.max,
      0,
      1000,
      strobeConfig,
    );
    expect(requested.length).toBeGreaterThanOrEqual(5);

    const fake = createFakeCanvas(4, 4);
    const compositor = createCompositor(asCanvas(fake), strobeConfig);
    const meter = createMeter(asCanvas(fake));
    const notices: BudgetAdjustmentNotice[] = [];
    const unsubscribe = compositor.onBudgetAdjustment((notice) => {
      notices.push(notice);
    });

    const changed = renderEvents(
      compositor,
      fake,
      maximumStormEvents(8000),
      8000,
    );
    const report = meter.report();

    expect(changed).toBe(true);
    expect(notices.length).toBeGreaterThan(0);
    expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
    expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);
    expect(isWithinFlashLimits(report)).toBe(true);

    unsubscribe();
    compositor.destroy();
  });

  it('NF-R7-PT2: a real adjustment shows exactly one exact Ghost message per change and no raw report', () => {
    const host = document.createElement('div');
    host.hidden = true;
    const presented: { sentence: string; action: string }[] = [];
    const lazyGhost = createLazyGhostPresenter(host, () => {
      const ghost = new Ghost({ host });
      return {
        present(sentence: string, action: string): void {
          presented.push({ sentence, action });
          ghost.present(sentence, action);
        },
        destroy: () => ghost.destroy(),
      };
    });
    const fake = createFakeCanvas(4, 4);
    const compositor = createCompositor(asCanvas(fake), strobeConfig);
    const controller = createBudgetGhostController({
      compositor,
      ghost: lazyGhost,
      host,
    });

    expect(host.hidden).toBe(true);
    expect(host.shadowRoot).toBeNull();
    expect(presented).toHaveLength(0);

    const notices: BudgetAdjustmentNotice[] = [];
    const unsubscribe = compositor.onBudgetAdjustment((notice) => {
      notices.push(notice);
      controller.handle(notice);
      controller.handle(notice);
    });

    const changed = renderEvents(
      compositor,
      fake,
      maximumStormEvents(8000),
      8000,
    );
    const distinctIds = new Set(notices.map((notice) => notice.adjustmentId));

    expect(changed).toBe(true);
    expect(notices.length).toBeGreaterThan(0);
    expect(presented).toHaveLength(distinctIds.size);
    for (const message of presented) {
      expect(message.sentence).toBe(BUDGET_GHOST_SENTENCE);
      expect(message.action).toBe(BUDGET_GHOST_ACTION);
    }
    expect(host.hidden).toBe(false);
    expect(host.shadowRoot?.textContent).toContain(BUDGET_GHOST_SENTENCE);
    expect(host.shadowRoot?.textContent).not.toContain('general flashes');

    unsubscribe();
    controller.destroy();
    lazyGhost.destroy();
    compositor.destroy();
  });
});
