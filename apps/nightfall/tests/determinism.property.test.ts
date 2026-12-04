import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import {
  type GameInput,
  type GameState,
  createInitialGameState,
  reduceGame,
} from '../src/logic/game';
import { type EffectEvent } from '../src/logic/effectEvents';
import { nonDecreasingTimes, objectId } from './arbitraries';

const LOGIC_DIR = fileURLToPath(new URL('../src/logic', import.meta.url));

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

function runTrace(
  times: readonly number[],
  objects: readonly string[],
  intensities: readonly number[],
): { states: GameState[]; events: EffectEvent[] } {
  const states: GameState[] = [];
  const events: EffectEvent[] = [];
  let state = createInitialGameState(strobeConfig, 7);
  let objectIndex = 0;
  let intensityIndex = 0;

  const apply = (input: GameInput): void => {
    const result = reduceGame(state, input, strobeConfig);
    state = result.state;
    states.push(state);
    events.push(...result.events);
  };

  apply({ type: 'start', atMs: 0 });
  for (const atMs of times) {
    if (objectIndex < objects.length) {
      apply({
        type: 'activateObject',
        objectId: objects[objectIndex++]!,
        atMs,
      });
    }
    if (intensityIndex < intensities.length) {
      apply({
        type: 'setStormIntensity',
        value: intensities[intensityIndex++]!,
        atMs,
      });
    }
    apply({ type: 'frame', atMs });
  }

  return { states, events };
}

describe('deterministic game logic', () => {
  // Feature: nightfall, Property 13: Game logic is DOM-free and deterministic.
  it('NF-R12-PT1: logic modules are DOM-free and repeated traces are identical', {
    timeout: 30_000,
  }, () => {
    const forbidden = [
      /document/,
      /window/,
      /requestAnimationFrame/,
      /Date\.now/,
      /performance\.now/,
      /Math\.random/,
    ];

    for (const file of collectTypeScript(LOGIC_DIR)) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        expect(source, `${file} must stay pure`).not.toMatch(pattern);
      }
    }

    fc.assert(
      fc.property(
        nonDecreasingTimes,
        fc.array(objectId, { maxLength: 30 }),
        fc.array(fc.integer({ min: 0, max: 100 }), { maxLength: 30 }),
        (times, objects, intensities) => {
          const first = runTrace(times, objects, intensities);
          const second = runTrace(times, objects, intensities);

          expect(second.states).toEqual(first.states);
          expect(second.events).toEqual(first.events);
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
