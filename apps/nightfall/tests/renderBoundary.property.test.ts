import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCompositor } from 'strobe-guard';
import { type EffectEvent, registerEvent } from '../src/logic/effectEvents';
import { effectEvents, validConfigs } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';
import { framesEqual } from './helpers';

const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = join(APP_ROOT, 'src');
const CSS = readFileSync(join(SRC_DIR, 'styles/nightfall.css'), 'utf8');
const CANVAS_TOKENS = [
  ['get', 'Context'].join(''),
  ['fill', 'Rect'].join(''),
  ['put', 'ImageData'].join(''),
  ['draw', 'Image'].join(''),
];

function collectTypeScript(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTypeScript(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

function keyframeProperties(css: string): string[] {
  const properties: string[] = [];
  const pattern = /@keyframes\s+[\w-]+\s*\{/g;
  for (const match of css.matchAll(pattern)) {
    const start = match.index! + match[0].length;
    let depth = 1;
    let end = start;
    while (end < css.length && depth > 0) {
      if (css[end] === '{') {
        depth += 1;
      } else if (css[end] === '}') {
        depth -= 1;
      }
      end += 1;
    }
    const body = css.slice(start, end - 1);
    for (const property of body.matchAll(/([a-z-]+)\s*:/g)) {
      properties.push(property[1]!);
    }
  }
  return properties;
}

describe('app rendering boundary', () => {
  // Feature: nightfall, Property 2: App source and styles have no direct
  // flashing path.
  it('NF-R2-PT1/NF-R2-PT2: app source has no direct drawing path and effects reach pixels only through the compositor', {
    timeout: 30_000,
  }, () => {
    for (const file of collectTypeScript(SRC_DIR)) {
      const source = readFileSync(file, 'utf8');
      const display = relative(APP_ROOT, file);
      for (const token of CANVAS_TOKENS) {
        expect(source, `${display} must not draw directly`).not.toContain(token);
      }
      expect(source, `${display} must stay offline`).not.toMatch(
        /fetch\s*\(|XMLHttpRequest|sendBeacon/,
      );
      expect(source, `${display} must stay browser-only`).not.toMatch(/node:/);
    }

    const animated = keyframeProperties(CSS);
    expect(animated.length).toBeGreaterThan(0);
    for (const property of animated) {
      expect(property).toBe('transform');
    }
    expect(CSS).toContain('@media (prefers-reduced-motion: reduce)');

    fc.assert(
      fc.property(
        validConfigs,
        effectEvents.map((events) =>
          events.length > 0
            ? events
            : [{ kind: 'lightning', startMs: 0 } satisfies EffectEvent],
        ),
        (baseConfig, events) => {
          const config = {
            ...baseConfig,
            width: 48,
            height: 27,
            frameDurationMs: 1000 / 30,
          };
          const fake = createFakeCanvas(4, 4);
          const compositor = createCompositor(
            fake as unknown as HTMLCanvasElement,
            config,
          );

          for (const event of events) {
            registerEvent(compositor, event, config);
          }

          expect(fake.paintCount).toBe(0);
          const before = fake.snapshot();
          let previous = before;
          let changed = false;
          try {
            for (let timeMs = 0; timeMs <= 3000; timeMs += config.frameDurationMs) {
              compositor.render(timeMs);
              const current = fake.snapshot();
              changed ||= !framesEqual(previous, current);
              previous = current;
            }
          } finally {
            compositor.destroy();
          }

          expect(fake.paintCount).toBeGreaterThan(0);
          expect(framesEqual(before, previous)).toBe(false);
          expect(changed).toBe(true);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
