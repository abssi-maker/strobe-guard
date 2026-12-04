# Design Document

## Overview

Nightfall is a thin browser game in `apps/nightfall` over the existing `strobe-guard` core. The room, candles, fog, hidden-key objects, storm slider, meter panel, and end screens are HTML, CSS, SVG, and DOM logic. The only pixels that can flash are produced by Effects registered with one Compositor, measured by one Meter, and coordinated by the existing shared Flash_Budget. Nightfall imports only the five public values (`createCompositor`, `effects`, `createMeter`, `checkMedia`, `Ghost`) and their exported types; it never imports core internals and never calls a canvas drawing API.

This feature adds four things to the shared core, all behind the existing five top-level exports:

- `effects.candleFlicker(options)` in a new `src/candleFlicker.ts` module, with `candleFlicker` added to `EffectKind`. The flame renderer is deterministic, composites over the shared frame, and has a static reduced-motion hook. `budget.ts` retargets it without losing its flame options.
- `compositor.onBudgetAdjustment(listener)`, which emits a `BudgetAdjustmentNotice` only when the budget actually changes the adjusted schedule. Re-rendering an unchanged schedule emits nothing.
- `ghost.present(sentence, action)`, which renders exactly one caller-supplied sentence and one next action. The existing `ghost.update(report)` remains unchanged.
- `EffectKind` and the public type surface needed for the above. `src/index.ts` still exports exactly the same five runtime values.

Nightfall's own code is screens, DOM-free game logic, styles, browser bootstrap, tests, and `strobe.config.ts`. The game rules are pure reducers over a Game_Clock. Storm and ghost schedules are deterministic functions of intensity, config, and Game_Clock time, and every scheduled Effect goes through `compositor.add(effect)`. The Ghost speaks only when a real `BudgetAdjustmentNotice` arrives, exactly once per adjustment.

### Requirements traceability summary

| Requirement | Design owner |
| --- | --- |
| R1 Thin app and subfolder build | `apps/nightfall` package, public-only imports, Vite `base: './'` |
| R2 HTML room and effects layer | `screens/room.ts`, CSS blend-mode effects canvas, source/render boundary tests |
| R3 Three-key session | `logic/game.ts`, `logic/keys.ts`, screen controllers |
| R4 Keyboard and mouse | Native buttons/range input, focus model, DOM tests |
| R5 Config and registration | `strobe.config.ts`, `logic/effectEvents.ts`, one Game_Screen compositor |
| R6 Storm and ghost scheduling | `logic/storm.ts`, rolling `compositor.add` registration |
| R7 Real budget notices and Ghost | Core notice API, `screens/budgetGhost.ts` dedupe and `ghost.present` |
| R8 Live combined meter panel | `screens/meterPanel.ts`, frame-session sampling, `meter.report()` only |
| R9 Candle flicker in core | `src/candleFlicker.ts`, `effects.candleFlicker`, budget retarget, core property tests |
| R10 Reduced motion | Compositor static hooks, app CSS media query, unchanged logic traces |
| R11 Haunted presentation and wording | `styles/nightfall.css`, screen projections, measured-outcome wording |
| R12 Determinism and traceability | Pure logic modules, `tests/traceability.test.ts`, non-vacuous rendering guards |

## Architecture

### Repository layout

```text
apps/nightfall/
  index.html                  # root element and module script
  package.json                # workspace dependency on strobe-guard
  tsconfig.json               # extends ../../tsconfig.base.json
  vite.config.ts              # base: './', vitest config
  strobe.config.ts            # Nightfall Strobe_Config passed to createCompositor
  src/
    main.ts                   # browser bootstrap and screen navigation
    logic/
      game.ts                 # Game_State, inputs, pure reducer, timer model
      keys.ts                 # deterministic Hidden_Key placement
      storm.ts                # Storm_Schedule and Ghost_Proximity timelines
      effectEvents.ts         # Effect_Event types and Effect_Event -> effects.*
      reports.ts              # Within_Flash_Limits projection of MeterReport
    screens/
      room.ts                 # Room_Scene HTML/SVG and Scene_Object controls
      ready.ts                # room + start action + Storm_Slider
      game.ts                 # Game_Screen controller: compositor, rAF, meter, Ghost
      meterPanel.ts           # Meter_Report -> panel text and toggle
      budgetGhost.ts          # notice dedupe and exact Ghost message
      escape.ts               # Escape_Screen
      candleOut.ts            # Candle_Out_Screen
    styles/
      nightfall.css           # palette, layout, transform-only Ambient_Motion
  tests/
    fakeCanvas.ts             # app-local canvas test double (test-only)
    arbitraries.ts            # fast-check generators for app logic
    publicBoundary.property.test.ts
    renderBoundary.property.test.ts
    gameSession.property.test.ts
    keyboardOperation.property.test.ts
    strobeConfig.property.test.ts
    stormSchedule.property.test.ts
    budgetGhost.property.test.ts
    meterPanel.property.test.ts
    reducedMotion.property.test.ts
    styleWording.property.test.ts
    determinism.property.test.ts
    traceability.test.ts
```

Core additions and edits:

```text
packages/strobe-guard/
  src/
    candleFlicker.ts          # new deterministic flame renderer
    effects.ts                # candleFlicker factory, EffectKind, retarget hook
    budget.ts                 # candleFlicker-aware retargeting
    compositor.ts             # BudgetAdjustmentNotice and onBudgetAdjustment
    ghost.ts                  # present(sentence, action)
    index.ts                  # same five runtime exports, additional public types
  tests/
    candleFlicker.property.test.ts   # NF-R9-PT1, add-flashing-effect workflow
    combined.property.test.ts        # NF-R9-PT2 added alongside the existing baseline
    arbitraries.ts                   # candleFlicker generators
    effects.test.ts                  # candleFlicker factory/static/determinism
    compositor.test.ts               # notice semantics
    publicApi.test.ts                # updated effects namespace expectation
```

### Runtime data flow

```mermaid
flowchart TD
  Input[Keyboard / mouse input] --> Controller[Game_Screen controller]
  Clock[rAF frame timestamp] --> ClockModel[Game_Clock = timestamp - epoch]
  ClockModel --> Reducer[Pure game reducer]
  Input --> Reducer
  Reducer -->|Effect_Events| Factory[effectEvents.ts]
  Factory -->|effects.lightning / glitch / candleFlicker| Add[compositor.add]
  Add --> Compositor
  ClockModel --> Render[compositor.render clockMs]
  Render --> Compositor
  Compositor -->|shared RgbaFrame, registration order| Effects[Effect renderers]
  Effects --> Paint[paintFrame once]
  Paint --> Canvas[(effects-layer canvas)]
  Canvas -->|one getImageData per paint| Meter[createMeter]
  Meter -->|MeterReport| Panel[Meter_Panel]
  Meter -->|final MeterReport| End[Escape / Candle_Out screen]
  Compositor -->|BudgetAdjustmentNotice| Dedupe[budgetGhost.ts]
  Dedupe -->|once per adjustment id| Ghost[ghost.present]
  RM[prefers-reduced-motion] --> Compositor
  RM --> CSS[static fog and decor]
```

A playing frame proceeds in this order:

1. The controller converts the rAF timestamp to Game_Clock time: the first frame establishes `epoch`, so `clockMs = timestampMs - epoch` starts at zero. The clock never uses `Date.now()`, `performance.now()`, or frame counts.
2. Queued object activations are reduced at the current Game_Clock time. The reducer returns the next Game_State plus any Effect_Events. The controller creates Effects through `effectEvents.ts` and calls `compositor.add(effect)` in event order.
3. Storm and ghost timelines are advanced to `clockMs`; due lightning and glitch Effect_Events are registered the same way. The candle flame Effect is registered once at session start with `startMs: 0` and the configured Candle_Timer duration.
4. The controller calls `compositor.render(clockMs)`. The core resets its shared frame, applies effects in registration order, paints once, and notifies frame listeners.
5. The Meter, already subscribed through `createMeter(canvas)`, samples the composited canvas once during that paint notification. The controller reads `meter.report()` and updates the Meter_Panel, key readout, candle visual, and timer text.
6. If the reducer reached `escaped` or `candleOut`, the controller stops requesting frames, retains the final `MeterReport`, destroys the Ghost and Compositor, and shows the end screen.

The room stays visible beneath the effects layer. The existing compositor clears to opaque black, so the Nightfall canvas uses CSS `mix-blend-mode: screen` inside an isolated scene stacking context: black contributes no light and effect pixels brighten the room beneath. This is a visual blend only; the canvas remains the single measured surface. The room is static apart from transform-only Ambient_Motion with fixed colours and opacity, so it cannot create luminance or red transitions of its own. The canvas is `aria-hidden`, has `pointer-events: none`, and is never a drawing surface for app code.

### Game state and screens

`Game_State` is a discriminated union on `phase`: `ready`, `playing`, `escaped`, `candleOut`. Only `playing` advances the Game_Clock. End states retain the final report and elapsed time.

```ts
type GamePhase = 'ready' | 'playing' | 'escaped' | 'candleOut';
type GhostProximity = 'near' | 'far';

interface HiddenKey {
  readonly objectId: string;
  readonly found: boolean;
}

interface GameState {
  readonly phase: GamePhase;
  readonly sessionSeed: number;       // increments on restart; drives key placement
  readonly clockMs: number;           // Game_Clock, zero at session start
  readonly candleDurationMs: number;  // from Strobe_Config
  readonly stormIntensity: number;    // from Strobe_Config storm range
  readonly keys: readonly HiddenKey[]; // exactly three, distinct objects
  readonly discoveredCount: number;   // 0..3
  readonly ghostProximity: GhostProximity;
  readonly nextStormStrikeMs: number | null;
  readonly nextGhostGlitchMs: number | null;
  readonly effectEvents: readonly EffectEvent[];
  readonly finalReport: MeterReport | null;
}
```

`Candle_Timer` remaining time is always `max(0, candleDurationMs - clockMs)`. It is never derived from `Date.now()`, animation-frame counts, or wall-clock elapsed time. The visible whole-second value is `Math.ceil(remainingMs / 1000)`, so it reads the configured duration at the start and zero only when the candle is out.

The reducer has the shape:

```ts
type GameInput =
  | { readonly type: 'start'; readonly atMs: number }
  | { readonly type: 'activateObject'; readonly objectId: string; readonly atMs: number }
  | { readonly type: 'setStormIntensity'; readonly value: number; readonly atMs: number }
  | { readonly type: 'frame'; readonly atMs: number }
  | { readonly type: 'restart'; readonly atMs: number };

interface ReduceResult {
  readonly state: GameState;
  readonly events: readonly EffectEvent[];
}

function reduceGame(state: GameState, input: GameInput, config: NightfallConfig): ReduceResult;
```

Reduction rules:

- `start` and `restart` create `playing` state with a zero clock, exactly three unfound keys, zero discovered, the configured candle duration, the configured default Storm_Intensity, and a fresh key placement derived from `sessionSeed`. Restart increments the seed and resets the storm/ghost timelines.
- `activateObject` is idempotent per key. Finding the third key at `atMs <= candleDurationMs` transitions to `escaped` and records elapsed time. Activating an empty or already-searched object leaves the count unchanged and returns a short search-response string for the screen, with no Effect_Event.
- A `frame` input first advances `clockMs`, then resolves any activation at that same timestamp, then checks expiry. If the third key was found at or before the deadline, escape wins. Otherwise `clockMs >= candleDurationMs` transitions to `candleOut`.
- Storm intensity changes affect only future scheduling. They never reset the clock, candle, keys, or discovered count.

Screens are small DOM modules with one primary action each. `ready.ts` shows the room, start action, and Storm_Slider. `game.ts` shows the room, effects canvas, candle, key readout, storm slider, meter panel, and hidden Ghost host. `escape.ts` shows the escaped outcome, elapsed Game_Clock time, final Meter_Report, Within_Flash_Limits status, and restart. `candleOut.ts` shows the discovered-key count and retry. The playing screen's single primary task is the Scene_Object group, exposed as one `[data-primary]` region; end and start screens each have exactly one `[data-primary]` control.

### Storm and ghost scheduling

`logic/storm.ts` is pure and has no DOM or rendering imports.

Storm intensity maps to a nested grid of strike times. `baseGapMs` is the maximum-intensity gap, and `maxStride` is a power of two. For intensity `s`:

```ts
const normalized = (s - storm.min) / (storm.max - storm.min); // 0..1
const level = Math.round((1 - normalized) * Math.log2(storm.maxStride));
const stride = 2 ** level;                                    // 1, 2, 4, ... maxStride
const gapMs = storm.baseGapMs * stride;
```

`stormStrikeTimes(intensity, fromMs, toMs, config)` returns every multiple of `gapMs` in `[fromMs, toMs)`. Because a lower-intensity gap is a power-of-two multiple of a higher-intensity gap, every lower-intensity grid contains a subset of the higher-intensity grid. Therefore, for any identical interval, a higher Storm_Intensity contains at least as many lightning Effect_Events as a lower one. With `baseGapMs: 900`, `maxStride: 8`, and a 120000 ms candle, maximum intensity yields 134 strikes and minimum yields 17, so the maximum is strictly greater over one full Candle_Timer.

The controller keeps `nextStormStrikeMs`. On start it is the first grid time at or after zero. Each frame, while `nextStormStrikeMs <= clockMs + storm.scheduleAheadMs`, the controller emits a lightning Effect_Event at that time and advances to the next grid time for the current intensity. Changing intensity sets `nextStormStrikeMs` to the next grid time of the new intensity at or after the current clock, leaving already-registered Effects untouched. A `Set` of emitted `(kind, startMs)` keys prevents duplicate registration across intensity changes. No `Math.random`, wall-clock time, or pointer position is used.

Ghost_Proximity is a deterministic function of Game_Clock and config:

```ts
function ghostProximityAt(clockMs: number, config: NightfallConfig): GhostProximity {
  if (clockMs < ghost.firstNearMs) return 'far';
  const phase = (clockMs - ghost.firstNearMs) % ghost.cycleMs;
  return phase < ghost.nearDurationMs ? 'near' : 'far';
}
```

On a `far -> near` transition the reducer emits one glitch Effect_Event with the configured duration and the current Game_Clock start time. While near, glitch events follow the deterministic timeline `nearStart + k * ghost.glitchIntervalMs`; the controller advances `nextGhostGlitchMs` and emits due events. On `near -> far`, `nextGhostGlitchMs` becomes null and the schedule goes idle. The Haunted_Ghost's visible room representation is HTML/CSS/SVG; only its screen glitch is an Effect.

### Effect events and registration

`logic/effectEvents.ts` is the only app module that calls Effect factories. It imports `effects` and the public types from `strobe-guard`.

```ts
type EffectEvent =
  | { readonly kind: 'lightning'; readonly startMs: number }
  | { readonly kind: 'glitch'; readonly startMs: number; readonly durationMs: number }
  | { readonly kind: 'candleFlicker'; readonly startMs: number; readonly durationMs: number };

function createEffect(event: EffectEvent, config: NightfallConfig): Effect;
function registerEvent(compositor: Compositor, event: EffectEvent, config: NightfallConfig): void;
```

`createEffect` checks that `event.kind` is in `config.allowedEffects`, then calls the matching factory with Strobe_Config Effect defaults. `registerEvent` calls `compositor.add(createEffect(...))`. There is no other path from game logic to the canvas. Registration order is: storm lightning and ghost glitches in event order, then the candle flame Effect last so the flame composites over storm and glitch output. The total number of registered Effects is never reduced, and the app never reorders or replaces the Compositor's adjusted list.

### Budget adjustment notices and the Ghost

The core's `FlashBudget.adjust` already returns a new list only when it changes timing. The compositor compares schedules and emits a notice only for a genuine, newly observed change. `BudgetAdjustmentNotice` is re-exported as a type from `src/index.ts` (via `./compositor`), so the five runtime exports are unchanged:

```ts
export interface BudgetAdjustmentNotice {
  /** Monotonically increasing per compositor; stable for the same adjustment. */
  readonly adjustmentId: number;
  /** Total registered effects after adjustment. */
  readonly effectCount: number;
  /** Effects whose start/duration/intensity this operation actually changed. */
  readonly changedCount: number;
}

export interface Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly reducedMotion: boolean;
  add(effect: Effect): void;
  render(timestampMs: number): void;
  onBudgetAdjustment(listener: (notice: BudgetAdjustmentNotice) => void): () => void;
  destroy(): void;
}
```

When `budgetDirty` is set, the compositor runs `budget.adjust(registered, ...)`. It computes `changedByBudget` by comparing the input list with the adjusted list, then computes `newlyChanged` by excluding changes already present in the previously emitted adjusted schedule. If `newlyChanged` is zero, no notice is emitted. Otherwise `adjustmentId` increments and listeners receive one notice. This gives the required semantics:

- A schedule that already passes emits no notice.
- One operation that changes several Effects emits one notice with `changedCount > 1`.
- Re-rendering the same adjusted schedule does not emit again.
- Adding an Effect that needs no adjustment does not re-announce old changes.
- A later operation that changes timing differently emits a new id.

Nightfall's `screens/budgetGhost.ts` subscribes once per Game_Screen:

```ts
const BUDGET_GHOST_SENTENCE = 'I slowed the storm to stay within the flash limits.';
const BUDGET_GHOST_ACTION = 'Keep searching.';

interface BudgetGhostController {
  handle(notice: BudgetAdjustmentNotice): void;
  destroy(): void;
}
```

The controller keeps `lastAdjustmentId`. A notice with `adjustmentId <= lastAdjustmentId` is ignored, so observing the same notice twice cannot duplicate the message. Otherwise it sets `lastAdjustmentId`, reveals the Ghost host, and calls `ghost.present(BUDGET_GHOST_SENTENCE, BUDGET_GHOST_ACTION)` exactly once. It never reads the Storm_Slider, a threshold, a timer, or a predicted overrun. The Ghost is styled only through its documented CSS custom properties and `::part(container)`, `::part(sentence)`, `::part(action)`. Leaving the Game_Screen calls `ghost.destroy()` before the instance is discarded.

`Ghost.present(sentence, action)` is added to the existing component:

```ts
class Ghost {
  update(report: MeterReport): void;       // existing report-driven message
  present(sentence: string, action: string): void; // exact caller-supplied message
  destroy(): void;
}
```

`present` sets the sentence and action text exactly as supplied, sets `data-status="notice"`, and does not call `buildGhostMessage`. The existing report path remains for other apps and core tests. The five top-level runtime exports are unchanged.

### Meter panel

`screens/meterPanel.ts` is a pure projection of `MeterReport` plus a thin DOM updater:

```ts
interface MeterPanelModel {
  readonly generalText: string;  // `general flashes: ${n}`
  readonly redText: string;      // `red flashes: ${n}`
  readonly areaText: string;     // `flashing area over threshold` | `flashing area within threshold`
  readonly statusText: string;   // includes `checks against the WCAG 2.3.1 flash limits`
  readonly withinLimits: boolean;
}

function projectMeterReport(report: MeterReport): MeterPanelModel;
```

The Game_Screen creates one Meter with `createMeter(canvas)` and reads measurements only through `meter.report()`. The panel is visible by default. Its toggle is a native button with `aria-expanded` and `aria-controls="meter-panel"`; hiding the panel does not unsubscribe or stop the Meter, so sampling continues every composited frame. Restart calls `meter.reset()` before the first frame of the new session. The same `MeterReport` object feeds the panel, the Within_Flash_Limits status, the Escape_Screen report, and tests. There is no effect-only or CSS-only measurement.

The app-side pass rule mirrors the core definition:

```ts
function isWithinFlashLimits(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
    !report.areaExceeded
  );
}
```

### Candle flicker effect

`src/candleFlicker.ts` follows the existing frame-based effect conventions. It is a pure renderer over `RgbaFrame`, uses `mulberry32` seeded from Effect timing, and has no `Math.random`, wall-clock, DOM, or Node dependency.

```ts
export interface CandleFlame {
  /** Centre x as a fraction of frame width, 0..1. */
  readonly x: number;
  /** Centre y as a fraction of frame height, 0..1. */
  readonly y: number;
  /** Radius as a fraction of min(width, height), > 0. */
  readonly radius: number;
}

export interface CandleFlickerEffectOptions {
  readonly startMs: number;
  readonly durationMs: number;
  readonly flames?: readonly CandleFlame[];
  /** Peak scale in [0, 1]; default 1. */
  readonly intensity?: number;
}

export interface CandleFlickerRenderSpec {
  readonly startMs: number;
  readonly durationMs: number;
  readonly flames: readonly CandleFlame[];
  readonly intensity: number;
  readonly seed: number;
}

export function renderCandleFlicker(
  frame: RgbaFrame,
  timeMs: number,
  spec: CandleFlickerRenderSpec,
): void;
```

Rendering behaviour:

- Outside `[startMs, startMs + durationMs)` the renderer is a no-op, so an inactive candle does not erase other effects.
- The seed is `Math.trunc(startMs)`. Each flame gets deterministic phase, sway, and rate values from `mulberry32(seed + flameIndex)`. The same options and timestamp therefore produce identical pixels.
- The flame is a warm amber radial falloff (`#f0a832` family, never saturated red) additively composited over the current frame. Its centre sways by a small fraction of its radius. The modulation is deliberately slow and shallow: two sine components at 0.7 Hz and 1.1 Hz with combined amplitude at most 12% of the flame's peak. Consecutive-frame luminance changes stay below the 0.10 general-flash threshold for the supported frame rates, and the amber red ratio stays below 0.8. The flame still changes pixels every frame, so rendering properties are non-vacuous.
- The default flame list is one small flame at `{ x: 0.5, y: 0.72, radius: 0.08 }`. Nightfall supplies two flames aligned with the candle elements through Strobe_Config Effect defaults.
- `EFFECT_RENDER` calls `renderCandleFlicker` with the frame duration ignored. `EFFECT_RENDER_STATIC` calls it at the fixed local time `startMs + durationMs / 2`, so reduced-motion output is byte-identical at every sample time.

`effects.ts` adds the factory and public types:

```ts
export type EffectKind = 'lightning' | 'glitch' | 'candleFlicker';

export const effects: {
  lightning(options: LightningEffectOptions): Effect;
  glitch(options: GlitchEffectOptions): Effect;
  candleFlicker(options: CandleFlickerEffectOptions): Effect;
};
```

Validation requires finite non-negative `startMs`, finite positive `durationMs`, flame coordinates in `[0, 1]`, radius in `(0, 1]`, and intensity in `[0, 1]`. Invalid values throw `RangeError`. The returned Effect is frozen and has `kind: 'candleFlicker'`, `startMs`, and `durationMs`.

`effects.ts` re-exports `type CandleFlame` and `type CandleFlickerEffectOptions` from `./candleFlicker`, and `src/index.ts` re-exports those two types from `./effects`. No new runtime value is added to the barrel.

Budget retargeting must preserve flame options. A new internal symbol hook keeps the public Effect opaque:

```ts
// internal, not re-exported from index.ts
export const EFFECT_RETARGET = Symbol('strobe-guard.effect.retarget');

interface EffectImpl extends Effect {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
  [EFFECT_RENDER_STATIC](frame: RgbaFrame): void;
  [EFFECT_RETARGET](startMs: number): Effect;
}
```

Each factory implements `EFFECT_RETARGET`: lightning keeps its kind, glitch keeps its duration, and candleFlicker keeps its duration, flames, and intensity. `budget.ts` replaces its kind switch with `effect[EFFECT_RETARGET](startMs)`. Effect count and registration order are preserved, and candleFlicker is adjusted by timing exactly like the other kinds. The `assertRenderableEffect` error text is updated to include `effects.candleFlicker()`.

### Reduced motion

Production Strobe_Config omits `reducedMotion`, so the existing compositor follows `matchMedia('(prefers-reduced-motion: reduce)')` and applies changes on the next rendered frame. In reduced-motion mode the compositor calls every Effect's static hook, including candleFlicker, and paints the same bytes each frame. The Meter therefore counts zero general and zero red flashes after the first static sample.

Nightfall's CSS disables Ambient_Motion under the same media query while leaving fog and decorative elements visible and fixed. The game reducer, Game_Clock, Candle_Timer, Storm_Schedule, Ghost_Proximity, Hidden_Key placement, input handling, and Effect_Event timing do not read the preference, so motion mode cannot change gameplay or schedules. All controls and end screens remain operable.

### Styling and accessibility

`styles/nightfall.css` defines:

```css
:root {
  --night: #05070f;
  --candle: #f0a832;
  --ghost: #f5ead6;
}
```

Body text is at least 16 px with line-height 1.5. Ghost white on blue-black is used for normal text; candle amber is used for accents, focus rings, and control boundaries. Normal text contrast is at least 4.5:1 and large text/control boundaries at least 3:1. There are no large saturated-red areas; search responses and errors use ghost white or amber, never red.

Every Scene_Object is a native `<button>` with an accessible name, visible `:focus-visible` outline, and Enter/Space activation. The Storm_Slider is a labelled `<input type="range">` with an associated `<output>` and config min/max/step/default. The meter toggle is a native button with `aria-expanded` and `aria-controls`. Start, restart, retry, and all search responses work without hover, pointer position, drag, or multi-touch. The canvas is decorative and `aria-hidden`; the meter and status text provide the non-visual equivalent.

Ambient_Motion uses transform-only keyframes on fog and decorative SVG groups with fixed colours and opacity:

```css
.fog { animation: fog-drift 24s ease-in-out infinite alternate; }
@keyframes fog-drift {
  from { transform: translate3d(-2%, 0, 0); }
  to   { transform: translate3d(2%, 0, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .fog, .decor-drift { animation: none; }
}
```

The Ghost host is hidden until a Budget_Adjustment occurs. It is styled only through `--strobe-ghost-*` custom properties and `::part(...)`, and its sentence/action content is never rewritten.

### Build and package boundaries

`apps/nightfall/package.json` declares `strobe-guard` as `workspace:*`. `tsconfig.json` extends `tsconfig.base.json` and includes `src`, `tests`, `strobe.config.ts`, and `vite.config.ts`. `vite.config.ts` sets `base: './'`, so built asset URLs are relative to the deployed `index.html` and work in any static subfolder. Scripts are `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), and `typecheck` (`tsc --noEmit`). The app has no backend, API key, account, persistence, or network call.

`strobe.config.ts` is the single source for canvas dimensions, frame duration, Allowed_Effects, Effect defaults, Candle_Timer duration, and Storm_Slider bounds:

```ts
import { type EffectKind, type StrobeConfig } from 'strobe-guard';

export interface NightfallConfig extends StrobeConfig {
  readonly allowedEffects: readonly EffectKind[];
  readonly effectDefaults: {
    readonly lightning: Readonly<Record<string, never>>;
    readonly glitch: { readonly durationMs: number };
    readonly candleFlicker: {
      readonly durationMs: number;
      readonly intensity: number;
      readonly flames: readonly { readonly x: number; readonly y: number; readonly radius: number }[];
    };
  };
  readonly candleTimerMs: number;
  readonly storm: {
    readonly min: number;
    readonly max: number;
    readonly step: number;
    readonly defaultValue: number;
    readonly baseGapMs: number;
    readonly maxStride: number;
    readonly scheduleAheadMs: number;
  };
  readonly ghost: {
    readonly firstNearMs: number;
    readonly cycleMs: number;
    readonly nearDurationMs: number;
    readonly glitchIntervalMs: number;
  };
}

export const strobeConfig: NightfallConfig = {
  width: 96,
  height: 54,
  frameDurationMs: 1000 / 60,
  allowedEffects: ['lightning', 'glitch', 'candleFlicker'],
  effectDefaults: {
    lightning: {},
    glitch: { durationMs: 320 },
    candleFlicker: {
      durationMs: 120000,
      intensity: 1,
      flames: [
        { x: 0.22, y: 0.72, radius: 0.07 },
        { x: 0.78, y: 0.72, radius: 0.07 },
      ],
    },
  },
  candleTimerMs: 120000,
  storm: {
    min: 0,
    max: 100,
    step: 1,
    defaultValue: 35,
    baseGapMs: 900,
    maxStride: 8,
    scheduleAheadMs: 1000,
  },
  ghost: {
    firstNearMs: 10000,
    cycleMs: 16000,
    nearDurationMs: 5000,
    glitchIntervalMs: 1100,
  },
};
```

The canvas is intentionally low resolution and scaled by CSS to the room. This keeps budget simulation and meter sampling cheap while the effects remain soft and atmospheric. `createCompositor(canvas, strobeConfig)` receives the same object, and all canvas dimensions, Effect defaults, candle duration, and slider bounds are read from it wherever used.

## Components and Interfaces

### Public core surface used by Nightfall

Nightfall imports only:

```ts
import {
  Ghost,
  createCompositor,
  createMeter,
  effects,
  type BudgetAdjustmentNotice,
  type CandleFlame,
  type CandleFlickerEffectOptions,
  type Compositor,
  type Effect,
  type EffectKind,
  type Meter,
  type MeterReport,
  type StrobeConfig,
} from 'strobe-guard';
```

`checkMedia` remains part of the core API but is not used by Nightfall. No import may reference `strobe-guard/dist/...`, an internal module, `RgbaFrame`, `FlashMeter`, `EFFECT_RENDER`, or a renderer.

### Game_Screen controller

`screens/game.ts` owns one Game_Screen's runtime resources:

```ts
interface GameScreen {
  readonly element: HTMLElement;
  destroy(): void;
}

function mountGameScreen(options: {
  readonly host: HTMLElement;
  readonly config: NightfallConfig;
  readonly sessionSeed: number;
  readonly onEscape: (result: SessionResult) => void;
  readonly onCandleOut: (result: SessionResult) => void;
}): GameScreen;
```

Mounting creates the room DOM and a fresh `<canvas>`, calls `createCompositor(canvas, config)` exactly once, calls `createMeter(canvas)` exactly once, calls `meter.reset()` before the first frame of the session, constructs `Ghost({ host: ghostHost })`, subscribes to `compositor.onBudgetAdjustment`, and starts the rAF loop. `destroy()` unsubscribes the notice listener, calls `ghost.destroy()`, calls `compositor.destroy()`, and removes the DOM. Restart and retry mount a new Game_Screen after destroying the old one, and the new session also calls `meter.reset()` before its first frame. There is never more than one live Compositor, and an old Meter cannot observe a new session.

### Room and controls

`screens/room.ts` returns the Room_Scene DOM:

- A storm window, two candles with flame anchors, fog layers, and decorative SVG.
- Six Scene_Object buttons: `clock`, `portrait`, `cabinet`, `mirror`, `bookshelf`, and `chest`. Each has an accessible name, visible focus, and a `data-object-id`.
- The Storm_Slider with label, `<output>`, and config min/max/step/default. The minimum is presented as `calm`, the maximum as `maximum`, and the current value is exposed as text.
- The candle visual, whole-second timer, and key readout (`0 / 3 keys`).
- The Meter_Panel and its toggle.
- The hidden Ghost host.
- The effects-layer canvas above the scene.

Object activation calls the controller with `lastClockMs`; the controller does not read pointer coordinates or hover state.

### Candle visual

The candle body is an HTML/CSS element whose height is `remainingMs / candleDurationMs`. Its flame is not CSS: the Game_Screen registers `effects.candleFlicker({ startMs: 0, durationMs: candleTimerMs, flames, intensity })` from Strobe_Config Effect defaults, so the Meter and Flash_Budget see the flame pixels. The candle timer text is the accessible equivalent of the shrinking visual.

### End screens

`escape.ts` renders:

- `You escaped the manor.`
- Elapsed Game_Clock time in seconds.
- Final `maxGeneralPerSecond`, `maxRedPerSecond`, and area status from the retained `MeterReport`.
- `This game checks against the WCAG 2.3.1 flash limits.` plus the measured Within_Flash_Limits status.
- A restart action.

`candleOut.ts` renders:

- `The candle burned out.`
- The discovered-key count.
- `This game checks against the WCAG 2.3.1 flash limits.` plus the measured status.
- A retry action.

Neither screen claims the output is guaranteed harmless or makes a medical claim.

## Data Models

### Strobe_Config

`NightfallConfig extends StrobeConfig` as shown above. The inherited `width`, `height`, `frameDurationMs`, optional `effects`, optional `reducedMotion`, and optional `budget` fields keep the object assignable to `createCompositor`. Nightfall adds `allowedEffects`, `effectDefaults`, `candleTimerMs`, `storm`, and `ghost`. The same object is passed to `createCompositor(canvas, strobeConfig)` and read by logic, scheduling, and tests.

### Effect_Event

Effect_Events are plain data with no rendering code:

```ts
type EffectEvent =
  | { readonly kind: 'lightning'; readonly startMs: number }
  | { readonly kind: 'glitch'; readonly startMs: number; readonly durationMs: number }
  | { readonly kind: 'candleFlicker'; readonly startMs: number; readonly durationMs: number };
```

`createEffect` resolves defaults from `config.effectDefaults`. Start times are Game_Clock milliseconds. Identical initial state, Storm_Intensity input, and Game_Clock timestamps produce identical Effect_Event sequences.

### Game_State and session result

`Game_State` is the immutable record shown in Architecture. `SessionResult` is:

```ts
interface SessionResult {
  readonly outcome: 'escaped' | 'candleOut';
  readonly elapsedMs: number;
  readonly discoveredCount: number;
  readonly report: MeterReport;
}
```

The controller builds it from the final reducer state and `meter.report()`. The end screens render only this record.

### BudgetAdjustmentNotice

The public notice is `{ adjustmentId, effectCount, changedCount }`. It identifies the adjustment operation, not an Effect list. The app stores only the last seen id, so repeated observation of the same notice is idempotent and a later adjustment produces a new message.

### MeterReport

Nightfall uses the existing public shape unchanged:

```ts
interface MeterReport {
  readonly maxGeneralPerSecond: number;
  readonly maxRedPerSecond: number;
  readonly areaExceeded: boolean;
  readonly window: { readonly startMs: number; readonly endMs: number };
}
```

No app code reads private meter state.

### Test models

Tests use small independent models rather than production internals:

- A game-state model computes key discovery, escape/candle-out branching, timer text, and restart from generated inputs.
- A schedule model computes nested-grid strike times and ghost near windows.
- A meter-panel model computes labels and Within_Flash_Limits from generated reports.
- The core tests reuse `tests/fakeCanvas.ts`, `tests/helpers.ts`, and `tests/arbitraries.ts`. App tests use an app-local fake canvas with the same minimal surface so they still import `strobe-guard` only through its public API.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT is appropriate for this feature: the game reducer, nested-grid storm schedule, ghost timeline, meter-panel projection, notice dedupe, candle renderer, and traceability audit are deterministic logic with large input spaces. UI layout, build wiring, and lifecycle calls use example or integration tests. Every rendering property uses a non-vacuous guard (`expect(changed).toBe(true)`) before asserting a flash count, and every property test uses fast-check with `numRuns: 100`, a 30-second timeout, and a fixed seed when a failure must be reproducible.

Reflection was applied before writing this section. R1.1/R1.2/R1.5/R1.7 are package/config smoke checks and do not need separate properties; R1.3/R1.4/R1.6 share one boundary property. R2.1/R2.2 are DOM/CSS examples; R2.3/R2.5/R2.6 share one source/style property and R2.4 has one render-path property. R3.2-R3.5 and R3.7-R3.10 are covered by one game-session model property rather than separate per-criterion properties; R3.6 is covered by the screen projection property. R4.1-R4.4 share one control-model property. R5.1/R5.2/R5.4/R5.5/R5.7/R5.8 share one config/registration property; R5.3/R5.6 are integration examples. R6.1-R6.10 share one scheduling property plus its combined-render assertion. R7.2-R7.7 share one notice/message property, with R7.1/R7.8/R7.9 covered by API, source, and lifecycle examples. R8.3-R8.6 and R8.8 share one meter-panel property; R8.1/R8.2/R8.7 are examples. R9.2/R9.5/R9.6 share the candle property; R9.7/R9.8 share the combined property; R9.1/R9.3/R9.4 are API, registration, and convention checks. R10.1/R10.2/R10.4 share one reduced-motion property; R10.3/R10.5 are CSS/DOM examples. R11.2-R11.6 share one style/wording property; R11.1 is a palette example. R12.1/R12.2 share one determinism property, and R12.3-R12.5/R12.7/R12.8 share one traceability audit property; R12.6 is covered by the two integration seams.

### Property 1: Nightfall stays inside the public package and subfolder boundary

For any app source file, its imports SHALL resolve only to the `strobe-guard` package root or to app-local modules, with no internal package path and no Node or network API; and for any generated static-host subfolder path and any built asset URL, resolving that URL against the subfolder SHALL keep the asset beneath the subfolder. The workspace manifest, TypeScript config, Vite config, and directory layout SHALL also satisfy the package/build invariants.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7**

### Property 2: App source and styles have no direct flashing path

For any app source file, there SHALL be no direct canvas context, shape, image, or pixel-drawing call and no network call; for any CSS `@keyframes` block, only `transform` SHALL be animated while colours and opacity remain fixed; and for any generated screen state, there SHALL be no large saturated-red area. Effect pixels SHALL reach the composited canvas only after `compositor.add(effect)` and `compositor.render(timestampMs)`.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 12.7**

### Property 3: The game session matches a pure three-key, candle-expiry model

For any valid config, object-activation sequence, Storm_Intensity sequence, and non-decreasing Game_Clock timestamps, the reducer SHALL match an independent model: start creates exactly three unfound keys and the configured timer; discovering a key is idempotent and increments the count exactly once; the third key at or before the deadline escapes; expiry before three keys yields candle-out; remaining time equals `max(0, duration - clock)`; timer text equals `ceil(remaining / 1000)`; and restart creates a fresh placement with a zeroed clock. The Escape_Screen and Candle_Out_Screen projections SHALL contain the required outcome, elapsed time or key count, final report, status wording, and restart/retry action for every generated session result.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10**

### Property 4: Every control is keyboard-operable and pointer-equivalent

For any generated control-model state and keyboard interaction sequence, every action (start, each Scene_Object, Storm_Slider, Meter_Panel toggle, restart, retry) SHALL be reachable and activatable using Tab/Shift+Tab, Enter, Space, and arrow keys as appropriate; each Scene_Object SHALL expose a native button role, accessible name, and visible focus; the Storm_Slider SHALL expose the configured min/max/step/value; and pointer activation of the same control SHALL produce the same model transition. No action SHALL depend on hover, pointer position, drag, or multi-touch.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 5: Config drives one compositor and deterministic, order-preserving registration

For any generated valid Strobe_Config and Effect_Event sequence, the Game_Screen SHALL create exactly one Compositor with `createCompositor(canvas, strobeConfig)`; every Effect SHALL be created through the matching `effects.*` factory only when its kind is in `allowedEffects`; start times SHALL be Game_Clock values; identical initial state, intensity input, and timestamps SHALL produce identical Effect_Events; and after any budget adjustment the registered Effect count and order SHALL equal the input. Canvas dimensions, Effect defaults, Candle_Timer duration, and Storm_Slider bounds SHALL come from the config.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8**

### Property 6: Storm and ghost schedules are deterministic, monotone, and within the measured flash limits in combination

For any pair of Storm_Intensity values and any Game_Clock interval, `stormStrikeTimes` SHALL contain at least as many lightning Effect_Events for the higher intensity as for the lower, and maximum intensity SHALL contain strictly more than minimum intensity over one full Candle_Timer interval. For any initial state and clock trace, Storm_Schedule, Ghost_Proximity, and glitch timelines SHALL be identical on repeated runs; a `far -> near` transition SHALL emit exactly one glitch at the current clock with the configured duration; while near, glitch times SHALL follow the deterministic timeline; while far, no glitch SHALL be emitted. Rendering any generated schedule through one Compositor and Meter SHALL produce changed frames, a Meter_Report satisfying Within_Flash_Limits, and an adjusted Effect list with the original count and order.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10**

### Property 7: One real budget adjustment produces exactly one exact Ghost message

For any generated Effect schedule, the number of `BudgetAdjustmentNotice` values SHALL equal the number of operations that actually change at least one Effect's timing or intensity, and re-rendering an unchanged adjusted schedule SHALL emit none. For any notice sequence containing duplicates and later distinct ids, the Nightfall handler SHALL call `ghost.present` exactly once per distinct adjustment id with the exact sentence `I slowed the storm to stay within the flash limits.` and one non-empty next action. A no-op schedule SHALL produce no notice and no message, and a single operation changing multiple Effects SHALL produce one message.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9**

### Property 8: The meter panel is a complete, live projection of the composited report

For any generated MeterReport and toggle sequence, the panel projection SHALL contain `maxGeneralPerSecond` labelled `general flashes`, `maxRedPerSecond` labelled `red flashes`, `flashing area over threshold` or `flashing area within threshold` according to `areaExceeded`, and a Within_Flash_Limits status equal to `(general <= 3 && red <= 3) || !areaExceeded`, together with the phrase `checks against the WCAG 2.3.1 flash limits`. Hiding the panel SHALL NOT stop sampling, and the panel, status, Escape_Screen, and tests SHALL all read the same report produced from the combined Compositor canvas.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8**

### Property 9: Candle flicker is deterministic, non-vacuous, within limits, and static under reduced motion

For any valid `CandleFlickerEffectOptions` and timestamp, two renders SHALL be byte-identical; over any normal-motion sample sequence the composited frames SHALL change, and the Meter_Report SHALL have `maxGeneralPerSecond <= 3` and `maxRedPerSecond <= 3`; and for any sample times with reduced motion active, the composited frames SHALL be byte-identical. The non-vacuous frame-change assertion SHALL precede the flash-count assertions, and the test SHALL use fast-check with `numRuns: 100` and a fixed seed.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6**

### Property 10: Combined lightning, glitch, and candle output preserves every Effect and stays within limits

For any generated combination of lightning, glitch, and candleFlicker Effects registered through one Compositor, the composited frames SHALL change, the combined Meter_Report SHALL satisfy Within_Flash_Limits, and the Flash_Budget SHALL preserve Effect count and registration order. In particular, a candleFlicker Effect SHALL remain present with its flames and intensity intact after any timing adjustment.

**Validates: Requirements 9.7, 9.8**

### Property 11: Reduced motion changes pixels only, never game or schedule traces

For any Effect list and sample times with reduced motion active, all composited frames SHALL be byte-identical and the Meter SHALL report zero general and zero red flashes after the first static sample; a preference change SHALL take effect on the next rendered frame without recreating the Compositor; and for any input/timestamp trace, Game_State, Game_Clock, Candle_Timer, Storm_Schedule, Ghost_Proximity, Hidden_Key placement, and Effect_Event timing SHALL be identical between normal and reduced-motion runs.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5**

### Property 12: Screens use the haunted palette, readable type, one primary action, and measured-outcome wording

For any generated report and screen state, the rendered content SHALL use the `#05070f` / `#f0a832` / `#f5ead6` palette, body text at least 16 px with line-height at least 1.5 and contrast at least 4.5:1 (3:1 for large text and control boundaries), exactly one visually primary action, visible focus, a Ghost hidden until a Budget_Adjustment and then exactly one sentence and one action, the phrase `checks against the WCAG 2.3.1 flash limits` on the Meter_Panel, Escape_Screen, and Candle_Out_Screen, and no guarantee-of-harmlessness or medical-outcome wording.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6**

### Property 13: Game logic is DOM-free and deterministic

For every module under `src/logic/`, there SHALL be no DOM access or rendering call; and for any initial state, player input sequence, Storm_Intensity sequence, and Game_Clock timestamps, two reducer runs SHALL produce deep-equal Game_States and Effect_Event sequences.

**Validates: Requirements 12.1, 12.2**

### Property 14: The suite is traceable, non-vacuous, and retains regressions

For every requirement R1 through R12 and every Property_Test id in the traceability matrix, the Test_Suite SHALL contain a test whose name includes that requirement id and Property_Test id; every Property_Test SHALL use `numRuns: 100` and a 30-second timeout; every test that renders output and asserts a flash count SHALL import the shared `framesEqual` helper and assert a changed-frame guard before the count assertion; app source SHALL contain no direct canvas drawing path, non-public core import, or network call; and every retained shrunk counterexample SHALL have a named regression test containing its seed and requirement id.

**Validates: Requirements 12.3, 12.4, 12.5, 12.6, 12.7, 12.8**

## Error Handling

### Configuration and effect creation

- `strobe.config.ts` is validated at bootstrap. Invalid dimensions, non-positive frame duration, missing Allowed_Effects, invalid storm bounds, or invalid candle defaults produce a visible fatal configuration message and no Game_Session. Tests generate only valid configs.
- `effects.candleFlicker` throws `RangeError` for negative/non-finite `startMs`, non-positive/non-finite `durationMs`, flame coordinates outside `[0, 1]`, radius outside `(0, 1]`, or intensity outside `[0, 1]`. The existing lightning/glitch validation is unchanged.
- `createEffect` throws `RangeError` when an Effect_Event kind is not in `allowedEffects`. Nightfall never catches this to remove content; it is a programming/config error surfaced during development and tests.
- `compositor.add` continues to reject forged Effects with `TypeError`. The updated message names all three factories.

### Compositor, meter, and lifecycle

- `createCompositor` and `createMeter` throw the existing `CompositorError` if the canvas has no 2D context. Game_Screen treats this as a fatal screen error and does not start the rAF loop.
- `compositor.render` throws `RangeError` for non-finite or decreasing timestamps. Because the controller derives a non-decreasing Game_Clock from rAF timestamps, this indicates a lifecycle bug; the controller stops the loop rather than continuing with an invalid rolling window.
- `onBudgetAdjustment` returns an unsubscribe function. The Game_Screen calls it in `destroy()`, and `compositor.destroy()` clears any remaining listeners. Listener exceptions are not allowed to corrupt the paint path: the compositor commits the adjusted schedule and paints first, then notifies listeners.
- `ghost.present` requires a usable DOM like the existing constructor. If `Ghost` cannot be constructed, the Game_Screen continues without the guide; the budget still adjusts and the meter still measures. Leaving the screen calls `ghost.destroy()` only when a Ghost exists.

### Game state and timing

- Activating an unknown object id, or activating after the session has ended, is ignored and returns the current state. It never throws and never changes the key count.
- A Storm_Slider value outside the configured range is clamped to the range before it reaches the reducer. The configured step is used by the native input; programmatic values are validated in tests.
- If a frame timestamp arrives after the Candle_Timer deadline, the reducer resolves activations at that timestamp first, then applies the escape-at-or-before-deadline rule, then candle-out. This ordering is deterministic and avoids a timer/activation race.
- If the browser pauses rAF, the Game_Clock pauses with it. No catch-up burst of storm or ghost events is generated from wall-clock elapsed time; the next frame advances the clock to the next rAF-derived value and schedules from there.

### Reduced motion and styling

- If `matchMedia` is unavailable, the existing compositor defaults to normal motion. Nightfall does not require the preference to run.
- CSS `@media (prefers-reduced-motion: reduce)` only removes Ambient_Motion. It does not hide fog, candles, controls, or status content.

## Testing Strategy

### Dual approach

- **Unit/example tests** pin exact known values, API shape, error paths, DOM semantics, lifecycle calls, and representative screen states.
- **Property tests** verify universal invariants over generated configs, game inputs, timestamps, Effect_Events, reports, notices, and candle options. Both are necessary: examples catch concrete wiring mistakes, while properties catch timing, ordering, and window-boundary bugs.
- Property tests use `fast-check` with `numRuns: 100` and a 30-second timeout. A fixed seed is retained whenever a failure must be reproducible. Each property test name includes its requirement id and Property_Test id, and each carries a comment tag in the form `Feature: nightfall, Property {number}: {property_text}`. Core candle tests use the same convention with the `NF-R9-PT*` ids.

### Core candle tests (add-flashing-effect workflow)

`packages/strobe-guard/tests/candleFlicker.property.test.ts` follows the add-flashing-effect skill:

1. Generate valid candle options with `tests/arbitraries.ts`, including start times, durations, flame positions, and intensity.
2. Create a fake canvas and one Compositor with `effects.candleFlicker(options)`.
3. Render normal-motion frames over the effect duration at 30, 60, or 120 fps, tracking `changed` with the shared `framesEqual` helper.
4. Assert `changed === true` before any flash-count assertion.
5. Assert `maxGeneralPerSecond <= 3` and `maxRedPerSecond <= 3`.
6. Render static frames with `reducedMotion: true` and assert byte-identical successive frames.
7. Use `numRuns: 100` and a fixed seed.

`tests/effects.test.ts` adds factory validation, frozen-value, determinism, delegation, and static-render tests. `tests/compositor.test.ts` adds notice semantics: no notice for a passing schedule, one notice for a multi-effect adjustment, no duplicate on re-render, and a new id for a later adjustment. `tests/publicApi.test.ts` updates the `effects` namespace expectation to `['candleFlicker', 'glitch', 'lightning']` while keeping the five top-level runtime exports exact.

`NF-R9-PT2` is added to `tests/combined.property.test.ts`. It registers lightning, glitch, and candleFlicker through one Compositor, asserts the composited frames changed, checks the combined Meter_Report against the flash limits, and verifies the adjusted list preserves Effect count and kind order. The existing expected-failing lightning+glitch baseline with seed `1547233070` is not skipped, weakened, or deleted. The new three-effect property must pass independently.

### App test files and requirement coverage

| Test file | Property_Test ids | Requirements | Main technique |
| --- | --- | --- | --- |
| `apps/nightfall/tests/publicBoundary.property.test.ts` | `NF-R1-PT1` | R1 | Manifest/tsconfig/Vite checks, source import/network scan, built asset URLs over generated subfolders |
| `apps/nightfall/tests/renderBoundary.property.test.ts` | `NF-R2-PT1`, `NF-R2-PT2` | R2 | Source canvas/CSS scan; generated Effect_Events reach a fake canvas only through `compositor.add`/`render` |
| `apps/nightfall/tests/gameSession.property.test.ts` | `NF-R3-PT1` | R3 | Generated activations and timestamps against an independent game-state model |
| `apps/nightfall/tests/keyboardOperation.property.test.ts` | `NF-R4-PT1` | R4 | Generated keyboard sequences over the control model; happy-dom examples for native semantics and mouse equivalence |
| `apps/nightfall/tests/strobeConfig.property.test.ts` | `NF-R5-PT1` | R5 | Generated valid configs and Effect_Events through the registration helper and fake canvas |
| `apps/nightfall/tests/stormSchedule.property.test.ts` | `NF-R6-PT1` | R6 | Generated intensity pairs, intervals, and proximity timelines; combined compositor/meter render |
| `apps/nightfall/tests/budgetGhost.property.test.ts` | `NF-R7-PT1` | R7 | Public compositor notices from no-op and real-adjustment schedules; dedupe controller with a recording Ghost double |
| `apps/nightfall/tests/meterPanel.property.test.ts` | `NF-R8-PT1` | R8 | Generated reports and toggle sequences; fake-canvas integration compares panel values to the composited report |
| `packages/strobe-guard/tests/candleFlicker.property.test.ts` | `NF-R9-PT1` | R9 | Deterministic, non-vacuous candle rendering, flash limits, static reduced motion |
| `packages/strobe-guard/tests/combined.property.test.ts` | `NF-R9-PT2` | R9 | Three-effect combined output, non-vacuous guard, count/order preservation |
| `apps/nightfall/tests/reducedMotion.property.test.ts` | `NF-R10-PT1` | R10 | Forced `reducedMotion` config, byte-identical frames, identical logic traces |
| `apps/nightfall/tests/styleWording.property.test.ts` | `NF-R11-PT1` | R11 | Generated reports/screen states, palette/type/contrast/primary-action/wording checks |
| `apps/nightfall/tests/determinism.property.test.ts` | `NF-R12-PT1` | R12 | Generated input/timestamp traces run twice and compared deeply |
| `apps/nightfall/tests/traceability.test.ts` | `NF-R12-PT2` | R12 | Test-name/id audit, `numRuns`/timeout audit, non-vacuous guard ordering, source boundaries, regression retention |

### Non-vacuous rendering checks

A property that asserts a flash count on rendered output must first prove that the output changed. The shared pattern is:

```ts
let previous = fake.snapshot();
let changed = false;
for (const timeMs of sampleTimes) {
  compositor.render(timeMs);
  const current = fake.snapshot();
  changed ||= !framesEqual(previous, current);
  previous = current;
}
const report = meter.report();
expect(changed).toBe(true); // the scene really drew something
expect(report.maxGeneralPerSecond).toBeLessThanOrEqual(3);
expect(report.maxRedPerSecond).toBeLessThanOrEqual(3);
```

For reduced motion the guard is stronger: normal-motion output must change while reduced-motion output must be byte-identical. For combined output, each Effect kind must remain present after budgeting, so a pass cannot come from a blank canvas or a removed Effect.

### Traceability audit

`apps/nightfall/tests/traceability.test.ts` scans both `apps/nightfall/tests/**/*.test.ts` and the relevant core test files. It asserts:

- Every requirement R1-R12 and every `NF-R*-PT*` id in the matrix appears in at least one test name.
- Every property test block contains `numRuns: 100` and a 30-second timeout; fixed seeds are present where a regression is retained.
- Every test block that renders output and asserts `maxGeneralPerSecond`, `maxRedPerSecond`, or a full report imports `framesEqual` from the appropriate helpers module and places the changed-frame guard before the count assertion.
- App source has no direct canvas drawing path, no non-public `strobe-guard` import, and no `fetch`, `XMLHttpRequest`, or `node:` usage.
- Every `Regression (seed ...)` marker has a named test containing the seed and requirement id.

The core `tests/traceability.test.ts` continues to enforce the core suite's requirement links and non-vacuous guard conventions. The new candle test is named with `NF-R9-PT1`, which also satisfies the core `R9` link.

### Integration seams

Two integration seams are tested explicitly:

1. **Effect-to-canvas path.** `renderBoundary.property.test.ts` registers generated Effect_Events through the app's `registerEvent` helper with a fake canvas. It asserts the canvas is unchanged before `compositor.render`, changes only after effects are added and rendered, and that app source contains no direct drawing path.
2. **Shared meter report.** `meterPanel.property.test.ts` renders combined Effects through one Compositor, reads `meter.report()`, and asserts the panel model, Within_Flash_Limits status, and any end-screen projection all equal that same report. Toggling the panel does not change the number of meter samples.

### Expected-failing baseline and regression retention

`packages/strobe-guard/tests/combined.property.test.ts` remains the one expected failure under the workspace known-test-state rule, with fixed seed `1547233070`. The new candle and three-effect properties must pass. Failures anywhere else are regressions.

When any property fails, fast-check's shrunk counterexample is copied into a named regression test with its seed and requirement id, while the general property remains. The traceability audit checks that these regression markers are retained. A failing property is never deleted, skipped, or weakened.