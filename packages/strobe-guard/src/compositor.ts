import { EFFECT_RENDER, type Effect } from './effects';
import {
  type Canvas2dContext,
  type RgbaFrame,
  createFrame,
  fillFrame,
  paintFrame,
} from './frame';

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
 * Owns the only canvas that reaches the screen. Effects are applied to one
 * shared frame in registration order and the composited frame is painted once
 * per render; there is no other public paint path.
 */
export interface Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly reducedMotion: boolean;
  add(effect: Effect): void;
  render(timestampMs: number): void;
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
type RenderableEffect = Effect & { [EFFECT_RENDER]: EffectRenderer };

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

  const add = (effect: Effect): void => {
    assertRenderableEffect(effect);
    registered.push(effect);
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

    // One shared frame: reset to opaque black, apply effects left-to-right,
    // then paint exactly once. The meter sees this composited canvas only.
    fillFrame(frame, 0, 0, 0);
    for (const effect of registered) {
      effect[EFFECT_RENDER](frame, timestampMs, frameDurationMs);
    }
    paintFrame(context, frame);

    for (const listener of [...session.listeners]) {
      listener(timestampMs);
    }
  };

  const destroy = (): void => {
    if (destroyed) {
      return;
    }
    destroyed = true;

    if (frameSessions.get(canvas) === session) {
      frameSessions.delete(canvas);
    }
  };

  return {
    canvas,
    // Task 4.2 adds the config override and matchMedia tracking.
    get reducedMotion(): boolean {
      return false;
    },
    add,
    render,
    destroy,
  };
}

function assertRenderableEffect(effect: unknown): asserts effect is RenderableEffect {
  if (
    typeof effect !== 'object' ||
    effect === null ||
    typeof (effect as { [EFFECT_RENDER]?: unknown })[EFFECT_RENDER] !== 'function'
  ) {
    throw new TypeError('Effects must be created by effects.lightning() or effects.glitch()');
  }
}