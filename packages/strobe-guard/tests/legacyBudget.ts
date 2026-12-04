// Test-only legacy oracle: verbatim copy of src/budget.ts at the unfixed commit 6928c06. Nothing under src/ may import this file.
import { EFFECT_RENDER, EFFECT_RETARGET, type Effect } from '../src/effects';
import { type RgbaFrame, createFrame, fillFrame } from '../src/frame';
import { FlashMeter } from '../src/flashMeter';
import { lineariseChannel } from '../src/luminance';
import { type MeterEngine, type MeterReport } from '../src/meter';

/**
 * Everything the shared flash budget needs to measure a candidate schedule.
 *
 * The meter is supplied by the caller and is reset before and after each
 * simulation, so budgeting never disturbs an app-facing meter.
 *
 * @internal
 */
export interface BudgetContext {
  readonly width: number;
  readonly height: number;
  readonly frameDurationMs: number;
  readonly meter: MeterEngine;
}

/**
 * Shared flash budget contract. An implementation must preserve effect count
 * and order, adjusting only timing and intensity.
 *
 * @internal
 */
export interface FlashBudget {
  /** Returns adjusted effects. Must preserve effect count and order. */
  adjust(effects: readonly Effect[], context: BudgetContext): readonly Effect[];
}

/** WCAG 2.3.1 allows at most three general and three red flashes per second. */
const FLASH_LIMIT_PER_SECOND = 3;
const WINDOW_MS = 1000;

/** Safety bound for the per-effect placement search. */
const MAX_PLACEMENT_ITERATIONS = 64;

/**
 * Small scenes use the original full scheduler. The append-only cache pays
 * off once long-running sessions start accumulating effects.
 */
const INCREMENTAL_BUDGET_THRESHOLD = 32;

/**
 * Linearised sRGB lookup. Building the table once keeps budget simulation
 * cheap while producing exactly the same luminance values as
 * `meanRelativeLuminance`.
 */
const LINEARISED_CHANNEL = Array.from({ length: 256 }, (_, channel) =>
  lineariseChannel(channel),
);

/**
 * Creates the shared flash budget. The budget is deterministic: it uses no
 * randomness or wall-clock time, and the same effect list always produces the
 * same adjusted list.
 *
 * @internal
 */
export function createLegacyFlashBudget(): FlashBudget {
  let cache: BudgetCache | null = null;

  return {
    adjust(
      effectList: readonly Effect[],
      context: BudgetContext,
    ): readonly Effect[] {
      const grid = createTimeGrid(context.frameDurationMs);
      const contextKey = `${context.width}x${context.height}@${context.frameDurationMs}`;

      if (effectList.length <= INCREMENTAL_BUDGET_THRESHOLD) {
        const adjusted = adjustFull(effectList, context, grid);
        cache = {
          contextKey,
          input: effectList,
          adjusted,
          trace: [],
          flashTimes: [],
          originalOverLimit: false,
        };
        return adjusted;
      }

      const prefixLength = cache === null
        ? 0
        : commonPrefixLength(cache.input, effectList);
      const canAppend =
        cache !== null &&
        cache.contextKey === contextKey &&
        prefixLength === cache.input.length &&
        effectList.length >= cache.input.length;

      if (canAppend && cache !== null) {
        if (effectList.length === cache.input.length) {
          return cache.adjusted;
        }

        let baseCache = cache;
        if (baseCache.trace.length === 0) {
          const baseTrace = traceForEffects(baseCache.adjusted, context, grid);
          baseCache = {
            ...baseCache,
            trace: baseTrace,
            flashTimes: flashTimesOf(baseTrace, grid),
          };
        }

        const newEffects = effectList.slice(baseCache.input.length);
        let originalOverLimit = baseCache.originalOverLimit;
        if (!originalOverLimit) {
          originalOverLimit = !withinLimits(
            simulateReport(effectList, context, grid),
          );
        }

        if (!originalOverLimit) {
          const trace = traceForEffects(effectList, context, grid);
          cache = {
            contextKey,
            input: effectList,
            adjusted: effectList,
            trace,
            flashTimes: flashTimesOf(trace, grid),
            originalOverLimit: false,
          };
          return effectList;
        }

        const scheduled = appendScheduledEffects(
          baseCache,
          effectList,
          newEffects,
          context,
          grid,
        );
        cache = {
          contextKey,
          input: effectList,
          adjusted: scheduled.adjusted,
          trace: scheduled.trace,
          flashTimes: scheduled.flashTimes,
          originalOverLimit: true,
        };
        return scheduled.adjusted;
      }

      const adjusted = adjustFull(effectList, context, grid);
      const trace = traceForEffects(adjusted, context, grid);
      cache = {
        contextKey,
        input: effectList,
        adjusted,
        trace,
        flashTimes: flashTimesOf(trace, grid),
        originalOverLimit: !withinLimits(
          simulateReport(effectList, context, grid),
        ),
      };
      return adjusted;
    },
  };
}

interface BudgetCache {
  readonly contextKey: string;
  readonly input: readonly Effect[];
  readonly adjusted: readonly Effect[];
  readonly trace: readonly number[];
  readonly flashTimes: readonly number[];
  readonly originalOverLimit: boolean;
}

interface ScheduleState {
  readonly adjusted: readonly Effect[];
  readonly trace: number[];
  readonly flashTimes: number[];
}

/**
 * Coordinates every effect as one budget.
 *
 * Strategy:
 * 1. If the combined output already passes, leave every effect untouched.
 * 2. Otherwise place effects in start-time order, each at the earliest time
 *    that keeps the combined trace within three general flashes per rolling
 *    second. Effects never overlap, so their individual traces combine
 *    exactly, and delaying one effect cannot change an earlier one.
 * 3. Verify the adjusted schedule with the same meter engine used for
 *    rendered output. If a boundary case still fails, fall back to a
 *    conservative schedule with more than one second between effects.
 *
 * Effect count and array order are preserved; only start times move. No
 * effect is removed or dimmed.
 */
function adjustFull(
  effectList: readonly Effect[],
  context: BudgetContext,
  grid: TimeGrid,
): readonly Effect[] {
  if (effectList.length === 0) {
    return effectList;
  }

  const originalReport = simulateReport(effectList, context, grid);
  if (withinLimits(originalReport)) {
    return effectList;
  }

  const scheduled = scheduleEffects(effectList, context, grid);
  const scheduledReport = simulateReport(scheduled, context, grid);
  if (withinLimits(scheduledReport)) {
    return scheduled;
  }

  const conservative = conservativeSchedule(effectList, context);
  const conservativeReport = simulateReport(conservative, context, grid);
  if (withinLimits(conservativeReport)) {
    return conservative;
  }

  // Both schedules are deterministic; keep the one with the lower combined
  // overrun rather than returning an unverified improvement.
  return overrunScore(scheduledReport) <= overrunScore(conservativeReport)
    ? scheduled
    : conservative;
}

/** Shared pass rule: within the general/red limits, or the area exception. */
function withinLimits(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= FLASH_LIMIT_PER_SECOND &&
      report.maxRedPerSecond <= FLASH_LIMIT_PER_SECOND) ||
    !report.areaExceeded
  );
}

function overrunScore(report: MeterReport): number {
  return report.maxGeneralPerSecond + report.maxRedPerSecond;
}

/**
 * Monotonic sample-time grid. Times are accumulated exactly like the render
 * loops (`t += frameDurationMs`), so a scheduled frame and the frame the
 * compositor later paints share the same timestamp.
 */
interface TimeGrid {
  at(index: number): number;
}

type RenderableEffect = Effect & {
  [EFFECT_RENDER](frame: RgbaFrame, timeMs: number, frameDurationMs: number): void;
};

type RetargetableEffect = Effect & {
  [EFFECT_RETARGET](startMs: number): Effect;
};

function createTimeGrid(frameDurationMs: number): TimeGrid {
  const times: number[] = [];

  return {
    at(index: number): number {
      while (times.length <= index) {
        const previous = times.length === 0 ? 0 : times[times.length - 1]!;
        times.push(times.length === 0 ? 0 : previous + frameDurationMs);
      }
      return times[index]!;
    },
  };
}

/** Renders the combined effect list through the internal meter engine. */
function simulateReport(
  effectList: readonly Effect[],
  context: BudgetContext,
  grid: TimeGrid,
): MeterReport {
  const { width, height, frameDurationMs, meter } = context;
  const frame = createFrame(width, height);
  let lastEndMs = 0;

  for (const effect of effectList) {
    lastEndMs = Math.max(lastEndMs, effect.startMs + effect.durationMs);
  }
  const horizonMs = lastEndMs + WINDOW_MS;

  meter.reset();
  if (effectList.length <= INCREMENTAL_BUDGET_THRESHOLD) {
    for (let index = 0; ; index += 1) {
      const timestampMs = grid.at(index);
      if (timestampMs > horizonMs) {
        break;
      }
      fillFrame(frame, 0, 0, 0);
      for (const effect of effectList) {
        (effect as RenderableEffect)[EFFECT_RENDER](
          frame,
          timestampMs,
          frameDurationMs,
        );
      }
      meter.sample(frame.data, width, height, timestampMs);
    }
  } else {
    const order = effectOrder(effectList);
    const active = new Set<number>();
    let next = 0;

    for (let index = 0; ; index += 1) {
      const timestampMs = grid.at(index);
      if (timestampMs > horizonMs) {
        break;
      }

      while (
        next < order.length &&
        effectList[order[next]!]!.startMs <= timestampMs
      ) {
        active.add(order[next]!);
        next += 1;
      }
      for (const effectIndex of active) {
        const effect = effectList[effectIndex]!;
        if (timestampMs >= effect.startMs + effect.durationMs) {
          active.delete(effectIndex);
        }
      }

      fillFrame(frame, 0, 0, 0);
      const activeInOrder = [...active].sort((a, b) => a - b);
      for (const effectIndex of activeInOrder) {
        (effectList[effectIndex]! as RenderableEffect)[EFFECT_RENDER](
          frame,
          timestampMs,
          frameDurationMs,
        );
      }
      meter.sample(frame.data, width, height, timestampMs);

      const current = meter.report();
      if (
        current.areaExceeded &&
        (current.maxGeneralPerSecond > FLASH_LIMIT_PER_SECOND ||
          current.maxRedPerSecond > FLASH_LIMIT_PER_SECOND)
      ) {
        meter.reset();
        return current;
      }
    }
  }

  const report = meter.report();
  meter.reset();
  return report;
}

/**
 * Greedy earliest-fit scheduler. Effects are placed in start-time order and
 * never overlap, so the combined luminance trace is just the concatenation of
 * per-effect traces. A new effect is moved later until every rolling
 * one-second window holds at most three flashes.
 */
function scheduleEffects(
  effectList: readonly Effect[],
  context: BudgetContext,
  grid: TimeGrid,
): readonly Effect[] {
  const { width, height, frameDurationMs } = context;
  const frame = createFrame(width, height);
  const order = effectOrder(effectList);
  const placements = new Map<number, number>();

  // Luminance per frame, including one trailing black frame after each
  // placed effect. `trace.length` is the first free frame index.
  let trace: number[] = [];
  let placedFlashTimes: number[] = [];

  for (const index of order) {
    const effect = effectList[index]!;
    const originalFirstFrame = firstFrameAtOrAfter(effect.startMs, grid, frameDurationMs);
    let candidateFrame = Math.max(originalFirstFrame, trace.length);
    let placed = false;

    for (let iteration = 0; iteration < MAX_PLACEMENT_ITERATIONS; iteration += 1) {
      const startMs =
        candidateFrame === originalFirstFrame
          ? effect.startMs
          : grid.at(candidateFrame);
      const values = renderSegment(
        effect,
        startMs,
        candidateFrame,
        frame,
        frameDurationMs,
        grid,
      );

      const candidateTrace = trace.slice();
      while (candidateTrace.length < candidateFrame) {
        candidateTrace.push(0);
      }
      candidateTrace.push(...values);
      candidateTrace.push(0);

      const allFlashTimes = flashTimesOf(candidateTrace, grid);
      if (maxInAnyWindow(allFlashTimes) <= FLASH_LIMIT_PER_SECOND) {
        trace = candidateTrace;
        placedFlashTimes = allFlashTimes;
        placements.set(index, startMs);
        placed = true;
        break;
      }

      const newFlashTimes = allFlashTimes.filter(
        (timestampMs) => timestampMs >= grid.at(candidateFrame),
      );
      const shiftFrames = requiredShiftFrames(
        placedFlashTimes,
        newFlashTimes,
        frameDurationMs,
      );

      if (shiftFrames === null) {
        // This effect alone exceeds the limit; delaying it cannot help.
        break;
      }
      candidateFrame += Math.max(1, shiftFrames);
    }

    if (!placed) {
      // Conservative fallback for this effect: start it more than one second
      // after the previous trace so no rolling window spans both.
      const earliestMs =
        (trace.length === 0 ? 0 : grid.at(trace.length - 1)) +
        WINDOW_MS +
        frameDurationMs;
      const fallbackFrame = firstFrameAtOrAfter(
        Math.max(effect.startMs, earliestMs),
        grid,
        frameDurationMs,
      );
      const startMs = fallbackFrame === originalFirstFrame
        ? effect.startMs
        : grid.at(fallbackFrame);
      const values = renderSegment(
        effect,
        startMs,
        fallbackFrame,
        frame,
        frameDurationMs,
        grid,
      );
      while (trace.length < fallbackFrame) {
        trace.push(0);
      }
      trace.push(...values);
      trace.push(0);
      placedFlashTimes = flashTimesOf(trace, grid);
      placements.set(index, startMs);
    }
  }

  return effectList.map((effect, index) => {
    const startMs = placements.get(index);
    if (startMs === undefined || startMs === effect.startMs) {
      return effect;
    }
    return retarget(effect, startMs);
  });
}

/**
 * Renders one effect's mean-luminance trace at an exact start time. Frames
 * outside the effect's active interval are black, matching the compositor's
 * reset-before-render behaviour.
 */
function renderSegment(
  effect: Effect,
  startMs: number,
  firstFrame: number,
  frame: RgbaFrame,
  frameDurationMs: number,
  grid: TimeGrid,
): number[] {
  const values: number[] = [];
  const endMs = startMs + effect.durationMs;
  // The renderer hook closes over the effect's own start time, so a delayed
  // candidate must be rendered through an equivalent retargeted effect.
  const scheduledEffect = startMs === effect.startMs ? effect : retarget(effect, startMs);

  for (let index = firstFrame; ; index += 1) {
    const timestampMs = grid.at(index);
    if (timestampMs >= endMs) {
      break;
    }
    if (timestampMs < startMs) {
      continue;
    }

    fillFrame(frame, 0, 0, 0);
    (scheduledEffect as RenderableEffect)[EFFECT_RENDER](frame, timestampMs, frameDurationMs);
    values.push(meanLuminance(frame));
  }

  return values;
}

/** Mean relative luminance, using the same linearisation as the meter. */
function meanLuminance(frame: RgbaFrame): number {
  const pixelCount = frame.width * frame.height;
  if (pixelCount === 0) {
    return 0;
  }

  const { data } = frame;
  let total = 0;
  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 4;
    total +=
      0.2126 * LINEARISED_CHANNEL[data[offset]!]! +
      0.7152 * LINEARISED_CHANNEL[data[offset + 1]!]! +
      0.0722 * LINEARISED_CHANNEL[data[offset + 2]!]!;
  }

  return total / pixelCount;
}

/** General-flash timestamps for a luminance trace. */
function flashTimesOf(trace: readonly number[], grid: TimeGrid): number[] {
  const meter = new FlashMeter();
  for (let index = 0; index < trace.length; index += 1) {
    meter.sampleLuminance(trace[index]!, grid.at(index));
  }
  return [...meter.flashTimestamps];
}

/** Greatest number of timestamps in any closed 1000 ms interval. */
function maxInAnyWindow(sortedTimes: readonly number[]): number {
  let max = 0;
  let start = 0;

  for (let end = 0; end < sortedTimes.length; end += 1) {
    while (sortedTimes[end]! - sortedTimes[start]! > WINDOW_MS) {
      start += 1;
    }
    max = Math.max(max, end - start + 1);
  }

  return max;
}

/**
 * Frames to move the new effect so the union of previous and new flash times
 * satisfies `flash[i + 3] - flash[i] > 1000`. Only cross-boundary constraints
 * can be fixed by delaying; an effect that exceeds the limit on its own
 * returns null.
 */
function requiredShiftFrames(
  previous: readonly number[],
  added: readonly number[],
  frameDurationMs: number,
): number | null {
  if (maxInAnyWindow(added) > FLASH_LIMIT_PER_SECOND) {
    return null;
  }

  const union = [...previous, ...added];
  let requiredMs = 0;
  const firstIndex = Math.max(0, previous.length - 3);

  for (let index = firstIndex; index < previous.length; index += 1) {
    if (index + 3 >= union.length) {
      break;
    }
    const difference = union[index + 3]! - union[index]!;
    if (difference <= WINDOW_MS) {
      requiredMs = Math.max(requiredMs, WINDOW_MS - difference);
    }
  }

  if (requiredMs <= 0) {
    return 1;
  }

  return Math.floor(requiredMs / frameDurationMs) + 1;
}

function firstFrameAtOrAfter(
  startMs: number,
  grid: TimeGrid,
  frameDurationMs: number,
): number {
  let index = Math.max(0, Math.floor(startMs / frameDurationMs) - 2);
  while (grid.at(index) < startMs) {
    index += 1;
  }
  return index;
}

function effectOrder(effectList: readonly Effect[]): number[] {
  return effectList
    .map((_, index) => index)
    .sort((a, b) => {
      const startDifference = effectList[a]!.startMs - effectList[b]!.startMs;
      return startDifference !== 0 ? startDifference : a - b;
    });
}

/**
 * Last-resort deterministic schedule: more than one second of separation
 * between effects, so no rolling window can contain flashes from two effects.
 */
function conservativeSchedule(
  effectList: readonly Effect[],
  context: BudgetContext,
): readonly Effect[] {
  const placements = new Map<number, number>();
  let earliestMs = 0;

  for (const index of effectOrder(effectList)) {
    const effect = effectList[index]!;
    const startMs = Math.max(effect.startMs, earliestMs);
    placements.set(index, startMs);
    earliestMs = startMs + effect.durationMs + WINDOW_MS + context.frameDurationMs;
  }

  return effectList.map((effect, index) => {
    const startMs = placements.get(index)!;
    return startMs === effect.startMs ? effect : retarget(effect, startMs);
  });
}

function commonPrefixLength(
  first: readonly Effect[],
  second: readonly Effect[],
): number {
  const limit = Math.min(first.length, second.length);
  let length = 0;
  while (length < limit && first[length] === second[length]) {
    length += 1;
  }
  return length;
}

/**
 * Mean-luminance trace of an effect list, including a trailing black frame.
 * Uses an active-set sweep so long schedules do not repeatedly call inactive
 * renderers.
 */
function traceForEffects(
  effectList: readonly Effect[],
  context: BudgetContext,
  grid: TimeGrid,
): number[] {
  if (effectList.length === 0) {
    return [0];
  }

  const frame = createFrame(context.width, context.height);
  const order = effectOrder(effectList);
  const active = new Set<number>();
  const trace: number[] = [];
  let lastEndMs = 0;
  let next = 0;

  for (const effect of effectList) {
    lastEndMs = Math.max(lastEndMs, effect.startMs + effect.durationMs);
  }

  for (let index = 0; ; index += 1) {
    const timestampMs = grid.at(index);
    if (timestampMs > lastEndMs) {
      break;
    }

    while (
      next < order.length &&
      effectList[order[next]!]!.startMs <= timestampMs
    ) {
      active.add(order[next]!);
      next += 1;
    }
    for (const effectIndex of active) {
      const effect = effectList[effectIndex]!;
      if (timestampMs >= effect.startMs + effect.durationMs) {
        active.delete(effectIndex);
      }
    }

    fillFrame(frame, 0, 0, 0);
    const activeInOrder = [...active].sort((a, b) => a - b);
    for (const effectIndex of activeInOrder) {
      (effectList[effectIndex]! as RenderableEffect)[EFFECT_RENDER](
        frame,
        timestampMs,
        context.frameDurationMs,
      );
    }
    trace.push(meanLuminance(frame));
  }

  trace.push(0);
  return trace;
}

/**
 * Appends newly registered effects to an existing schedule without moving the
 * already-adjusted prefix. This keeps long-running sessions from redoing the
 * whole placement search every time one effect is added.
 */
function appendScheduledEffects(
  cache: BudgetCache,
  allEffects: readonly Effect[],
  newEffects: readonly Effect[],
  context: BudgetContext,
  grid: TimeGrid,
): ScheduleState {
  const frame = createFrame(context.width, context.height);
  const placements = new Map<number, number>();
  let trace = [...cache.trace];
  let flashTimes = [...cache.flashTimes];
  const firstNewIndex = cache.input.length;

  for (let offset = 0; offset < newEffects.length; offset += 1) {
    const effect = newEffects[offset]!;
    const effectIndex = firstNewIndex + offset;
    const originalFirstFrame = firstFrameAtOrAfter(
      effect.startMs,
      grid,
      context.frameDurationMs,
    );
    let candidateFrame = Math.max(originalFirstFrame, trace.length);
    let placed = false;

    for (let iteration = 0; iteration < MAX_PLACEMENT_ITERATIONS; iteration += 1) {
      const startMs = candidateFrame === originalFirstFrame
        ? effect.startMs
        : grid.at(candidateFrame);
      const values = renderSegment(
        effect,
        startMs,
        candidateFrame,
        frame,
        context.frameDurationMs,
        grid,
      );
      const candidateTrace = trace.slice();
      while (candidateTrace.length < candidateFrame) {
        candidateTrace.push(0);
      }
      candidateTrace.push(...values);
      candidateTrace.push(0);

      const candidateFlashTimes = flashTimesOf(candidateTrace, grid);
      if (maxInAnyWindow(candidateFlashTimes) <= FLASH_LIMIT_PER_SECOND) {
        trace = candidateTrace;
        flashTimes = candidateFlashTimes;
        placements.set(effectIndex, startMs);
        placed = true;
        break;
      }

      const addedFlashTimes = candidateFlashTimes.slice(flashTimes.length);
      const shiftFrames = requiredShiftFrames(
        flashTimes,
        addedFlashTimes,
        context.frameDurationMs,
      );
      if (shiftFrames === null) {
        break;
      }
      candidateFrame += Math.max(1, shiftFrames);
    }

    if (!placed) {
      const fallback = scheduleEffects(allEffects, context, grid);
      const fallbackTrace = traceForEffects(fallback, context, grid);
      return {
        adjusted: fallback,
        trace: fallbackTrace,
        flashTimes: flashTimesOf(fallbackTrace, grid),
      };
    }
  }

  const adjusted = allEffects.map((effect, index) => {
    if (index < firstNewIndex) {
      return cache.adjusted[index]!;
    }
    const startMs = placements.get(index);
    if (startMs === undefined || startMs === effect.startMs) {
      return effect;
    }
    return retarget(effect, startMs);
  });

  return { adjusted, trace, flashTimes };
}

/**
 * Creates an equivalent effect with a new start time. The internal retarget
 * hook preserves effect-specific options such as glitch duration and candle
 * flame geometry, so budgeting never strips an effect's content.
 */
function retarget(effect: Effect, startMs: number): Effect {
  return (effect as RetargetableEffect)[EFFECT_RETARGET](startMs);
}