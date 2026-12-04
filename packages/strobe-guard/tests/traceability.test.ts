import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const TESTS_DIR = fileURLToPath(new URL('./', import.meta.url));
const TRACEABILITY_FILE_NAME = 'traceability.test.ts';
const COMBINED_BASELINE_PATH = join(TESTS_DIR, 'combined.property.test.ts');

/**
 * Requirements implemented by Tasks 1-9. R4 is intentionally absent: its
 * implementation and named tests belong to Task 10's Bugfix Spec.
 */
const NON_DEFERRED_REQUIREMENTS = ['R1', 'R2', 'R3', 'R5', 'R6', 'R7', 'R8', 'R9'] as const;
const DEFERRED_REQUIREMENTS = ['R4'] as const;

/** `it('name')` / `test("name")` declarations at the start of a line. */
const TEST_DECLARATION =
  /^[ \t]*(?:it|test)(?:\.[A-Za-z]+)*\s*\(\s*(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/gm;
/** Assertions that check a flash count or a full meter report. */
const FLASH_COUNT_ASSERTION =
  /maxFlashesInAnyWindow|maxGeneralPerSecond|maxRedPerSecond|\bexpectReport\s*\(/;
/** Calls that render effects or a composited frame. */
const RENDERED_OUTPUT = /\brender(?:Lightning|Glitch)\s*\(|\.render\s*\(/;
/** The non-vacuous guard: changed pixels must be observed first. */
const NON_VACUOUS_GUARD = /expect\s*\(\s*changed\b/;
const FRAMES_EQUAL_USE = /\bframesEqual\s*\(/;
const SHARED_HELPERS_IMPORT =
  /import\s*\{[^}]*\bframesEqual\b[^}]*\}\s*from\s*['"]\.\/helpers['"]/;
const FAST_CHECK_USE = /\bfc\.(?:assert|property|asyncProperty)\b/;

interface TestFile {
  readonly path: string;
  readonly source: string;
  readonly testNames: readonly string[];
}

interface TestDeclaration {
  readonly name: string;
  readonly start: number;
  readonly bodyStart: number;
}

interface TestBlock {
  readonly filePath: string;
  readonly name: string;
  readonly body: string;
  readonly source: string;
}

function collectTestFiles(directory: string): string[] {
  const files: string[] = [];
  const traceabilityPath = join(TESTS_DIR, TRACEABILITY_FILE_NAME);

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectTestFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts') && path !== traceabilityPath) {
      files.push(path);
    }
  }

  return files.sort();
}

function findTestDeclarations(source: string): TestDeclaration[] {
  const declarations: TestDeclaration[] = [];

  for (const match of source.matchAll(TEST_DECLARATION)) {
    const name = match[2];

    if (name === undefined) {
      continue;
    }

    declarations.push({
      name,
      start: match.index,
      bodyStart: match.index + match[0].length,
    });
  }

  return declarations;
}

function extractTestBlocks(filePath: string, source: string): TestBlock[] {
  const declarations = findTestDeclarations(source);

  return declarations.map((declaration, index) => {
    const next = declarations[index + 1];
    const end = next === undefined ? source.length : next.start;

    return {
      filePath,
      name: declaration.name,
      body: source.slice(declaration.bodyStart, end),
      source,
    };
  });
}

const TEST_FILES: readonly TestFile[] = collectTestFiles(TESTS_DIR).map((path) => {
  const source = readFileSync(path, 'utf8');

  return {
    path,
    source,
    testNames: findTestDeclarations(source).map(({ name }) => name),
  };
});

const TEST_BLOCKS: readonly TestBlock[] = TEST_FILES.flatMap((file) =>
  extractTestBlocks(file.path, file.source),
);

/** Blocks that render effects and assert a flash count on that rendered output. */
const RENDERED_FLASH_COUNT_BLOCKS: readonly TestBlock[] = TEST_BLOCKS.filter(
  (block) => RENDERED_OUTPUT.test(block.body) && FLASH_COUNT_ASSERTION.test(block.body),
);

function testFilesForRequirement(requirementId: string): TestFile[] {
  const pattern = new RegExp(`\\b${requirementId}\\b`);

  return TEST_FILES.filter((file) => file.testNames.some((name) => pattern.test(name)));
}

function propertyBlocksForRequirement(requirementId: string): TestBlock[] {
  const pattern = new RegExp(`\\b${requirementId}\\b`);

  return TEST_BLOCKS.filter(
    (block) => pattern.test(block.name) && FAST_CHECK_USE.test(block.body),
  );
}

describe('requirement traceability', () => {
  it('R10.1: every non-deferred requirement R1-R3 and R5-R9 has a named test', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 20: Requirement-linked tests are
    // discoverable.
    expect(TEST_FILES.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(fc.constantFrom(...NON_DEFERRED_REQUIREMENTS), (requirementId) => {
        const matchingFiles = testFilesForRequirement(requirementId);

        expect(
          matchingFiles.length,
          `${requirementId} has no test whose name includes ${requirementId}`,
        ).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it('R10.1: every non-deferred requirement has a linked fast-check property test', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 20: Requirement-linked tests are
    // discoverable.
    fc.assert(
      fc.property(fc.constantFrom(...NON_DEFERRED_REQUIREMENTS), (requirementId) => {
        const matchingBlocks = propertyBlocksForRequirement(requirementId);

        expect(
          matchingBlocks.length,
          `${requirementId} has no fast-check property test whose name includes ${requirementId}`,
        ).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it('R10.3: rendered-output flash-count properties use the shared non-vacuous guard', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 20: Requirement-linked tests are
    // discoverable. The guard must use the shared framesEqual helper and run
    // before the flash-count assertion, so blank frames cannot pass.
    expect(
      RENDERED_FLASH_COUNT_BLOCKS.length,
      'no rendered-output flash-count test blocks were discovered',
    ).toBeGreaterThan(0);

    fc.assert(
      fc.property(fc.constantFrom(...RENDERED_FLASH_COUNT_BLOCKS), (block) => {
        const label = `${relative(TESTS_DIR, block.filePath)} :: ${block.name}`;
        const guardIndex = block.body.search(NON_VACUOUS_GUARD);
        const framesEqualIndex = block.body.search(FRAMES_EQUAL_USE);
        const countIndex = block.body.search(FLASH_COUNT_ASSERTION);

        expect(
          SHARED_HELPERS_IMPORT.test(block.source),
          `${label} must import framesEqual from ./helpers`,
        ).toBe(true);
        expect(
          framesEqualIndex,
          `${label} must compare rendered frames with framesEqual`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          guardIndex,
          `${label} must assert a non-vacuous changed-pixel guard`,
        ).toBeGreaterThanOrEqual(0);
        expect(
          framesEqualIndex,
          `${label} must compute the changed guard with framesEqual`,
        ).toBeLessThan(guardIndex);
        expect(
          guardIndex,
          `${label} must assert the non-vacuous guard before the flash count`,
        ).toBeLessThan(countIndex);
      }),
      { numRuns: 100 },
    );
  });

  it('R10.5: R4 is deferred to Task 10 and excluded from the baseline scan', () => {
    // Requirement 4 stays in the spec but is delivered by the separate Bugfix
    // Spec. Naming it here keeps the omission visible; Task 10 removes this
    // deferral and requires named R4 tests.
    expect(DEFERRED_REQUIREMENTS).toEqual(['R4']);
    expect(NON_DEFERRED_REQUIREMENTS).not.toContain('R4');
    expect(
      testFilesForRequirement('R4'),
      'R4 must stay deferred until Task 10 adds its named budget tests',
    ).toEqual([]);
  });

  it('R10.5/R10.6: the combined baseline keeps fixed seed 1547233070 and its non-vacuous guard', () => {
    const source = readFileSync(COMBINED_BASELINE_PATH, 'utf8');

    // The expected-failing general property is preserved, not skipped, and
    // the seed keeps the shrunk counterexample reproducible for Task 10.
    expect(source).toMatch(/\bseed:\s*1547233070\b/);
    expect(source).toMatch(/\bnumRuns:\s*100\b/);
    expect(source).toMatch(/\bfc\.assert\s*\(/);
    expect(source).toMatch(/expect\s*\(\s*changed\s*\)\s*\.toBe\(true\)/);
    expect(source).toMatch(/maxFlashesInAnyWindow/);
    expect(source).not.toMatch(/\b(?:it|test)\.skip\s*\(/);
  });
});