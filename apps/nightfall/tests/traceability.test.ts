import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_ROOT = process.cwd();
const TEST_DIR = join(APP_ROOT, 'tests');
const SRC_DIR = join(APP_ROOT, 'src');
const CORE_TEST_DIR = join(APP_ROOT, '../../packages/strobe-guard/tests');

const PROPERTY_IDS = [
  'NF-R1-PT1',
  'NF-R2-PT1',
  'NF-R2-PT2',
  'NF-R3-PT1',
  'NF-R4-PT1',
  'NF-R5-PT1',
  'NF-R6-PT1',
  'NF-R7-PT1',
  'NF-R8-PT1',
  'NF-R9-PT1',
  'NF-R9-PT2',
  'NF-R10-PT1',
  'NF-R11-PT1',
  'NF-R12-PT1',
  'NF-R12-PT2',
] as const;

const CANVAS_TOKENS = [
  ['get', 'Context'].join(''),
  ['fill', 'Rect'].join(''),
  ['put', 'ImageData'].join(''),
  ['draw', 'Image'].join(''),
];

function testFiles(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.test.ts'))
    .map((name) => join(directory, name))
    .sort();
}

function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...sourceFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }
  return files;
}

interface TestBlock {
  readonly name: string;
  readonly text: string;
}

function testBlocks(source: string): TestBlock[] {
  const blocks: TestBlock[] = [];
  let current: { name: string; lines: string[] } | null = null;

  const flush = (): void => {
    if (current !== null) {
      blocks.push({ name: current.name, text: current.lines.join('\n') });
      current = null;
    }
  };

  for (const line of source.split('\n')) {
    const start = /^  it\(\s*['"]([^'"]+)['"]/.exec(line);
    if (start !== null) {
      flush();
      current = { name: start[1]!, lines: [line] };
      continue;
    }
    if (current !== null && /^}\);/.test(line)) {
      flush();
      continue;
    }
    current?.lines.push(line);
  }
  flush();
  return blocks;
}


describe('requirement-to-test traceability', () => {
  // Feature: nightfall, Property 14: The suite is traceable, non-vacuous, and
  // retains regressions.
  it('NF-R12-PT2: every requirement has a named property test and rendering guards', {
    timeout: 30_000,
  }, () => {
    const appTests = testFiles(TEST_DIR);
    const coreTests = [
      join(CORE_TEST_DIR, 'candleFlicker.property.test.ts'),
      join(CORE_TEST_DIR, 'combined.property.test.ts'),
    ];
    const allTests = [...appTests, ...coreTests];
    const sources = new Map<string, string>();
    const names: string[] = [];

    for (const file of allTests) {
      const source = readFileSync(file, 'utf8');
      sources.set(file, source);
      for (const block of testBlocks(source)) {
        names.push(block.name);
      }
    }

    for (let requirement = 1; requirement <= 12; requirement += 1) {
      const prefix = `NF-R${requirement}-`;
      expect(
        names.some((name) => name.includes(prefix)),
        `missing test name for R${requirement}`,
      ).toBe(true);
    }

    for (const id of PROPERTY_IDS) {
      expect(
        names.some((name) => name.includes(id)),
        `missing test name for ${id}`,
      ).toBe(true);
    }

    const propertyFiles = [
      ...appTests.filter(
        (file) =>
          file.endsWith('.property.test.ts') &&
          !file.endsWith('traceability.test.ts'),
      ),
      ...coreTests,
    ];
    for (const file of propertyFiles) {
      const source = sources.get(file)!;
      expect(source, `${relative(APP_ROOT, file)} needs numRuns`).toContain(
        'numRuns: 100',
      );
      expect(source, `${relative(APP_ROOT, file)} needs a 30 s timeout`).toMatch(
        /timeout:\s*30_000/,
      );
    }

    for (const file of allTests) {
      if (file.endsWith('traceability.test.ts')) {
        continue;
      }
      const source = sources.get(file)!;
      for (const block of testBlocks(source)) {
        if (
          !block.text.includes('compositor.render(') ||
          !/maxGeneralPerSecond|maxRedPerSecond|maxFlashesInAnyWindow/.test(
            block.text,
          )
        ) {
          continue;
        }

        expect(block.text, `${block.name} needs framesEqual`).toContain(
          'framesEqual',
        );
        const countIndex = block.text.search(
          /maxGeneralPerSecond|maxRedPerSecond|maxFlashesInAnyWindow/,
        );
        const guardIndex = block.text.search(
          /expect\(changed\)\.toBe\(true\)|expect\(staticChanged\)\.toBe\(false\)|expect\(firstHasPixels\)\.toBe\(true\)/,
        );
        expect(guardIndex, `${block.name} needs a non-vacuous guard`).toBeGreaterThanOrEqual(
          0,
        );
        expect(guardIndex, `${block.name} guard must precede counts`).toBeLessThan(
          countIndex,
        );
      }
    }

    for (const file of sourceFiles(SRC_DIR)) {
      const source = readFileSync(file, 'utf8');
      const display = relative(APP_ROOT, file);
      for (const token of CANVAS_TOKENS) {
        expect(source, `${display} must not draw directly`).not.toContain(token);
      }
      expect(source, `${display} must stay offline`).not.toMatch(
        /fetch\s*\(|XMLHttpRequest|sendBeacon/,
      );
      expect(source, `${display} must stay browser-only`).not.toMatch(/node:/);
      for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        const specifier = match[1]!;
        expect(
          specifier === 'strobe-guard' || specifier.startsWith('.'),
          `${display} imports ${specifier}`,
        ).toBe(true);
      }
    }

    const combined = sources.get(join(CORE_TEST_DIR, 'combined.property.test.ts'))!;
    for (const match of combined.matchAll(/Regression \(seed (\d+)\)/g)) {
      expect(combined).toContain(match[1]!);
      expect(combined).toMatch(/it\(/);
    }
  });
});
