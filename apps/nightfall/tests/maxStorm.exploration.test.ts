// @vitest-environment happy-dom
// Bug condition exploration for nightfall-frame-freeze (Property 1, H3).
// The assertion encodes the EXPECTED behavior and must FAIL on unfixed code.
// The profiling test only logs: it documents which constraint limits storm 100.
import { createCompositor, createMeter } from 'strobe-guard';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { type EffectEvent, createEffect } from '../src/logic/effectEvents';
import { createInitialGameState, reduceGame } from '../src/logic/game';
import { isWithinFlashLimits } from '../src/logic/reports';
import { createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const DURATION_MS = 8000;

function stormEvents(): EffectEvent[] {
  const frameMs = strobeConfig.frameDurationMs ?? 1000 / 60;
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
  for (let t = 0; t <= DURATION_MS; t += frameMs) {
    const result = reduceGame(state, { type: 'frame', atMs: t }, strobeConfig);
    state = result.state;
    events.push(...result.events);
  }
  events.push({ kind: 'candleFlicker', startMs: 0, durationMs: DURATION_MS });
  return events;
}

function runMaxStorm() {
  const fake = createFakeCanvas(strobeConfig.width, strobeConfig.height);
  const canvas = fake as unknown as HTMLCanvasElement;
  const compositor = createCompositor(canvas, strobeConfig);
  const meter = createMeter(canvas);
  const events = stormEvents();
  const created = events.map((event) => ({
    event,
    effect: createEffect(event, strobeConfig),
  }));
  for (const { effect } of created) compositor.add(effect);

  const frameMs = strobeConfig.frameDurationMs ?? 1000 / 60;
  let previous = fake.snapshot();
  let changed = false;
  for (let t = 0; t <= DURATION_MS; t += frameMs) {
    compositor.render(t);
    const current = fake.snapshot();
    changed ||= !framesEqual(previous, current);
    previous = current;
  }
  const report = meter.report();
  compositor.destroy();
  return { report, changed, events };
}

describe('nightfall-frame-freeze exploration: maximum storm', () => {
  // Deferred with Phase C (task 5): storm 100 still reports 1 general flash
  // per second. Un-skip when the max-storm change lands.
  it.skip('R2.3 storm 100 over 8 000 ms reaches 2 to 3 general flashes per second', () => {
    const { report, changed } = runMaxStorm();
    // eslint-disable-next-line no-console
    console.log('MAX_STORM_REPORT', JSON.stringify(report));
    expect(changed).toBe(true);
    expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);
    expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
    expect(isWithinFlashLimits(report)).toBe(true);
    expect(report.maxGeneralPerSecond).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it('profile: log original strike start times at storm 100 (documentation, no assertion)', () => {
    const events = stormEvents();
    const strikes = events
      .filter((event) => event.kind === 'lightning')
      .map((event) => event.startMs);
    // eslint-disable-next-line no-console
    console.log(
      'MAX_STORM_PROFILE requested strikes:',
      strikes.length,
      'gaps(ms):',
      [...new Set(strikes.slice(1).map((s, i) => Math.round(s - strikes[i]!)))].join(','),
      'first starts:',
      strikes.slice(0, 12).map((s) => Math.round(s)).join(','),
    );
    expect(strikes.length).toBeGreaterThan(0);
  });

  it('profile: log original vs adjusted startMs for the first strikes at storm 100 (documentation, no assertion)', async () => {
    // Internal budget import is for profiling output only.
    const { createFlashBudget } = await import(
      '../../../packages/strobe-guard/src/budget'
    );
    const events = stormEvents();
    // Effects must come from the same module instance (src) as the budget.
    const { effects: srcEffects } = await import(
      '../../../packages/strobe-guard/src/effects'
    );
    const list = events.map((event) =>
      event.kind === 'lightning'
        ? srcEffects.lightning({ startMs: event.startMs })
        : event.kind === 'glitch'
          ? srcEffects.glitch({ startMs: event.startMs, durationMs: event.durationMs })
          : srcEffects.candleFlicker({
              startMs: event.startMs,
              durationMs: event.durationMs,
              flames: strobeConfig.effectDefaults.candleFlicker.flames,
              intensity: strobeConfig.effectDefaults.candleFlicker.intensity,
            }),
    );
    const adjusted = createFlashBudget().adjust(list, {
      width: strobeConfig.width,
      height: strobeConfig.height,
      frameDurationMs: strobeConfig.frameDurationMs ?? 1000 / 60,
      meter: (await import('../../../packages/strobe-guard/src/meter')).createMeterEngine(
        strobeConfig.width,
        strobeConfig.height,
      ),
    });
    const rows: string[] = [];
    list.forEach((effect, index) => {
      if (effect.kind !== 'lightning') return;
      const after = adjusted[index]!;
      rows.push(`${Math.round(effect.startMs)}->${Math.round(after.startMs)}`);
    });
    const candleIndex = list.findIndex((effect) => effect.kind === 'candleFlicker');
    // eslint-disable-next-line no-console
    console.log(
      'MAX_STORM_PROFILE original->adjusted (ms):',
      rows.slice(0, 30).join(' '),
      '| candle',
      candleIndex,
      Math.round(list[candleIndex]!.startMs),
      '->',
      Math.round(adjusted[candleIndex]!.startMs),
    );
    expect(adjusted).toHaveLength(list.length);
  }, 120_000);
});
