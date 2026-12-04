import { createFlashBudget } from './budget';
import { EFFECT_RENDER, EFFECT_RENDER_STATIC, type Effect } from './effects';
import {
  type Canvas2dContext,
  type RgbaFrame,
  createFrame,
  fillFrame,
  paintFrame,
} from './frame';
import { createMeterEngine } from './meter';

/** Canvas and effect settings for a compositor. */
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

/**
 * One real shared-budget adjustment. Re-rendering an unchanged adjusted
 * schedule does not produce another notice.
 */
export interface BudgetAdjustmentNotice {
  /** Monotonically increasing per compositor; stable for the same adjustment. */
  readonly adjustmentId: number;
  /** Total registered effects after adjustment. */
  readonly effectCount: number;
  /** Effects whose timing this operation actually changed. */
  readonly changedCount: number;
}

/**
 * Owns the only canvas that reaches the screen. Effects are applied to one
 * shared frame in registration order and the composited frame is painted once
 * per render; there is no other public paint path.
 */
export interface Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly reducedMotion: boolean;
  add(effect: Effect): void;
  render(timestampMs: number): void;
  /** Subscribes to real budget adjustments. Returns an unsubscribe function. */
  onBudgetAdjustment(listener: (notice: BudgetAdjustmentNotice) => void): () => void;
  destroy(): void;
}

/** Thrown when the compositor cannot take ownership of the canvas. */
export class CompositorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CompositorError';
  }
}

/**
 * Internal frame-session listener. Called synchronously after each composited
 * paint with the render timestamp. Exported only for `meter.ts`; it is not
 * part of the package entry point.
 *
 * @internal
 */
export type FrameListener = (timestampMs: number) => void;

interface FrameSession {
  readonly listeners: Set<FrameListener>;
}

type EffectRenderer = (frame: RgbaFrame, timeMs: number, frameDurationMs: number) => void;
type StaticEffectRenderer = (frame: RgbaFrame) => void;
type RenderableEffect = Effect & {
  [EFFECT_RENDER]: EffectRenderer;
  [EFFECT_RENDER_STATIC]: StaticEffectRenderer;
};

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

interface ReducedMotionPreference {
  readonly matches: boolean;
  /** Removes the media-query change listener. */
  readonly unsubscribe: () => void;
}

/**
 * Module-private canvas frame sessions. `createMeter` joins the same session
 * through `subscribeToFrames`, so metering always observes the composited
 * canvas rather than an individual effect.
 */
const frameSessions = new WeakMap<HTMLCanvasElement | OffscreenCanvas, FrameSession>();

function frameSessionFor(canvas: HTMLCanvasElement | OffscreenCanvas): FrameSession {
  let session = frameSessions.get(canvas);
  if (session === undefined) {
    session = { listeners: new Set<FrameListener>() };
    frameSessions.set(canvas, session);
  }
  return session;
}

/**
 * Reads the reduced-motion media query and listens for changes.
 *
 * Returns null when `matchMedia` is unavailable or unusable, so reduced motion
 * defaults to false. Modern `addEventListener` is preferred; the deprecated
 * `addListener` path keeps older Safari working. The listener only updates the
 * caller's flag; the next render observes it.
 */
function observeReducedMotion(
  onChange: (matches: boolean) => void,
): ReducedMotionPreference | null {
  if (typeof globalThis.matchMedia !== 'function') {
    return null;
  }

  let query: MediaQueryList;
  try {
    query = globalThis.matchMedia(REDUCED_MOTION_QUERY);
  } catch {
    return null;
  }

  const listener = (event: MediaQueryListEvent): void => {
    onChange(typeof event?.matches === 'boolean' ? event.matches : query.matches);
  };

  if (
    typeof query.addEventListener === 'function' &&
    typeof query.removeEventListener === 'function'
  ) {
    query.addEventListener('change', listener);
    return {
      matches: query.matches,
      unsubscribe: () => {
        query.removeEventListener('change', listener);
      },
    };
  }

  if (typeof query.addListener === 'function' && typeof query.removeListener === 'function') {
    query.addListener(listener);
    return {
      matches: query.matches,
      unsubscribe: () => {
        query.removeListener(listener);
      },
    };
  }

  return { matches: query.matches, unsubscribe: () => {} };
}

/**
 * Internal hook used by the meter to sample once per rendered frame.
 * Returns an unsubscribe function. Not re-exported from `src/index.ts`.
 *
 * @internal
 */
export function subscribeToFrames(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  listener: FrameListener,
): () => void {
  const session = frameSessionFor(canvas);
  session.listeners.add(listener);

  let subscribed = true;
  return () => {
    if (!subscribed) {
      return;
    }
    subscribed = false;
    session.listeners.delete(listener);
  };
}

/**
 * Creates a compositor that owns `canvas`. Construction validates everything
 * before changing the canvas backing store, so a failure leaves the canvas
 * untouched.
 */
export function createCompositor(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  config: StrobeConfig,
): Compositor {
  if (
    canvas === null ||
    typeof canvas !== 'object' ||
    typeof canvas.getContext !== 'function'
  ) {
    throw new CompositorError('createCompositor requires a canvas with a 2D context');
  }

  // Validate dimensions and config effects before assigning canvas.width or
  // canvas.height: either assignment can clear the caller's canvas.
  const frame = createFrame(config.width, config.height);
  const frameDurationMs = config.frameDurationMs ?? 1000 / 60;
  if (!Number.isFinite(frameDurationMs) || frameDurationMs <= 0) {
    throw new RangeError(
      `frameDurationMs must be a finite positive number, got ${frameDurationMs}`,
    );
  }

  const context = canvas.getContext('2d') as Canvas2dContext | null;
  if (context === null) {
    throw new CompositorError('createCompositor requires a canvas 2D context');
  }

  const registered: RenderableEffect[] = [];
  if (config.effects !== undefined) {
    for (const effect of config.effects) {
      assertRenderableEffect(effect);
      registered.push(effect);
    }
  }

  canvas.width = frame.width;
  canvas.height = frame.height;

  const session = frameSessionFor(canvas);
  let lastTimestampMs: number | null = null;
  let destroyed = false;

  // The shared flash budget is the only place that changes effect timing.
  // It runs lazily after registration changes and before the next paint, so
  // the same config and effect list always produce the same adjusted output.
  const budget = createFlashBudget();
  const budgetMeter = createMeterEngine(frame.width, frame.height);
  let adjustedEffects: readonly Effect[] = registered;
  let budgetDirty = true;
  const adjustmentListeners = new Set<(notice: BudgetAdjustmentNotice) => void>();
  let adjustmentId = 0;
  let lastEmittedAdjusted: readonly Effect[] | null = null;

  // An explicit config override wins and ignores the media query entirely.
  // Otherwise follow the OS/browser preference; a change only updates the
  // flag, and the next render observes it.
  const reducedMotionOverride = config.reducedMotion;
  let reducedMotion = reducedMotionOverride ?? false;
  let stopMotionPreference: (() => void) | null = null;

  if (reducedMotionOverride === undefined) {
    const preference = observeReducedMotion((matches) => {
      reducedMotion = matches;
    });
    if (preference !== null) {
      reducedMotion = preference.matches;
      stopMotionPreference = preference.unsubscribe;
    }
  }

  const add = (effect: Effect): void => {
    assertRenderableEffect(effect);
    registered.push(effect);
    budgetDirty = true;
  };

  const render = (timestampMs: number): void => {
    if (destroyed) {
      return;
    }
    if (!Number.isFinite(timestampMs)) {
      throw new RangeError(`Render timestamp must be finite, got ${timestampMs}`);
    }
    if (lastTimestampMs !== null && timestampMs < lastTimestampMs) {
      throw new RangeError(
        `Render timestamp must be non-decreasing, got ${timestampMs} after ${lastTimestampMs}`,
      );
    }
    lastTimestampMs = timestampMs;

    let pendingNotice: BudgetAdjustmentNotice | null = null;
    if (budgetDirty) {
      const input = [...registered];
      const adjusted = budget.adjust(input, {
        width: frame.width,
        height: frame.height,
        frameDurationMs,
        meter: budgetMeter,
      });
      adjustedEffects = adjusted;

      const changedByBudget: number[] = [];
      for (let index = 0; index < adjusted.length; index += 1) {
        if (!sameEffect(input[index]!, adjusted[index]!)) {
          changedByBudget.push(index);
        }
      }

      if (changedByBudget.length > 0) {
        const newlyChanged = changedByBudget.filter(
          (index) =>
            lastEmittedAdjusted === null ||
            index >= lastEmittedAdjusted.length ||
            !sameEffect(adjusted[index]!, lastEmittedAdjusted[index]!),
        );

        if (newlyChanged.length > 0) {
          adjustmentId += 1;
          pendingNotice = {
            adjustmentId,
            effectCount: adjusted.length,
            changedCount: newlyChanged.length,
          };
          lastEmittedAdjusted = adjusted;
        }
      }

      budgetDirty = false;
    }

    // One shared frame: reset to opaque black, apply effects left-to-right,
    // then paint exactly once. The meter sees this composited canvas only.
    // Reduced motion swaps only the per-effect hook, so the static frame is
    // still composited, painted, and sampled exactly once per render.
    fillFrame(frame, 0, 0, 0);
    if (reducedMotion) {
      for (const effect of adjustedEffects) {
        (effect as RenderableEffect)[EFFECT_RENDER_STATIC](frame);
      }
    } else {
      for (const effect of adjustedEffects) {
        (effect as RenderableEffect)[EFFECT_RENDER](frame, timestampMs, frameDurationMs);
      }
    }
    paintFrame(context, frame);

    for (const listener of [...session.listeners]) {
      listener(timestampMs);
    }

    if (pendingNotice !== null) {
      for (const listener of [...adjustmentListeners]) {
        try {
          listener(pendingNotice);
        } catch {
          // A guide/UI listener must never corrupt the paint path.
        }
      }
    }
  };

  const onBudgetAdjustment = (
    listener: (notice: BudgetAdjustmentNotice) => void,
  ): (() => void) => {
    if (typeof listener !== 'function') {
      throw new TypeError('onBudgetAdjustment requires a listener function');
    }
    if (destroyed) {
      return () => {};
    }

    adjustmentListeners.add(listener);
    let subscribed = true;
    return () => {
      if (!subscribed) {
        return;
      }
      subscribed = false;
      adjustmentListeners.delete(listener);
    };
  };

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;
    stopMotionPreference?.();
    stopMotionPreference = null;
    adjustmentListeners.clear();

    if (frameSessions.get(canvas) === session) {
      frameSessions.delete(canvas);
    }
  };

  return {
    canvas,
    get reducedMotion(): boolean {
      return reducedMotion;
    },
    add,
    render,
    onBudgetAdjustment,
    destroy,
  };
}

/** Effects are equivalent when the budget-visible timing is unchanged. */
function sameEffect(a: Effect, b: Effect): boolean {
  return (
    a === b ||
    (a.kind === b.kind && a.startMs === b.startMs && a.durationMs === b.durationMs)
  );
}

function assertRenderableEffect(effect: unknown): asserts effect is RenderableEffect {
  if (typeof effect !== 'object' || effect === null) {
    throw new TypeError('Effects must be created by effects.lightning(), effects.glitch(), or effects.candleFlicker()');
  }

  const candidate = effect as {
    [EFFECT_RENDER]?: unknown;
    [EFFECT_RENDER_STATIC]?: unknown;
  };
  if (
    typeof candidate[EFFECT_RENDER] !== 'function' ||
    typeof candidate[EFFECT_RENDER_STATIC] !== 'function'
  ) {
    throw new TypeError('Effects must be created by effects.lightning(), effects.glitch(), or effects.candleFlicker()');
  }
}