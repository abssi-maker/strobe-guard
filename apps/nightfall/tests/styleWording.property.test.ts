// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { mountCandleOutScreen } from '../src/screens/candleOut';
import { mountEscapeScreen } from '../src/screens/escape';
import { mountReadyScreen } from '../src/screens/ready';
import { createRoomScene } from '../src/screens/room';
import { type SessionResult } from '../src/screens/sessionResult';
import { meterReport } from './arbitraries';

const CSS = readFileSync(
  join(process.cwd(), 'src/styles/nightfall.css'),
  'utf8',
);

const ABSOLUTE_CLAIM =
  /(?:harmless|certified|guarantee[ds]?|medical(?:ly)?|seizure[\s-]*free|safe for everyone|100\s*%\s*safe)/i;
const LARGE_RED = /#f00|#ff0000|rgb\(\s*255\s*,\s*0\s*,\s*0\s*\)/i;

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('haunted presentation and measured-outcome wording', () => {
  // Feature: nightfall, Property 12: Screens use the haunted palette, readable
  // type, one primary action, and measured-outcome wording.
  it('NF-R11-PT1: keeps the palette, contrast, primary action, and wording', {
    timeout: 30_000,
  }, () => {
    expect(CSS).toContain('--night: #05070f');
    expect(CSS).toContain('--candle: #f0a832');
    expect(CSS).toContain('--ghost: #f5ead6');
    expect(CSS).toMatch(/font-size:\s*16px/);
    expect(CSS).toMatch(/line-height:\s*1\.5/);
    expect(CSS).toContain('@media (prefers-reduced-motion: reduce)');
    expect(CSS).not.toMatch(LARGE_RED);
    expect(contrast('#f5ead6', '#05070f')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#f5ead6', '#0c1222')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#f0a832', '#05070f')).toBeGreaterThanOrEqual(3);

    fc.assert(
      fc.property(
        meterReport,
        fc.constantFrom('escaped', 'candleOut'),
        (report, outcome) => {
          const result: SessionResult = {
            outcome,
            elapsedMs: 50000,
            discoveredCount: outcome === 'escaped' ? 3 : 1,
            report,
          };
          const host = document.createElement('div');
          const screen =
            outcome === 'escaped'
              ? mountEscapeScreen(host, result, () => {})
              : mountCandleOutScreen(host, result, () => {});

          expect(host.querySelectorAll('[data-primary]')).toHaveLength(1);
          expect(host.textContent).toContain(
            'checks against the WCAG 2.3.1 flash limits',
          );
          expect(host.textContent).not.toMatch(ABSOLUTE_CLAIM);
          screen.destroy();

          const readyHost = document.createElement('div');
          const ready = mountReadyScreen(readyHost, strobeConfig, () => {});
          expect(readyHost.querySelectorAll('[data-primary]')).toHaveLength(1);
          expect(readyHost.textContent).not.toMatch(ABSOLUTE_CLAIM);
          ready.destroy();

          const room = createRoomScene(strobeConfig);
          expect(room.ghostHost.hidden).toBe(true);
          expect(room.meter.panel.hidden).toBe(false);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
