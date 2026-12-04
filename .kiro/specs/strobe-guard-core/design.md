# Design Document

## Overview

This design extends `packages/strobe-guard` from a set of internal rendering and metering primitives into the shared browser core described in `requirements.md`, while keeping the package theme-neutral, deterministic, and browser-only. The existing luminance maths, frame helpers, `FlashMeter`, `mulberry32`, `renderLightning`, and `renderGlitch` remain the implementation foundation; new code composes them rather than replacing them.

The feature adds five public capabilities, exposed through `src/index.ts` as the only public entry point:

- `createCompositor(canvas, config)` owns the screen canvas, applies effects to one shared `RgbaFrame` in registration order, paints only the composited frame, and renders static frames when reduced motion is requested.
- `effects.lightning({ startMs })` and `effects.glitch({ startMs, durationMs })` create deterministic `Effect` values whose rendering is delegated to the existing effect renderers.
- `createMeter(canvas)` measures the composited canvas output once per rendered frame and returns the stable `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }` report.
- `checkMedia(file)` decodes GIFs locally, measures them with the same meter engine, and returns `{ report, slowedVersion? }`.
- `Ghost` renders a theme-neutral, styleable guide with one sentence and one next action.

The shared flash budget (Requirement 4) is explicitly out of scope for implementation in this feature. Only its module boundary is reserved. Requirement 4 is the final task in the sequencing plan and is handed to a separate Bugfix Spec. Until that spec lands, `tests/combined.property.test.ts` remains an expected failure with fixed seed `1547233070`; this design does not propose a fix for its counterexample.

### Requirements traceability summary

| Requirement | Design owner |
| --- | --- |
| R1 Combined output | Compositor + meter; enforcement deferred to R4 |
| R2 Combined-output measurement | Compositor canvas ownership, frame-session sampling |
| R3 Meter report | `meter.ts` report engine over `flashMeter.ts` |
| R4 Shared flash budget | `budget.ts` boundary only; separate Bugfix Spec |
| R5 GIF media check | `media.ts` local decode + shared meter engine |
| R6 Slowed version | `media.ts` duration rewrite + verification |
| R7 Ghost guide | `ghost.ts` message model and DOM component |
| R8 Reduced motion | Compositor motion preference and static effect rendering |
| R9 Public API and browser platform | `index.ts` barrel, module boundaries, build config |
| R10 Verification and traceability | `tests/referenceMeter.ts`, per-module test files |

## Architecture

### Module map

One source file owns each concern. Existing files stay internal implementation modules; only the five public values (and their supporting public types) are re-exported from `src/index.ts`.

| File | Visibility | Responsibility |
| --- | --- | --- |
| `src/index.ts` | Public barrel | Re-exports `createCompositor`, `effects`, `createMeter`, `checkMedia`, `Ghost`, and public types. No internal module re-exports. |
| `src/compositor.ts` | Public via barrel | Canvas ownership, shared frame, effect registration, render/paint, reduced-motion mode, canvas frame session. |
| `src/effects.ts` | Public via barrel | `effects` namespace and the `Effect` value type. Delegates to `lightning.ts` / `glitch.ts`. |
| `src/meter.ts` | Public via barrel | `createMeter`, report assembly, rolling red-flash counter, area accounting, shared internal `MeterEngine` used by media. |
| `src/media.ts` | Public via barrel | `checkMedia`, ImageDecoder/fallback decode, local frame compositing, GIF duration rewrite, slowdown verification. |
| `src/ghost.ts` | Public via barrel | `Ghost` guide component and pure message model. |
| `src/budget.ts` | Internal, reserved | Requirement 4 boundary only. Not implemented by this feature. |
| `src/luminance.ts` | Internal | Existing WCAG luminance maths. |
| `src/frame.ts` | Internal | Existing `RgbaFrame`, `createFrame`, `fillFrame`, `paintFrame`. |
| `src/flashMeter.ts` | Internal | Existing general-flash state machine, extended only with worst-window bookkeeping. |
| `src/lightning.ts` | Internal | Existing deterministic lightning renderer. |
| `src/glitch.ts` | Internal | Existing deterministic glitch renderer. |
| `src/random.ts` | Internal | Existing `mulberry32` PRNG. |

### Runtime data flow

```mermaid
flowchart LR
  App[App screens and logic] -->|effects.* + add| C[Compositor]
  C -->|shared RgbaFrame| E[Effect renderers]
  C -->|paintFrame once per render| CV[(Owned screen canvas)]
  CV -->|getImageData once per render| M[Meter]
  M -->|MeterReport| App
  M -->|MeterReport| G[Ghost]
  RM[prefers-reduced-motion] --> C
  File[GIF Blob] --> MC[checkMedia]
  MC -->|decoded RGBA frames + durations| ME[MeterEngine]
  ME -->|MeterReport| MC
  MC -->|slowedVersion? Blob| App
  B[FlashBudget boundary - R4] -.reserved.-> C
```

A render step is synchronous and deterministic:

1. The app calls `compositor.render(timestampMs)`.
2. The compositor resolves the current reduced-motion flag (media-query listener state, or the explicit config override).
3. The shared frame is reset to opaque black. In normal mode, each registered effect's `render` runs in registration order against that same frame. In reduced-motion mode, each effect's `renderStatic` runs instead, using a fixed per-effect time so output is identical at every sample time.
4. The compositor paints the shared frame to its canvas exactly once via `paintFrame`. There is no other public paint path.
5. The canvas frame session notifies subscribed meters. Each meter reads the composited canvas once with `getImageData`, feeds the shared `MeterEngine`, and updates its report. Sampling individual effects is not possible through the public API.

### Canvas frame session

`createCompositor(canvas, config)` and `createMeter(canvas)` must cooperate without adding a sixth public export. A module-private `WeakMap<HTMLCanvasElement | OffscreenCanvas, FrameSession>` in `compositor.ts` holds the render listeners for a canvas. `createMeter(canvas)` obtains the same session through an internal `subscribeToFrames(canvas, listener)` function.

- A session is created lazily by whichever of `createCompositor` / `createMeter` runs first.
- After painting, the compositor calls each listener synchronously. A meter therefore samples exactly once per rendered frame, including frames where no effects are active.
- `compositor.destroy()` unsubscribes the compositor's own listeners; `meter.reset()` clears measurement history but keeps the subscription. There is no public API that paints to the canvas, satisfying R2.2 and R2.4.
- The media checker does not use a canvas session. It feeds decoded frames directly to the same `MeterEngine`, with timestamps accumulated from frame durations.

### Effect model

`Effect` is an opaque public value. Its render methods are hidden behind internal symbols declared in `effects.ts`, so the `.d.ts` surface does not invite apps to implement effects or import `RgbaFrame`.

```ts
export type EffectKind = 'lightning' | 'glitch';

export interface Effect {
  readonly kind: EffectKind;
  readonly startMs: number;
  readonly durationMs: number;
}
```

Internally, an `Effect` also carries two symbol-keyed functions:

```ts
interface EffectImpl extends Effect {
  [renderEffect](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
  [renderStaticEffect](frame: RgbaFrame): void;
}
```

`effects.lightning({ startMs })` creates an effect with `durationMs = LIGHTNING_STRIKE_DURATION_MS`; its render function calls `renderLightning(frame, timeMs, [strike])`. `effects.glitch({ startMs, durationMs })` calls `renderGlitch(frame, timeMs, [interval], frameDurationMs)`. Existing seeded randomness (`mulberry32` from `startMs`) preserves determinism, and no wall-clock or `Math.random` source is introduced.

`renderStatic` calls the same renderer at a fixed time `startMs + durationMs / 2`. This chooses a representative, non-pulse point in the effect, avoids the glitch's opening white band, and is constant across samples. Static output is not required to be dark; it is required to be unchanging, so the meter counts zero flashes.

### Meter architecture

`meter.ts` separates the public `Meter` from a pure `MeterEngine`:

- `Meter` owns the canvas subscription, reads `getImageData` once per frame, and delegates to the engine.
- `MeterEngine` accepts `(rgba, width, height, timestampMs)` samples and returns a report. It is constructed with the canvas/frame dimensions so area scaling is fixed per measurement session. The media checker constructs its own engine for the GIF dimensions.
- General flashes are counted by the existing `FlashMeter` state machine. It is extended internally to remember the earliest-occurring Rolling_One_Second_Window that attains the maximum General_Flash count; later windows tied at that maximum do not replace it, and no counting semantics change.
- Red flashes are counted by a private `RedFlashTracker` in `meter.ts`.
- Flashing area is accumulated by a private `AreaTracker` in `meter.ts`.

The engine keeps the meter rules in one place, so rendered output and GIF media are measured identically (R5.2).

### Media architecture

`media.ts` has three stages:

1. **Decode** the source `Blob` into `{ rgba, durationMs }` frames. Use `ImageDecoder` where `ImageDecoder.isTypeSupported('image/gif')` succeeds, otherwise a statically imported fallback GIF decoder. Both paths preserve frame order and durations.
2. **Measure** by feeding frames to a `MeterEngine` at cumulative timestamps `t_0 = 0`, `t_{n+1} = t_n + durationMs_n`.
3. **Slow down** only when the report has `maxGeneralPerSecond > 3` or `maxRedPerSecond > 3`, and `areaExceeded` is true. Rewrite GIF frame durations, re-decode and re-measure, and return the verified `Blob` as `slowedVersion`. Frame-count, frame-order, frame-content, and duration-extension guarantees apply only when a `Slowed_Version` is actually returned (`slowed_version_returned`), never to a report-only result.

For a returned `Slowed_Version`, slowdown does not re-encode image data. A small internal GIF block parser locates each frame's Graphic Control Extension (GCE), clones it, and writes a new delay while leaving image descriptors, palettes, and LZW data byte-for-byte intact. Frames missing a GCE receive one. Consequently, whenever `slowed_version_returned` holds, the returned GIF preserves the source frame count, frame order, and frame content exactly; each duration is greater than or equal to the source duration with at least one strictly greater, rather than dropping or merging frames (R6.2). When `checkMedia` returns only `{ report }`, these Slowed_Version guarantees do not apply.

### Ghost architecture

`ghost.ts` splits a pure message model from DOM rendering:

- `buildGhostMessage(report: MeterReport): GhostMessage` returns exactly `{ sentence, action, status }`. It is pure and is the main property-test target.
- `Ghost` renders that model into a shadow root. It uses no app-specific styling and exposes CSS custom properties and `part` attributes.

### Budget boundary (deferred)

This feature reserves `src/budget.ts` as the only place that may adjust effect timing or intensity. The intended internal contract is:

```ts
export interface BudgetContext {
  readonly width: number;
  readonly height: number;
  readonly meter: MeterEngine;
}

export interface FlashBudget {
  /** Returns adjusted effects. Must preserve effect count and order. */
  adjust(effects: readonly Effect[], context: BudgetContext): readonly Effect[];
}
```

No adjustment algorithm, softening rule, or overrun strategy is designed here. The compositor is structured so the future budget can be invoked at one point between registration and rendering, but this feature leaves effect timing untouched. The handoff is the final task and belongs to the Bugfix Spec seeded with the `combined.property.test.ts` counterexample.

### Implementation sequencing (for later task generation)

At most ten top-level tasks are needed. Requirement 4 must remain last.

1. Reshape `src/index.ts` to the five-export API and add shared public types.
2. Add `effects.ts` wrappers over the existing deterministic renderers.
3. Add `compositor.ts` with canvas ownership, shared-frame composition, and frame-session metering.
4. Add `meter.ts` with the report, red-flash tracking, area accounting, and the internal engine.
5. Add reduced-motion static rendering and preference-change handling.
6. Add `media.ts` GIF decoding and `checkMedia` reporting.
7. Add GIF duration rewriting and verified slowed versions.
8. Add `ghost.ts` message model, component, and styling hooks.
9. Add the independent reference model, per-module property tests, fixtures, and traceability checks.
10. **Requirement 4 only:** shared flash budget, delivered later through a separate Bugfix Spec. Preserve the expected failing `combined.property.test.ts` baseline until then.

## Components and Interfaces

### Public API

The barrel exports five values. Supporting types are exported with `type` and do not expose internal modules such as `FlashMeter`, `RgbaFrame`, or the renderers.

```ts
export { createCompositor, type Compositor, type StrobeConfig } from './compositor';
export { effects, type Effect, type EffectKind } from './effects';
export { createMeter, type Meter, type MeterReport, type FlashWindow } from './meter';
export { checkMedia, type MediaCheckResult } from './media';
export { Ghost, type GhostOptions, type GhostMessage } from './ghost';
```

### `createCompositor(canvas, config)`

```ts
export interface StrobeConfig {
  /** Canvas backing-store size. Also the frame size used by effects. */
  readonly width: number;
  readonly height: number;
  /** Frame duration used by effects; default 1000 / 60. */
  readonly frameDurationMs?: number;
  /** Force reduced motion on/off. When omitted, follow matchMedia. */
  readonly reducedMotion?: boolean;
  /** Effects registered before any add() calls, in order. */
  readonly effects?: readonly Effect[];
  /** Reserved for R4; ignored until the budget lands. */
  readonly budget?: Record<string, never>;
}

export interface Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly reducedMotion: boolean;
  add(effect: Effect): void;
  render(timestampMs: number): void;
  destroy(): void;
}
```

Behaviour:

- Construction validates `width`/`height` through `createFrame` (positive integers) and assigns the canvas backing-store size. A missing 2D context throws `CompositorError`.
- `add(effect)` validates the effect's internal symbol methods; a forged or foreign object throws `TypeError`. Effects are stored in insertion order, including duplicates, so R4 can preserve count.
- `render` resets the shared frame to opaque black, applies effects in order, paints once, then notifies frame listeners. A non-finite or decreasing timestamp throws `RangeError` before any paint.
- The compositor computes effect `frameDurationMs` from config, not from wall-clock deltas, preserving deterministic glitch pulses.
- When `config.reducedMotion` is absent, the compositor uses `globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')`. The `change` listener only updates a flag; the next `render` call observes it, satisfying R8.3 without reloads. If `matchMedia` is unavailable, reduced motion defaults to false.
- `destroy()` removes the media-query listener and canvas session state. It does not clear the canvas.

### `effects`

```ts
export const effects: {
  lightning(options: { readonly startMs: number }): Effect;
  glitch(options: { readonly startMs: number; readonly durationMs: number }): Effect;
};
```

Validation is intentionally small: `startMs` must be finite and non-negative; `durationMs` must be finite and positive. Invalid values throw `RangeError` at creation. The factories return frozen objects.

### `createMeter(canvas)`

```ts
export interface FlashWindow {
  readonly startMs: number;
  readonly endMs: number;
}

export interface MeterReport {
  readonly maxGeneralPerSecond: number;
  readonly maxRedPerSecond: number;
  readonly areaExceeded: boolean;
  readonly window: FlashWindow;
}

export interface Meter {
  /** Manual/deterministic sampling. The compositor also drives this once per paint. */
  sample(timestampMs: number): void;
  report(): MeterReport;
  reset(): void;
}
```

`createMeter` subscribes to the canvas frame session and returns a `Meter`. Manual `sample(timestampMs)` reads the canvas once and is used by synthetic tests; the automatic path calls the same method. It reads width and height from the canvas at construction.

General-flash counting reuses `FlashMeter`. The only extension to `flashMeter.ts` is:

- `maxWindow` is initialised on the first sample to `{ startMs: t0, endMs: t0 + windowMs }`.
- Whenever `lastCount > maxFlashes`, `maxWindow` becomes `{ startMs: timestampMs - windowMs, endMs: timestampMs }`.
- When multiple Rolling_One_Second_Windows tie for the greatest General_Flash count, `Meter_Report.window` is the earliest-occurring window among the ties; equal later counts do not replace it.
- `reset()` restores the uninitialised state.

The rolling window is the closed interval `[t - 1000, t]` at each sample, matching the existing `FlashMeter` cutoff behaviour. A flash pair is timestamped at the sample that completes its second transition.

Red tracking uses the following per-frame aggregate:

1. Mean 8-bit `R`, `G`, `B` over the frame; `redRatio = R / (R + G + B)`, or `0` when the sum is zero.
2. Mean linear-light RGB, converted to CIE 1976 UCS chromaticity:

   ```text
   X = 0.4124 R + 0.3576 G + 0.1805 B
   Y = 0.2126 R + 0.7152 G + 0.0722 B
   Z = 0.0193 R + 0.1192 G + 0.9505 B
   u' = 4X / (X + 15Y + 3Z)
   v' = 9Y / (X + 15Y + 3Z)
   ```

   A zero denominator maps to `(0, 0)`.
3. A red transition occurs when `redRatio >= 0.8` changes boolean state between consecutive samples. Entering red is direction `+1`; leaving is `-1`. Consecutive transitions with opposite directions form one non-overlapping candidate pair, exactly like general-flash pairing.
4. A candidate pair counts as one red flash when at least one of its two transitions has CIE 1976 UCS Euclidean distance `> 0.2` between its endpoint states. The pair is timestamped at the second transition. Both transitions are consumed.

The boolean saturated-red state is deliberately used instead of raw ratio deltas: it follows the WCAG wording "to or from a state" and avoids pairing a real red transition with an irrelevant sub-threshold colour wiggle. The `0.8` ratio and `0.2` chromaticity edges are explicit constants in both the implementation and the independent reference model.

Area tracking is a per-sample spatial measure, not a mean-luminance measure:

- For each pixel, compute relative luminance in the previous and current frame.
- A pixel is flashing in this sample when `min(Lprevious, Lcurrent) < 0.8` and `|Lcurrent - Lprevious| >= 0.1`.
- `flashingPixels` is the count of such pixels.
- The scaled reference area is `(341 * width / 1024) * (256 * height / 768)`.
- `areaExceeded` latches true when any sample has `flashingPixels > scaledReferenceArea`, and resets only with `meter.reset()`.
- The first sample has no previous frame and therefore no flashing pixels.

This treats the WCAG rectangle as an area budget scaled to the canvas, matching R3.4. Localised flashes that stay inside the scaled rectangle are visible to this tracker even when the frame-mean general-flash counter sees no significant change.

A pass is derived from the report by one shared internal predicate, used by Ghost and later by the budget:

```ts
const withinLimits =
  (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) || !report.areaExceeded;
```

### `checkMedia(file)`

```ts
export interface MediaCheckResult {
  readonly report: MeterReport;
  readonly slowedVersion?: Blob;
}

export function checkMedia(file: Blob): Promise<MediaCheckResult>;
```

Decode path selection:

```ts
const canUseImageDecoder =
  typeof globalThis.ImageDecoder === 'function' &&
  (await globalThis.ImageDecoder.isTypeSupported?.('image/gif')) !== false;
```

- ImageDecoder path: `new ImageDecoder({ data: await file.arrayBuffer(), type: 'image/gif' })`, await `tracks.ready`, iterate `selectedTrack.frameCount`, and call `decode({ frameIndex })`. Draw each `VideoFrame` to an `OffscreenCanvas` (or a detached `HTMLCanvasElement` fallback), read `ImageData`, and use `frame.duration` (microseconds) as the frame duration. Close each frame and the decoder. If `duration` is null or zero, use the GIF-normalised 100 ms default.
- Fallback path: statically import the small GIF decoder (`gifuct-js`, a devDependency bundled by Vite so the package still ships with no runtime dependency). Decompress frames and composite each patch into a full RGBA buffer in plain TypeScript, honouring GIF disposal methods 0–3 and binary transparency. This path needs no canvas, so it works in the Node test environment.
- Durations in both paths are normalised to milliseconds; a raw zero/absent delay is treated as 100 ms, matching common browser GIF behaviour. No `fetch`, XHR, or other network API is used; `Blob.arrayBuffer()` is the only input read.

Measurement timestamps are cumulative frame start times. The first frame is sampled at `0`; the next is sampled at the sum of preceding durations. Frames are constant between samples, so this is equivalent to sampling every displayed frame.

Slowdown algorithm:

1. If both counters are `<= 3` or `areaExceeded` is false, return `{ report }` with no `slowedVersion` (R6.3).
2. Compute an initial factor `max(1, maxGeneralPerSecond / 3, maxRedPerSecond / 3)`.
3. Rewrite each source duration as `max(10, ceil(durationMs * factor / 10) * 10)` ms, encode it in the GCE's 10 ms units, and leave all other bytes intact.
4. Re-decode and re-measure the rewritten bytes. If it passes, return a `Blob` of type `image/gif` as `slowedVersion`.
5. Otherwise double the factor and retry, up to a deterministic bound. The bound includes the factor that makes every frame longer than 1000 ms, at which point no rolling one-second window can contain two transitions. Delays are capped at the GIF maximum of 655350 ms; if that cap prevents a pass, throw `MediaSlowdownError` rather than returning an unverified file.

The report returned alongside `slowedVersion` is the source report, not the slowed report; the caller can verify the improvement by calling `checkMedia` on the returned blob.

The frame-preservation contract is scoped by `slowed_version_returned`: the frame-count, frame-order, frame-content, and duration-extension guarantees apply only when the result actually contains a `slowedVersion`. A result containing only `report` carries none of those guarantees. Every returned `slowedVersion` is re-decoded and re-measured before return; an unverified or still-over-limit version is never returned.

### `Ghost`

```ts
export interface GhostMessage {
  readonly status: 'pass' | 'fail';
  readonly sentence: string;
  readonly action: string;
}

export interface GhostOptions {
  /** Element that receives the ghost. A div is created when omitted. */
  readonly host?: HTMLElement;
  /** Injected for tests; defaults to globalThis.document. */
  readonly document?: Document;
}

export class Ghost {
  constructor(options?: GhostOptions);
  readonly element: HTMLElement;
  update(report: MeterReport): void;
  destroy(): void;
}
```

Message content:

- The sentence always includes the phrase `checks against the WCAG 2.3.1 flash limits`, the general and red counters, the worst window in seconds, and the area status. Example pass: `This scene checks against the WCAG 2.3.1 flash limits: 2 general and 1 red flash in the worst one-second window; the flashing area is within the reference rectangle.` Example fail: `This scene checks against the WCAG 2.3.1 flash limits: 4 general and 0 red flashes in the worst one-second window; the flashing area exceeds the reference rectangle.`
- When the report fails and `areaExceeded` is true, the action is `Lengthen attack, lower peak, or shorten pulses.` This is one next action and never suggests removing an effect. For media it is equally valid to use the slowed version.
- When the report passes, the action is `Keep the current timing and intensity.` There is always exactly one sentence and one action string.
- No message claims the output is harmless, safe for everyone, or medically certified.

Rendering and styling:

- `Ghost` attaches an open shadow root to `element`, with `role="status"` and `aria-live="polite"` so updates are announced.
- Shadow content has `part="container"`, `part="sentence"`, and `part="action"`; the host has `data-strobe-ghost` and a `data-status="pass" | "fail"` attribute.
- Default CSS is theme-neutral: system font, neutral foreground/background, a thin border, and no animation. Apps restyle without touching content through CSS custom properties `--strobe-ghost-background`, `--strobe-ghost-foreground`, `--strobe-ghost-border`, `--strobe-ghost-accent`, `--strobe-ghost-padding`, and `--strobe-ghost-radius`, or through `::part(...)`.
- `update(report)` replaces the sentence/action and `data-status`; `destroy()` removes the element and listeners. The constructor throws `GhostEnvironmentError` if no `Document` is available, but importing the module is safe in Node.

## Data Models

### Internal frame and sample types

```ts
// Existing, internal.
interface RgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray; // row-major RGBA, 4 bytes/pixel
}

interface DecodedFrame {
  readonly rgba: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
}

interface FrameSample {
  readonly rgba: Uint8ClampedArray;
  readonly timestampMs: number;
}
```

### Meter engine state

The engine owns only measurement state; it has no DOM dependency.

```ts
interface MeterEngineState {
  readonly width: number;
  readonly height: number;
  previousLuminance: Float64Array | null;
  previousRedRatio: number | null;
  general: FlashMeter;              // existing internal state machine
  red: RedFlashTracker;             // private in meter.ts
  areaExceeded: boolean;
  lastTimestampMs: number | null;
  hasSample: boolean;
}
```

`RedFlashTracker` keeps the previous saturated-red boolean, pending transition direction and endpoint chromaticities, timestamped red flashes in the trailing second, the maximum count, and the first worst-window bounds. `AreaTracker` needs only the previous per-pixel luminance array and the latched `areaExceeded` flag.

### Report invariants

- `maxGeneralPerSecond` and `maxRedPerSecond` are non-negative integers.
- `window.endMs - window.startMs === 1000` once a sample exists; before any sample the report is `{ maxGeneralPerSecond: 0, maxRedPerSecond: 0, areaExceeded: false, window: { startMs: 0, endMs: 0 } }`.
- `window` describes the earliest-occurring Rolling_One_Second_Window among all windows tied for the maximum General_Flash count; a later window with an equal count does not replace it.
- `reset()` restores the initial report and clears previous-frame state, so a new sequence is measured independently.

### Media decode model

`DecodedFrame` is the common representation produced by both decoders. `durationMs` is normalised to a positive number; raw zero delays become 100 ms. Decoders must return at least one frame; an empty GIF is a decode error.

The duration rewriter works on a parsed block list rather than re-encoding:

```ts
interface GifBlock {
  readonly kind: 'header' | 'logical-screen' | 'table' | 'extension' | 'gce' | 'image' | 'trailer' | 'other';
  readonly bytes: Uint8Array;
  readonly frameIndex?: number; // set for image and its associated gce
}
```

For a returned `Slowed_Version`, only `gce` delays and inserted GCE blocks differ between source and slowed bytes. This is the structural guarantee behind that result's frame-count, frame-order, and frame-content preservation; it is not a property of report-only results.

### Error types

All errors are internal classes re-exported only as part of their owning module's public types when useful to callers; they do not add public entry-point exports.

| Error | Thrown when |
| --- | --- |
| `CompositorError` | Canvas has no 2D context, or config dimensions are invalid. |
| `MediaDecodeError` | The file is not a decodable GIF, has zero frames, or both decode paths fail. |
| `UnsupportedMediaTypeError` | `checkMedia` receives a non-GIF `Blob` type when a type is present. |
| `MediaSlowdownError` | A verified slowed GIF cannot be produced within the duration cap and retry bound. |
| `GhostEnvironmentError` | `Ghost` is constructed without a usable `Document`. |
| `RangeError` / `TypeError` | Invalid timestamps, effect options, or forged effects. |
## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT is appropriate here: the compositor, meter, media slowdown, and Ghost message model are deterministic logic with large input spaces (effect lists, frame sequences, GIFs, reports). UI layout, build wiring, and the final budget algorithm are not property-tested; they use example/smoke tests or are deferred. Every rendering property uses a non-vacuous guard (`expect(changed).toBe(true)`) before asserting a flash count.

Reflection was applied before writing this section. R1.3, R2.1, R2.2, and R2.3 are covered by two complementary properties (composition order and sampling count) rather than four overlapping tests. R3.1 through R3.5 share one report-versus-reference-model property, with R3.6 separate. R5.1/R5.2 share one media property. R7.1/R7.2/R7.4 share one message property. R8.1/R8.2 share one static-frame property. R4's properties are specified now but implemented only in the final handoff task. This avoids redundant properties while keeping every requirement traceable.

### Property 1: Combined composited output stays within the flash limits

For any list of lightning and glitch effects rendered together at a fixed frame rate, the combined composited output measured by the meter SHALL have `maxGeneralPerSecond <= 3` and `maxRedPerSecond <= 3`, unless the area exception applies.

This is the existing `combined.property.test.ts` invariant, run with fixed seed `1547233070`. It is expected to fail until Requirement 4 lands. The preserved counterexample is lightning at 0 and 414 ms plus glitch at 0, 400 and 800 ms, reaching 4 general flashes in one second. This feature does not alter that test or attempt to make it pass.

**Validates: Requirements 1.1, 1.3**

### Property 2: The area exception is a report-level pass rule

For any synthetic frame sequence, `areaExceeded` SHALL equal the independent reference model's result, and the shared pass predicate SHALL satisfy `withinLimits(report) === ((maxGeneralPerSecond <= 3 && maxRedPerSecond <= 3) || !areaExceeded)`.

**Validates: Requirements 1.2, 3.4**

### Property 3: Composition is one shared frame in registration order, painted once

For any ordered list of effects and any timestamp, the pixels on the compositor canvas after `render(t)` SHALL equal a manual model that resets one `RgbaFrame` to opaque black and applies the same effects left-to-right, and the canvas SHALL receive exactly one paint per render.

**Validates: Requirements 2.2, 2.3**

### Property 4: The meter samples the composited canvas once per rendered frame

For any number of registered effects and any number of render calls, the number of meter samples SHALL equal the number of rendered frames, independent of effect count, and each sample SHALL read the composited canvas rather than an effect's intermediate frame.

**Validates: Requirements 2.1, 2.2**

### Property 5: The meter report equals the independent reference model

For any synthetic frame sequence, with sample rates of 30, 60, or 120 fps and flash pairs placed anywhere including across one-second boundaries, the implementation's complete report SHALL equal the reference model's report: `maxGeneralPerSecond`, `maxRedPerSecond`, `areaExceeded`, and `window`, where `window` is the earliest-occurring Rolling_One_Second_Window among all windows tied for the greatest General_Flash count. The reference model applies the same earliest-window tie rule, and later equal-count windows do not replace an earlier one.

The generator varies luminance transitions around the 0.10 change and 0.80 darker-image edges, red states around `R / (R + G + B) = 0.8`, CIE 1976 UCS distances around 0.2, and flashing regions inside and outside the scaled 341 x 256 rectangle. It also generates sequences with multiple Rolling_One_Second_Windows tied for the greatest General_Flash count so the earliest-window tie rule is exercised.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 10.2, 10.4**

### Property 6: Reset restores a fresh meter

For any sampled history, calling `meter.reset()` SHALL restore the initial report, and subsequent samples SHALL produce the same reports as a newly created meter fed the same samples.

**Validates: Requirements 3.6**

### Property 7: The shared budget preserves and coordinates every effect (deferred)

For any config and effect list, after budgeting, the number and order of effects SHALL equal the input, and the combined metered output SHALL be within the flash limits or the area exception.

This property is specified for the final Requirement 4 handoff and is not implemented by this feature.

**Validates: Requirements 4.1, 4.2, 4.3**

### Property 8: Budget adjustment is deterministic (deferred)

For any config and effect list, rendering twice through the budget SHALL produce identical adjusted effects and identical composited frames.

This property is specified for the final Requirement 4 handoff and is not implemented by this feature.

**Validates: Requirements 4.4**

### Property 9: Media reports match the reference model

For any generated GIF with known frame content and durations, `checkMedia(file).report` SHALL equal the independent reference model's report over those frames at cumulative frame-start timestamps, using the same general, red, rolling-window, and area rules as the meter.

**Validates: Requirements 5.1, 5.2, 10.2**

### Property 10: Both decode paths preserve frames and durations

For any generated GIF, decoding through a fake `ImageDecoder` backed by the known frame sequence and decoding through the fallback decoder SHALL produce the same frame count, frame order, frame pixels, and per-frame durations.

**Validates: Requirements 5.3**

### Property 11: A returned slowed version passes and preserves every frame

For any generated GIF whose report exceeds 3 general or 3 red flashes in a rolling one-second window and for which the Area_Exception does not apply, `checkMedia` SHALL return a `slowedVersion` (the R6.1 trigger). **For any generated GIF for which `checkMedia` actually returns a `slowedVersion` (`slowed_version_returned`)**, the returned blob SHALL re-decode to the source frame count, frame order, and frame pixels, SHALL have durations each greater than or equal to the source durations with at least one strictly greater, and SHALL have a measured report within the flash limits or the area exception.

The frame-count, frame-order, frame-content, and duration-extension guarantees are conditional on `slowed_version_returned`; a result containing only `report` carries no such guarantees. Every returned `slowedVersion` is re-decoded and re-measured before return, so an unverified or still-over-limit version is never returned.

**Validates: Requirements 6.1, 6.2**

### Property 12: Within-limit media has no slowed version

For any generated GIF whose report is within the flash limits or whose area exception applies, the result SHALL omit `slowedVersion`.

**Validates: Requirements 6.3**

### Property 13: Ghost messages have one sentence, one action, required wording, and safe guidance

For any `MeterReport`, `buildGhostMessage(report)` SHALL return exactly one sentence and one non-empty action; the sentence SHALL contain the phrase "checks against the WCAG 2.3.1 flash limits", the general and red counters, the worst window, and the area status; it SHALL NOT contain absolute harmlessness or medical-outcome claims; and when the report fails with `areaExceeded` true, the action SHALL direct the user to lengthen attack, lower peak, or shorten pulses and SHALL NOT direct removal of content.

**Validates: Requirements 7.1, 7.2, 7.4**

### Property 14: Ghost renders the latest report and exposes styling hooks

For any non-empty sequence of reports, after `ghost.update(report)` for each report in order, the Ghost's rendered sentence/action and `data-status` SHALL correspond to the last report, and its shadow root SHALL expose `part="container"`, `part="sentence"`, `part="action"`, and the documented CSS custom properties.

**Validates: Requirements 7.3, 7.5**

### Property 15: Reduced-motion output is a static frame

For any list of effects and any sequence of sample times with reduced motion active, all composited frames SHALL be byte-identical, the meter SHALL report zero general and zero red flashes, and the same effects rendered in normal mode SHALL produce changed pixels so the property is non-vacuous.

**Validates: Requirements 8.1, 8.2, 10.3**

### Property 16: A preference change applies on the next frame

For any list of effects and any toggle time, when the fake media-query preference changes from no-preference to reduce (or the reverse), the first frame rendered after the change SHALL equal the corresponding static or animated frame without recreating the compositor.

**Validates: Requirements 8.3**

### Property 17: The public surface is exactly the five-value API

For every required public name in `{ createCompositor, effects, createMeter, checkMedia, Ghost }`, the barrel SHALL export a value of the expected type, and for every internal name in `{ FlashMeter, renderLightning, renderGlitch, createFrame, fillFrame, paintFrame, relativeLuminance, mulberry32 }`, the barrel SHALL NOT export it.

This is a fast-check property over the public/internal name sets; the underlying assertion is an API-contract smoke test.

**Validates: Requirements 9.1, 9.2**

### Property 18: Shipped source is browser-only and offline

For every TypeScript source file under `src/`, the file SHALL contain no `node:` import, `require(`, `fetch(`, or `XMLHttpRequest`, and the built package SHALL remain one ES module with declarations and no runtime dependencies.

The source scan is a fast-check property over the file list; the build output and `package.json` checks are smoke tests.

**Validates: Requirements 9.3, 9.4**

### Property 19: The reference model's rolling maximum is correct

For any list of flash timestamps, the reference model's `maxGeneralPerSecond` and worst window SHALL equal a naive computation that examines every closed 1000 ms interval, counts the flashes in each, and chooses the earliest-occurring interval among all intervals tied for the greatest count.

This validates the oracle independently of the implementation meter.

**Validates: Requirements 10.2**

### Property 20: Requirement-linked tests are discoverable

For every requirement id from R1 through R9, the test suite SHALL contain at least one test whose name includes that requirement id, and every property test that asserts a flash count on rendered output SHALL use the shared non-vacuous rendering guard before the count assertion.

The first clause is checked by a traceability test over `tests/**/*.test.ts`; the second is a shared test-helper convention reviewed with the suite.

**Validates: Requirements 10.1, 10.3, 10.5, 10.6**

## Error Handling

### Construction and configuration

- `createCompositor` throws `CompositorError` if the canvas has no 2D context, and `createFrame` throws `RangeError` if `width`/`height` are not positive integers. The canvas is not modified when construction fails.
- `effects.lightning` / `effects.glitch` throw `RangeError` for negative/non-finite `startMs` or non-positive/non-finite `durationMs`. `compositor.add` throws `TypeError` for a forged effect missing the internal render symbols. Effect factories return frozen objects so later mutation cannot create nondeterministic output.
- `compositor.render` rejects non-finite or decreasing timestamps with `RangeError` before painting, because a rolling window is only meaningful for non-decreasing sample times. The first timestamp may be any finite value. `createMeter`'s manual `sample` applies the same rule.

### Canvas and environment

- `createMeter` throws `CompositorError` when the canvas has no 2D context. It reads dimensions at construction; resizing the canvas later requires a new meter so area scaling cannot silently drift.
- If `matchMedia` is unavailable, reduced motion defaults to false and rendering proceeds normally. If a `MediaQueryList` only supports the legacy `addListener` API, the compositor uses it; otherwise it uses `addEventListener`.
- `Ghost` never touches the DOM at module scope. Its constructor throws `GhostEnvironmentError` only when no `Document` can be resolved, so importing `strobe-guard` in a non-DOM environment remains safe.

### Media

- `checkMedia` rejects with `UnsupportedMediaTypeError` when the blob has a non-GIF type and with `MediaDecodeError` when both decode paths fail, the GIF has no frames, or decoded dimensions are invalid. An empty `Blob` is a decode error.
- If `ImageDecoder` exists but reports GIF as unsupported, the fallback is used. If the ImageDecoder path throws after selection, the checker makes one fallback attempt before rejecting with `MediaDecodeError`; this keeps Safari/partial WebCodecs implementations usable without network access.
- Decode resources are released in `finally`: `VideoFrame.close()` and `ImageDecoder.close()` are called even on failure.
- `MediaSlowdownError` is thrown only when the duration cap and deterministic retry bound cannot produce a verified passing GIF. The checker never returns a `slowedVersion` that has not been re-decoded and re-measured.
- Slowdown is skipped, not treated as an error, when the report already passes or the area exception applies.

### Measurement edge cases

- A single sample has no previous frame: general/red counters stay zero and area has no flashing pixels. A sustained luminance change counts as one transition, not a flash, matching the existing `FlashMeter`.
- `redRatio` with `R + G + B = 0` is `0`; CIE 1976 UCS with a zero denominator is `(0, 0)`. These conventions are shared with the reference model and are exercised by red/black synthetic frames.
- Area scaling uses fractional reference dimensions, so very small canvases can have a sub-pixel reference area; any single flashing pixel then exceeds it. This is intentional and is covered by generated canvas sizes.

## Testing Strategy

### Dual approach

- **Unit/example tests** pin exact known values, API shape, error paths, and representative GIF/Ghost/DOM cases.
- **Property tests** verify universal invariants over generated effects, frames, GIFs, and reports. Both are necessary: the hand-computed examples catch threshold mistakes, while properties catch timing, ordering, and window-boundary bugs.
- Property tests use `fast-check` with `numRuns: 100` and a 30 s timeout. A fixed seed is used whenever a failure must be reproducible, especially the preserved combined baseline. Each property test name starts with its requirement id (for example `R3: report equals reference model`) and carries the comment tag `Feature: strobe-guard-core, Property {number}: {property_text}`.

### Independent reference model

`tests/referenceMeter.ts` is the oracle. It is deliberately independent:

- It has **no imports from `src/`**, not even type-only imports or constants. It declares its own structural frame type and re-states the WCAG constants from the specification: 0.10, 0.80, 1000 ms, 0.8 red ratio, 0.2 UCS distance, and the 341 x 256 / 1024 x 768 reference geometry.
- It computes sRGB linearisation, luminance, mean colour, CIE XYZ/UCS conversion, saturated-red state changes, non-overlapping transition pairing, per-pixel flashing area, and rolling-window maxima in its own straightforward style. Its rolling maximum is a naive scan over every closed 1000 ms interval rather than the implementation's incremental queue.
- The implementation adapter and the model receive the same generated frame data through structural objects, so no implementation state or helper is shared. The model's rolling-maximum scan resolves ties by choosing the earliest-occurring window among all windows with the greatest General_Flash count. Reports are compared field-by-field, including exact window bounds and this earliest-window tie resolution.
- The model is itself checked by Property 19 against a second brute-force window computation and by hand-computed examples for threshold edges, red edges, area inside/outside, 30/60/120 fps, and boundary-straddling pairs.

### Non-vacuous rendering checks

A shared helper in `tests/helpers.ts` records whether consecutive composited frames differ. Every property that asserts a flash count or a static frame first asserts:

```ts
expect(changed).toBe(true); // the scene really drew something
expect(meter.maxFlashesInAnyWindow).toBeLessThanOrEqual(3);
```

For reduced motion the guard is stronger: normal-mode output must change while reduced-motion output must be byte-identical. Blank or accidentally disabled effects therefore cannot make a property pass.

### Test files and requirement coverage

| Test file | Requirements | Main technique |
| --- | --- | --- |
| `tests/compositor.test.ts` | R2, R8 | Fake canvas, ordered composition model, frame-session sampling counts, preference toggles |
| `tests/effects.test.ts` | R2, R9 | Determinism, option validation, non-vacuous effect rendering |
| `tests/meter.test.ts` | R1 (area), R3, R10 | Synthetic sequences, hand-computed edges, reference-model comparison, reset |
| `tests/media.test.ts` | R5, R6 | Generated GIFs, fake ImageDecoder, fallback decode, slowdown re-verification, network spies |
| `tests/ghost.test.ts` | R7 | Pure message properties plus DOM rendering in a DOM test environment |
| `tests/publicApi.test.ts` | R9 | Barrel export names, source scan for Node/network APIs, build smoke checks |
| `tests/referenceMeter.test.ts` | R10 | Oracle self-check against brute-force windows and hand-computed sequences |
| `tests/traceability.test.ts` | R10 | Requirement-id coverage scan over test files |
| `tests/combined.property.test.ts` | R1, R4 baseline | Existing expected failure, fixed seed 1547233070, unchanged by this feature |
| Existing `luminance`, `flashMeter`, `lightning`, `glitch` tests | R1, R3, R9 | Existing unit/property coverage retained; imports remain internal |

### Canvas and DOM test doubles

- `tests/fakeCanvas.ts` implements the minimal `HTMLCanvasElement`/`OffscreenCanvas` and 2D-context surface used by production: `width`, `height`, `getContext('2d')`, `createImageData`, `putImageData`, and `getImageData`. It stores one real `Uint8ClampedArray`, so compositor output can be compared byte-for-byte and `getImageData` call counts prove sampling behaviour. Tests cast it to the canvas type at the boundary.
- The Ghost test file uses a DOM implementation (for example `happy-dom`, added only as a devDependency with a per-file Vitest environment pragma) so `update()` can be checked against real text, attributes, and shadow parts. Importing `src/index.ts` remains safe in the default Node environment.

### Synthetic sequence axes

The meter generators and hand-written cases cover every axis that breaks meters in practice:

- Luminance transitions at `0.09/0.10/0.11` change and darker images at `0.79/0.80/0.81`.
- Red ratios at `0.79/0.80/0.81`, including black (`R + G + B = 0`), and UCS distances at `0.19/0.20/0.21`.
- Flashing rectangles inside versus outside `(341 * width / 1024) * (256 * height / 768)`.
- Sample rates of 30, 60, and 120 fps, plus irregular GIF frame durations.
- Flash pairs whose two transitions straddle a one-second boundary, so fixed wall-clock buckets would undercount.
- Hand-computed expected count arrays, for example dark-light-dark pulses producing `[0, 0, 1, 1, 2, 2, 3]`.

### GIF fixtures and verification

`tests/gifFixtures.ts` generates small GIFs with a test-only encoder (`gifenc`, a devDependency) using palette-safe colours and explicit frame delays. The tests know the exact source frames and durations, so `referenceMeter.ts` can predict the report without trusting the production decoder. A fake `ImageDecoder` replays the same known frames for the WebCodecs path, making decode-path equivalence and duration preservation testable in Node.

Network freedom is tested by replacing `fetch` and `XMLHttpRequest` with throwing functions before calling `checkMedia`, and by a source scan. Slowed-version properties re-decode the returned blob through the test decoder and compare frame pixels, order, count, and durations before checking that the measured report passes. These frame-preservation assertions run only for results where `slowed_version_returned` holds; a report-only result makes no frame-count, frame-order, frame-content, or duration-extension guarantees.

### Expected-failing baseline and R4 handoff

`tests/combined.property.test.ts` remains unchanged and is treated as the one expected failure in `pnpm test`. Its fixed seed and shrunk counterexample (lightning at 0/414 ms plus glitch at 0/400/800 ms, 4 general flashes) are the handoff input to the separate Bugfix Spec. When Requirement 4 lands, that spec adds a named regression test for the same counterexample while retaining the general property; this feature does not fix, skip, or weaken it.