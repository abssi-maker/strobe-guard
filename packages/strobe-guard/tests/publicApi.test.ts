import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import * as publicApi from '../src/index';

const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = join(PACKAGE_ROOT, 'src');
const DIST_DIR = join(PACKAGE_ROOT, 'dist');

/** The only public runtime values allowed on the package entry point. */
const REQUIRED_PUBLIC_API = [
  { name: 'createCompositor', runtimeType: 'function' },
  { name: 'effects', runtimeType: 'object' },
  { name: 'createMeter', runtimeType: 'function' },
  { name: 'checkMedia', runtimeType: 'function' },
  { name: 'Ghost', runtimeType: 'function' },
] as const;

/**
 * Implementation names that must stay behind `src/index.ts`. The budget
 * boundary is included because it is reserved for Requirement 4 and exposes
 * no public runtime value (its interfaces are type-only).
 */
const INTERNAL_NAMES = [
  'FlashMeter',
  'renderLightning',
  'renderGlitch',
  'renderCandleFlicker',
  'createFrame',
  'fillFrame',
  'paintFrame',
  'relativeLuminance',
  'mulberry32',
  'FlashBudget',
  'BudgetContext',
  'budget',
] as const;

/** Internal modules that the barrel must not re-export, even type-only. */
const INTERNAL_MODULES = [
  'luminance',
  'frame',
  'flashMeter',
  'random',
  'lightning',
  'glitch',
  'candleFlicker',
  'budget',
] as const;

/** Platform APIs that must never appear in shipped browser source. */
const FORBIDDEN_SOURCE_PATTERNS = [
  { label: 'node: import', pattern: /\bnode:/ },
  { label: 'CommonJS require(', pattern: /\brequire\s*\(/ },
  { label: 'fetch(', pattern: /\bfetch\s*\(/ },
  { label: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ },
] as const;

function collectTypeScriptFiles(directory: string): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectTypeScriptFiles(path));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(path);
    }
  }

  return files.sort();
}

const SOURCE_FILES = collectTypeScriptFiles(SRC_DIR);
const api = publicApi as unknown as Record<string, unknown>;

// The build smoke tests need a fresh dist/. Running the documented build here
// keeps `pnpm test` self-contained on a clean checkout, where dist/ is ignored.
beforeAll(() => {
  execFileSync('pnpm', ['build'], {
    cwd: PACKAGE_ROOT,
    stdio: 'pipe',
    timeout: 120_000,
  });
}, 120_000);

describe('R9.1/R9.2: public API surface', () => {
  it('R9.1/R9.2: exposes exactly the five-value API and no internal names', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 17: The public surface is exactly
    // the five-value API.
    expect(SOURCE_FILES.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(fc.constantFrom(...REQUIRED_PUBLIC_API), ({ name, runtimeType }) => {
        expect(api[name], `missing public export ${name}`).toBeDefined();
        expect(typeof api[name], `public export ${name} runtime type`).toBe(runtimeType);
      }),
      { numRuns: 100 },
    );

    // The barrel is exactly these five keys, not a superset.
    expect(Object.keys(publicApi).sort()).toEqual(
      REQUIRED_PUBLIC_API.map(({ name }) => name).sort(),
    );

    // The `effects` namespace itself is part of the public surface.
    expect(typeof publicApi.effects.lightning).toBe('function');
    expect(typeof publicApi.effects.glitch).toBe('function');
    expect(Object.keys(publicApi.effects).sort()).toEqual([
      'candleFlicker',
      'glitch',
      'lightning',
    ]);
  });

  it('R9.2: internal names and budget boundary are absent from the barrel', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 17: The public surface is exactly
    // the five-value API.
    fc.assert(
      fc.property(fc.constantFrom(...INTERNAL_NAMES), (name) => {
        expect(name in api, `internal name ${name} must not be exported`).toBe(false);
      }),
      { numRuns: 100 },
    );

    const barrelSource = readFileSync(join(SRC_DIR, 'index.ts'), 'utf8');

    for (const moduleName of INTERNAL_MODULES) {
      expect(
        barrelSource,
        `src/index.ts must not re-export internal module ./${moduleName}`,
      ).not.toMatch(new RegExp(`from\\s+['\"]\\./${moduleName}(?:\\.js)?['\"]`));
    }
  });
});

describe('R9.3/R9.4: browser-only, offline package', () => {
  it('R9.3: shipped source contains no Node or network APIs', { timeout: 30_000 }, () => {
    // Feature: strobe-guard-core, Property 18: Shipped source is browser-only
    // and offline.
    expect(SOURCE_FILES.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(
        fc.constantFrom(...SOURCE_FILES),
        fc.constantFrom(...FORBIDDEN_SOURCE_PATTERNS),
        (filePath, { label, pattern }) => {
          const source = readFileSync(filePath, 'utf8');
          const displayPath = relative(PACKAGE_ROOT, filePath);

          expect(source, `${displayPath} must not contain ${label}`).not.toMatch(pattern);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('R9.4: builds one ES module with declarations and the bundled fallback', () => {
    const distEntries = readdirSync(DIST_DIR);
    const jsFiles = distEntries.filter((entry) => entry.endsWith('.js'));

    expect(jsFiles).toEqual(['index.js']);
    expect(distEntries).toContain('index.d.ts');

    const bundle = readFileSync(join(DIST_DIR, 'index.js'), 'utf8');

    // gifuct-js is bundled, not left as a runtime import.
    expect(bundle).toMatch(/parseGIF/);
    expect(bundle).toMatch(/decompressFrames/);
    expect(bundle).not.toMatch(/from\s+['"]gifuct-js['"]/);
    expect(bundle).not.toMatch(/\brequire\s*\(/);

    const declarations = readFileSync(join(DIST_DIR, 'index.d.ts'), 'utf8');

    for (const { name } of REQUIRED_PUBLIC_API) {
      expect(declarations).toContain(name);
    }
  });

  it('R9.4: the package ships with no runtime dependencies', () => {
    const manifest = JSON.parse(
      readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8'),
    ) as {
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };

    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.peerDependencies ?? {}).toEqual({});
    expect(manifest.optionalDependencies ?? {}).toEqual({});

    // The fallback decoder is development-only and bundled by Vite.
    expect(manifest.devDependencies?.['gifuct-js']).toBeDefined();
  });
});