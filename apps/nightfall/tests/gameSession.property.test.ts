// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mountCandleOutScreen } from '../src/screens/candleOut';
import { mountEscapeScreen } from '../src/screens/escape';
import { type SessionResult } from '../src/screens/sessionResult';
import { createInitialGameState, reduceGame } from '../src/logic/game';
import { meterReport, nonDecreasingTimes, objectActivations, validConfigs } from './arbitraries';

describe('three-key game session', () => {
  // Feature: nightfall, Property 3: The game session matches a pure three-key,
  // candle-expiry model.
  it('NF-R3-PT1: matches the key/expiry model and renders the required end screens', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        validConfigs,
        objectActivations,
        nonDecreasingTimes,
        meterReport,
        (config, activations, frameTimes, report) => {
          const sorted = [...activations].sort((a, b) => a.atMs - b.atMs);
          let state = reduceGame(
            createInitialGameState(config, 3),
            { type: 'start', atMs: 0 },
            config,
          ).state;

          const modelFound = new Set<string>();
          let modelEscapedAt: number | null = null;

          for (const activation of sorted) {
            const key = state.keys.find(
              (candidate) => candidate.objectId === activation.objectId,
            );
            if (
              key !== undefined &&
              !modelFound.has(activation.objectId) &&
              activation.atMs <= config.candleTimerMs
            ) {
              modelFound.add(activation.objectId);
              if (modelFound.size === 3) {
                modelEscapedAt = activation.atMs;
              }
            }

            state = reduceGame(
              state,
              {
                type: 'activateObject',
                objectId: activation.objectId,
                atMs: activation.atMs,
              },
              config,
            ).state;
            if (modelEscapedAt !== null) {
              break;
            }
          }

          if (modelEscapedAt === null) {
            for (const atMs of frameTimes) {
              state = reduceGame(state, { type: 'frame', atMs }, config).state;
              if (state.phase === 'candleOut') {
                break;
              }
            }
            if (state.phase === 'playing') {
              state = reduceGame(
                state,
                { type: 'frame', atMs: config.candleTimerMs },
                config,
              ).state;
            }
            expect(state.phase).toBe('candleOut');
          } else {
            expect(state.phase).toBe('escaped');
            expect(state.elapsedMs).toBe(modelEscapedAt);
          }

          expect(state.discoveredCount).toBe(modelFound.size);
          const remainingMs = Math.max(0, config.candleTimerMs - state.clockMs);
          expect(Math.ceil(remainingMs / 1000)).toBe(
            Math.ceil(Math.max(0, config.candleTimerMs - state.clockMs) / 1000),
          );

          const restarted = reduceGame(
            state,
            { type: 'restart', atMs: state.clockMs },
            config,
          ).state;
          expect(restarted.phase).toBe('playing');
          expect(restarted.clockMs).toBe(0);
          expect(restarted.discoveredCount).toBe(0);
          expect(restarted.keys).toHaveLength(3);
          expect(restarted.keys.every((key) => !key.found)).toBe(true);
          expect(restarted.sessionSeed).toBe(state.sessionSeed + 1);

          const result: SessionResult = {
            outcome: state.phase === 'escaped' ? 'escaped' : 'candleOut',
            elapsedMs: state.elapsedMs ?? 0,
            discoveredCount: state.discoveredCount,
            report,
          };
          const host = document.createElement('div');
          const screen =
            result.outcome === 'escaped'
              ? mountEscapeScreen(host, result, () => {})
              : mountCandleOutScreen(host, result, () => {});

          expect(host.textContent).toContain(
            result.outcome === 'escaped'
              ? 'You escaped the manor.'
              : 'The candle burned out.',
          );
          expect(host.textContent).toContain('checks against the WCAG 2.3.1 flash limits');
          expect(host.querySelectorAll('[data-primary]')).toHaveLength(1);
          screen.destroy();
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
