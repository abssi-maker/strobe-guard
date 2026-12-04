import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';

const APP_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = join(APP_ROOT, 'src');
const DIST_INDEX = join(APP_ROOT, 'dist/index.html');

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
  return files.sort();
}

function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const pattern = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  for (const match of source.matchAll(pattern)) {
    specifiers.push(match[1]!);
  }
  return specifiers;
}

function builtAssetUrls(): string[] {
  const html = readFileSync(DIST_INDEX, 'utf8');
  const urls: string[] = [];
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const url = match[1]!;
    if (!url.startsWith('http') && !url.startsWith('data:') && !url.startsWith('#')) {
      urls.push(url);
    }
  }
  return urls;
}

beforeAll(() => {
  execFileSync('pnpm', ['build'], {
    cwd: APP_ROOT,
    stdio: 'pipe',
    timeout: 120_000,
  });
}, 120_000);

describe('Nightfall package and subfolder boundary', () => {
  // Feature: nightfall, Property 1: Nightfall stays inside the public package
  // and subfolder boundary.
  it('NF-R1-PT1: uses only public core imports and relative built assets', {
    timeout: 30_000,
  }, () => {
    const manifest = JSON.parse(
      readFileSync(join(APP_ROOT, 'package.json'), 'utf8'),
    ) as {
      name?: string;
      dependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    expect(manifest.name).toBe('nightfall');
    expect(manifest.dependencies?.['strobe-guard']).toBe('workspace:*');
    expect(manifest.scripts?.build).toContain('vite build');

    const tsconfig = readFileSync(join(APP_ROOT, 'tsconfig.json'), 'utf8');
    expect(tsconfig).toContain('../../tsconfig.base.json');
    const viteConfig = readFileSync(join(APP_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/base:\s*['"]\.\//);

    const sourceFiles = collectTypeScript(SRC_DIR);
    expect(sourceFiles.length).toBeGreaterThan(0);

    for (const file of sourceFiles) {
      const source = readFileSync(file, 'utf8');
      const display = relative(APP_ROOT, file);
      for (const specifier of importSpecifiers(source)) {
        expect(
          specifier === 'strobe-guard' || specifier.startsWith('.'),
          `${display} imports ${specifier}`,
        ).toBe(true);
      }
      expect(source, `${display} must stay browser-only`).not.toMatch(/node:/);
      expect(source, `${display} must stay offline`).not.toMatch(
        /fetch\s*\(|XMLHttpRequest|sendBeacon/,
      );
      for (const token of CANVAS_TOKENS) {
        expect(source, `${display} must not draw directly`).not.toContain(token);
      }
    }

    const assets = builtAssetUrls();
    expect(assets.length).toBeGreaterThan(0);

    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z0-9-]+$/), { minLength: 0, maxLength: 4 }),
        (segments) => {
          const subfolder = `/${segments.join('/')}${segments.length > 0 ? '/' : ''}`;
          const base = `https://example.test${subfolder}index.html`;
          for (const asset of assets) {
            const resolved = new URL(asset, base);
            expect(resolved.pathname.startsWith(subfolder)).toBe(true);
          }
        },
      ),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
