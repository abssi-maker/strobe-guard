// @vitest-environment happy-dom

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type GhostMessage, buildGhostMessage } from '../src/ghost';
import { Ghost } from '../src/index';
import { type MeterReport } from '../src/meter';

const REQUIRED_PHRASE = 'checks against the WCAG 2.3.1 flash limits';
const PASS_ACTION = 'Keep the current timing and intensity.';
const FAIL_ACTION = 'Lengthen attack, lower peak, or shorten pulses.';

/** Documented styling hooks from the Ghost design. */
const CSS_HOOKS = [
  '--strobe-ghost-background',
  '--strobe-ghost-foreground',
  '--strobe-ghost-border',
  '--strobe-ghost-accent',
  '--strobe-ghost-padding',
  '--strobe-ghost-radius',
] as const;

/**
 * Absolute-claim wording that Ghost must never use. The guide reports a
 * measurement; it is not a medical guarantee.
 */
const ABSOLUTE_CLAIM =
  /\b(?:harmless|certified|guarantee[ds]?|medical(?:ly)?|seizure[\s-]*free|safe for everyone|100\s*%\s*safe)\b/i;

const REMOVAL_GUIDANCE = /\bremov\w*\b/i;

/**
 * Arbitrary reports span both sides of the pass rule: counters around three
 * and the area exception on/off, so fail guidance is exercised too.
 */
const meterReport: fc.Arbitrary<MeterReport> = fc
  .record({
    maxGeneralPerSecond: fc.integer({ min: 0, max: 8 }),
    maxRedPerSecond: fc.integer({ min: 0, max: 8 }),
    areaExceeded: fc.boolean(),
    windowStartMs: fc.integer({ min: 0, max: 60_000 }),
  })
  .map(({ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, windowStartMs }) => ({
    maxGeneralPerSecond,
    maxRedPerSecond,
    areaExceeded,
    window: { startMs: windowStartMs, endMs: windowStartMs + 1000 },
  }));

const reportSequence = fc.array(meterReport, { minLength: 1, maxLength: 6 });

/** Independent statement of the shared pass rule from the design. */
function passes(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
    !report.areaExceeded
  );
}

function formatCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function generalText(report: MeterReport): string {
  return formatCount(report.maxGeneralPerSecond, 'general flash', 'general flashes');
}

function redText(report: MeterReport): string {
  return formatCount(report.maxRedPerSecond, 'red flash', 'red flashes');
}

/** Exact millisecond bounds plus the design's human-readable seconds. */
function windowText(report: MeterReport): string {
  const { startMs, endMs } = report.window;
  return (
    `${startMs}-${endMs} ms ` +
    `(${(startMs / 1000).toFixed(3)}-${(endMs / 1000).toFixed(3)} s)`
  );
}

function areaText(report: MeterReport): string {
  return report.areaExceeded
    ? 'the flashing area exceeds the reference rectangle'
    : 'the flashing area is within the reference rectangle';
}

/** Counts terminal punctuation; version dots such as 2.3.1 do not match. */
function sentenceCount(text: string): number {
  return text.match(/[.!?](?:\s|$)/g)?.length ?? 0;
}

function expectOneSentenceAndAction(message: GhostMessage): void {
  expect(Object.keys(message).sort()).toEqual(['action', 'sentence', 'status']);
  expect(sentenceCount(message.sentence)).toBe(1);
  expect(sentenceCount(message.action)).toBe(1);
}

describe('Ghost guide', () => {
  // Feature: strobe-guard-core, Property 13: Ghost messages have one sentence,
  // one action, required wording, and safe guidance.
  it('R7.1/R7.2/R7.4: messages carry required wording and safe guidance', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(meterReport, (report) => {
        const message = buildGhostMessage(report);
        const expectedStatus = passes(report) ? 'pass' : 'fail';

        expectOneSentenceAndAction(message);
        expect(message.status).toBe(expectedStatus);
        expect(message.sentence).toContain(`(status: ${expectedStatus})`);
        expect(message.sentence).toContain(REQUIRED_PHRASE);
        expect(message.sentence).toContain(generalText(report));
        expect(message.sentence).toContain(redText(report));
        expect(message.sentence).toContain(windowText(report));
        expect(message.sentence).toContain(areaText(report));
        expect(message.sentence).not.toMatch(ABSOLUTE_CLAIM);
        expect(message.action).not.toMatch(ABSOLUTE_CLAIM);

        if (expectedStatus === 'fail') {
          // Failing means the area exception does not apply.
          expect(report.areaExceeded).toBe(true);
          expect(message.action).toBe(FAIL_ACTION);
          expect(message.action).not.toMatch(REMOVAL_GUIDANCE);
        } else {
          expect(message.action).toBe(PASS_ACTION);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: strobe-guard-core, Property 14: Ghost renders the latest report
  // and exposes styling hooks.
  it('R7.3/R7.5: renders the latest report and exposes styling hooks', { timeout: 30_000 }, () => {
    fc.assert(
      fc.property(reportSequence, (reports) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const ghost = new Ghost({ host });

        for (const report of reports) {
          ghost.update(report);
        }

        const last = reports[reports.length - 1]!;
        const expected = buildGhostMessage(last);
        const shadow = host.shadowRoot;
        expect(shadow).not.toBeNull();

        const container = shadow!.querySelector('[part="container"]');
        const sentence = shadow!.querySelector('[part="sentence"]');
        const action = shadow!.querySelector('[part="action"]');

        expect(container).not.toBeNull();
        expect(container!.getAttribute('role')).toBe('status');
        expect(container!.getAttribute('aria-live')).toBe('polite');
        expect(sentence).not.toBeNull();
        expect(action).not.toBeNull();
        expect(sentence!.textContent).toBe(expected.sentence);
        expect(action!.textContent).toBe(expected.action);
        expect(host.hasAttribute('data-strobe-ghost')).toBe(true);
        expect(host.getAttribute('data-status')).toBe(expected.status);

        const styleText = Array.from(shadow!.querySelectorAll('style'))
          .map((style) => style.textContent ?? '')
          .join('\n');
        for (const hook of CSS_HOOKS) {
          expect(styleText).toContain(`${hook}:`);
        }

        ghost.destroy();
        expect(document.body.contains(host)).toBe(false);
        // Repeated teardown is harmless.
        ghost.destroy();
      }),
      { numRuns: 100 },
    );
  });

  it('R7.4: a failing report suggests softening rather than removing content', () => {
    const message = buildGhostMessage({
      maxGeneralPerSecond: 4,
      maxRedPerSecond: 0,
      areaExceeded: true,
      window: { startMs: 0, endMs: 1000 },
    });

    expect(message).toEqual({
      status: 'fail',
      sentence:
        'This scene checks against the WCAG 2.3.1 flash limits (status: fail): ' +
        '4 general flashes and 0 red flashes in the worst one-second window ' +
        '0-1000 ms (0.000-1.000 s); the flashing area exceeds the reference rectangle.',
      action: FAIL_ACTION,
    });
  });
});
describe('Ghost event messages', () => {
  it('R7.7/R7.8: presents one caller-supplied sentence and action', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const ghost = new Ghost({ host });
    const shadow = host.shadowRoot!;
    const sentence = shadow.querySelector('[part="sentence"]')!;
    const action = shadow.querySelector('[part="action"]')!;

    ghost.present(
      'I slowed the storm to stay within the flash limits.',
      'Keep searching.',
    );

    expect(sentence.textContent).toBe(
      'I slowed the storm to stay within the flash limits.',
    );
    expect(action.textContent).toBe('Keep searching.');
    expect(host.getAttribute('data-status')).toBe('notice');

    ghost.present('A later adjustment.', 'Look again.');
    expect(sentence.textContent).toBe('A later adjustment.');
    expect(action.textContent).toBe('Look again.');
    expect(host.getAttribute('data-status')).toBe('notice');

    ghost.destroy();
    expect(document.body.contains(host)).toBe(false);
  });
});
