// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor, createMeter } from 'strobe-guard';
import { strobeConfig } from '../strobe.config';
import { registerEvent } from '../src/logic/effectEvents';
import { isWithinFlashLimits } from '../src/logic/reports';
import { mountEscapeScreen } from '../src/screens/escape';
import {
  projectMeterReport,
  setMeterPanelVisible,
  updateMeterPanel,
} from '../src/screens/meterPanel';
import { createRoomScene } from '../src/screens/room';
import { type SessionResult } from '../src/screens/sessionResult';
import { effectEvents, meterReport } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

describe('live combined meter panel', () => {
  // Feature: nightfall, Property 8: The meter panel is a complete, live
  // projection of the composited report.
  it('NF-R8-PT1: projects the complete report and toggles visibility', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(meterReport, fc.boolean(), (report, visible) => {
        const model = projectMeterReport(report);
        expect(model.generalText).toBe(
          `general flashes: ${report.maxGeneralPerSecond}`,
        );
        expect(model.redText).toBe(`red flashes: ${report.maxRedPerSecond}`);
        const countersWithinLimits =
          report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3;
        const expectedAreaText = !report.areaExceeded
          ? 'flashing area within threshold'
          : countersWithinLimits
            ? 'flashing area is large; allowed because general and red flashes are 3 or fewer per second'
            : 'flashing area is large; general or red flashes exceed 3 per second';
        expect(model.areaText).toBe(expectedAreaText);
        if (report.areaExceeded && countersWithinLimits) {
          expect(model.areaText).toContain('allowed');
          expect(model.areaText).toContain('3 or fewer');
        }
        expect(model.statusText).toContain(
          'checks against the WCAG 2.3.1 flash limits',
        );
        expect(model.withinLimits).toBe(isWithinFlashLimits(report));

        const room = createRoomScene(strobeConfig);
        updateMeterPanel(room.meter, report);
        expect(room.meter.general.textContent).toBe(model.generalText);
        expect(room.meter.red.textContent).toBe(model.redText);
        expect(room.meter.area.textContent).toBe(model.areaText);
        expect(room.meter.status.textContent).toBe(model.statusText);

        setMeterPanelVisible(room.meter, visible);
        expect(room.meter.panel.hidden).toBe(!visible);
        expect(room.meter.toggle.getAttribute('aria-expanded')).toBe(
          String(visible),
        );
      }),
      { numRuns: 100, seed: 20261204 },
    );
  });

  it('NF-R8-PT1: shares the composited report with the panel and end screen', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(effectEvents, (events) => {
        const config = {
          ...strobeConfig,
          width: 48,
          height: 27,
          frameDurationMs: 1000 / 30,
        };
        const fake = createFakeCanvas(4, 4);
        const compositor = createCompositor(asCanvas(fake), config);
        const meter = createMeter(asCanvas(fake));
        for (const event of events) {
          registerEvent(compositor, event, config);
        }

        let previous = fake.snapshot();
        let changed = false;
        for (let timeMs = 0; timeMs <= 2500; timeMs += config.frameDurationMs) {
          compositor.render(timeMs);
          const current = fake.snapshot();
          changed ||= !framesEqual(previous, current);
          previous = current;
        }
        const report = meter.report();
        const model = projectMeterReport(report);

        const room = createRoomScene(strobeConfig);
        updateMeterPanel(room.meter, report);
        const readsBefore = fake.readCount;
        setMeterPanelVisible(room.meter, false);
        compositor.render(2500 + config.frameDurationMs);
        expect(fake.readCount).toBe(readsBefore + 1);
        expect(room.meter.panel.hidden).toBe(true);
        expect(room.meter.general.textContent).toBe(model.generalText);

        const result: SessionResult = {
          outcome: 'escaped',
          elapsedMs: 2500,
          discoveredCount: 3,
          report,
        };
        const host = document.createElement('div');
        const screen = mountEscapeScreen(host, result, () => {});
        expect(host.textContent).toContain(model.generalText);
        expect(host.textContent).toContain(model.redText);
        expect(host.textContent).toContain(model.areaText);
        expect(host.textContent).toContain(
          'checks against the WCAG 2.3.1 flash limits',
        );
        screen.destroy();
        compositor.destroy();

        // Guard against a vacuous render before checking shared report values.
        expect(changed).toBe(true);
      }),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
