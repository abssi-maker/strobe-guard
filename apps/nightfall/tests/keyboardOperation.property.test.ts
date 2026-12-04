// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { mountCandleOutScreen } from '../src/screens/candleOut';
import { mountEscapeScreen } from '../src/screens/escape';
import { setMeterPanelVisible } from '../src/screens/meterPanel';
import { mountReadyScreen } from '../src/screens/ready';
import { createRoomScene } from '../src/screens/room';
import { type SessionResult } from '../src/screens/sessionResult';

const result: SessionResult = {
  outcome: 'escaped',
  elapsedMs: 42000,
  discoveredCount: 3,
  report: {
    maxGeneralPerSecond: 2,
    maxRedPerSecond: 0,
    areaExceeded: false,
    window: { startMs: 0, endMs: 1000 },
  },
};

describe('keyboard and mouse operation', () => {
  // Feature: nightfall, Property 4: Every control is keyboard-operable and
  // pointer-equivalent.
  it('NF-R4-PT1: native controls expose names, focus, and equivalent activation', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom('start', 'object', 'storm', 'toggle', 'restart', 'retry'),
          { maxLength: 20 },
        ),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 100 }),
        (actions, objectIndex, stormValue) => {
          const readyHost = document.createElement('div');
          let starts = 0;
          const ready = mountReadyScreen(readyHost, strobeConfig, () => {
            starts += 1;
          });

          expect(ready.startButton.tagName).toBe('BUTTON');
          expect(ready.startButton.type).toBe('button');
          expect(ready.startButton.tabIndex).toBe(0);
          expect(ready.startButton.dataset.primary).toBeDefined();
          expect(readyHost.querySelector('label[for="storm-intensity"]')).not.toBeNull();
          expect(ready.stormSlider.min).toBe(String(strobeConfig.storm.min));
          expect(ready.stormSlider.max).toBe(String(strobeConfig.storm.max));
          expect(ready.stormSlider.step).toBe(String(strobeConfig.storm.step));

          const room = createRoomScene(strobeConfig);
          let activations = 0;
          for (const button of room.objectButtons) {
            expect(button.tagName).toBe('BUTTON');
            expect(button.type).toBe('button');
            expect(button.tabIndex).toBe(0);
            expect(button.getAttribute('aria-label') ?? button.textContent).toBeTruthy();
            button.addEventListener('click', () => {
              activations += 1;
            });
          }

          let meterVisible = true;
          room.meter.toggle.addEventListener('click', () => {
            meterVisible = !meterVisible;
            setMeterPanelVisible(room.meter, meterVisible);
          });

          const escapeHost = document.createElement('div');
          let restarts = 0;
          const escape = mountEscapeScreen(escapeHost, result, () => {
            restarts += 1;
          });
          const candleHost = document.createElement('div');
          let retries = 0;
          const candleOut = mountCandleOutScreen(
            candleHost,
            { ...result, outcome: 'candleOut', discoveredCount: 1 },
            () => {
              retries += 1;
            },
          );

          for (const action of actions) {
            switch (action) {
              case 'start':
                ready.startButton.click();
                expect(starts).toBeGreaterThanOrEqual(1);
                break;
              case 'object': {
                const button = room.objectButtons[objectIndex]!;
                button.click();
                expect(activations).toBeGreaterThanOrEqual(1);
                break;
              }
              case 'storm':
                ready.stormSlider.value = String(stormValue);
                ready.stormSlider.dispatchEvent(new Event('input', { bubbles: true }));
                expect(ready.stormSlider.value).toBe(String(stormValue));
                break;
              case 'toggle':
                room.meter.toggle.click();
                expect(room.meter.toggle.getAttribute('aria-expanded')).toBe(
                  String(meterVisible),
                );
                expect(room.meter.panel.hidden).toBe(!meterVisible);
                break;
              case 'restart':
                escape.actionButton.click();
                expect(restarts).toBeGreaterThanOrEqual(1);
                break;
              case 'retry':
                candleOut.actionButton.click();
                expect(retries).toBeGreaterThanOrEqual(1);
                break;
            }
          }

          ready.destroy();
          escape.destroy();
          candleOut.destroy();
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
