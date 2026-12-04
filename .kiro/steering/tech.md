# Tech

## Platform

Browser only: no backend, no API keys, no network calls. Library code targets browser canvas APIs (`HTMLCanvasElement`, `OffscreenCanvas`, 2D contexts) and must stay free of Node-only APIs. Tests run in Node via Vitest, but nothing shipped may depend on a server.

## Stack

- **Monorepo**: pnpm workspace (`pnpm@10.3.0` via `packageManager` in root `package.json`). Globs: `packages/*`, `apps/*`, `tools/*`.
- **Language**: TypeScript 7, `strict` plus `noUncheckedIndexedAccess`, `noImplicitOverride`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules`. Target ES2022, ESNext modules, Bundler resolution.
- **Build**: Vite 8 library mode, ES modules only, entry `src/index.ts`. Declarations emitted separately by `tsc -p tsconfig.build.json`.
- **Tests**: Vitest 5 (`environment: node`, includes `tests/**/*.test.ts`) and fast-check 4 for property-based tests.
- **Runtime dependencies**: none. Everything is a devDependency; the library ships as one ES module plus `.d.ts` files from `dist/`.

## Commands

Run from the repo root:

- `pnpm build` — builds the `strobe-guard` package (Vite bundle + declarations).
- `pnpm test` — runs the full Vitest suite once (`vitest run`).
- `pnpm --filter <name> <script>` — run any workspace package script from the root.

Run from `packages/strobe-guard`:

- `pnpm test:watch` — Vitest in watch mode.
- `pnpm typecheck` — `tsc --noEmit` over `src`, `tests`, and `vite.config.ts`.

## Known test state

`pnpm test` currently exits non-zero: `tests/combined.property.test.ts` fails by design (fixed fast-check seed `1547233070`, shrunk counterexample reproducible). The other 4 test files pass. Treat a failure in that one file as expected; failures anywhere else are real regressions.