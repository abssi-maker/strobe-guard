# Structure

```
package.json            # workspace root; scripts delegate via pnpm --filter
pnpm-workspace.yaml     # packages/*, apps/*, tools/*
tsconfig.base.json      # shared strict compiler options; packages extend it
apps/
  nightfall/            # haunted browser game (planned)
  banshee-chat/         # party group chat between browser tabs (planned)
packages/
  strobe-guard/         # shared core (private, type: module)
    src/
      index.ts          # barrel: the only public entry point
      luminance.ts      # WCAG relative-luminance maths and thresholds
      frame.ts          # RgbaFrame type, createFrame/fillFrame/paintFrame
      flashMeter.ts     # FlashMeter: rolling-window general-flash counter
      lightning.ts      # renderLightning / renderLightningToCanvas
      glitch.ts         # renderGlitch / renderGlitchToCanvas
      random.ts         # mulberry32 seeded PRNG
    tests/
      *.test.ts          # unit tests (luminance, flashMeter)
      *.property.test.ts # fast-check property tests (lightning, glitch, combined)
      arbitraries.ts     # shared fast-check generators
      helpers.ts         # shared test helpers (framesEqual)
    vite.config.ts      # lib build + vitest config (test section lives here)
    tsconfig.json       # noEmit; includes src, tests, vite.config.ts
    tsconfig.build.json # declaration-only emit to dist/, src only
tools/                  # empty placeholder
```

## Shared core modules

The core grows one module per concern. In place today: luminance maths, frame helpers, the flash meter, and the lightning and glitch effects. Planned additions:

- **Effects compositor** — combines effects into a single frame of output.
- **Shared flash budget** — coordinates effects so combined output stays within the WCAG 2.3.1 flash limits.
- **Media checker** — checks GIFs against the WCAG 2.3.1 flash limits and produces a slowed version.
- **Ghost guide** — guide component used by the apps.

## Conventions

- **One module per concern** in `src/`; export public API only through `src/index.ts` using named exports, re-exporting types with `type`.
- **Frame-based rendering**: effects are pure functions `(frame, timeMs, events) => void` that mutate an `RgbaFrame` (row-major RGBA, 4 bytes/pixel, `Uint8ClampedArray`). Each effect also has a thin `*ToCanvas(context, ...)` convenience wrapper that allocates a frame and paints it.
- **Determinism**: effects seed `mulberry32` from event start times so the same event renders identically every frame. No `Math.random`, no wall-clock time.
- **Imports**: relative paths without extensions (`./frame`, `../src/glitch`); type-only imports use the inline `type` keyword (`import { type RgbaFrame } from './frame'`).
- **Code style**: 2-space indent, single quotes, semicolons, trailing commas. Explicit return types on exported functions. JSDoc on public API; comments explain the WCAG/maths reasoning, not the obvious.
- **Constants**: module-level `SCREAMING_SNAKE_CASE`; private class state uses TypeScript `private` fields.
- **Tests**: unit tests for exact known values, property tests for invariants (flash budget, non-vacuous rendering). Property tests use shared arbitraries from `tests/arbitraries.ts`, `numRuns: 100`, 30s timeout, and a fixed `seed` when a failure must be reproducible. Keep the "effect must actually render" guard so properties cannot pass vacuously.
- **Adding a package or app**: create it under `packages/` or `apps/` with its own `package.json`; it extends `tsconfig.base.json`. Root scripts delegate with `pnpm --filter <name>`. Apps depend on `strobe-guard` via the workspace.