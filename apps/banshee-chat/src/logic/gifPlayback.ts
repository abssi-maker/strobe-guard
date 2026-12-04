import { type MediaCheckResult, type MeterReport } from 'strobe-guard';
import { isWithinFlashLimits } from './reports';

export type HeldPhase =
  | { readonly kind: 'awaiting' }
  | { readonly kind: 'checking-slowed' }
  | {
      readonly kind: 'slowed';
      readonly slowed: Blob;
      readonly recheck: MeterReport;
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'unverified' }
  | { readonly kind: 'error'; readonly message: string };

export type GifDisplayState =
  | { readonly kind: 'pending' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'shown'; readonly gif: Blob }
  | { readonly kind: 'error'; readonly message: string }
  | {
      readonly kind: 'held';
      readonly result: MediaCheckResult;
      readonly phase: HeldPhase;
    };

export type GifPlaybackAction =
  | { readonly type: 'check-started' }
  | { readonly type: 'check-resolved'; readonly result: MediaCheckResult }
  | { readonly type: 'check-failed'; readonly message: string }
  | { readonly type: 'slowed-requested' }
  | { readonly type: 'slowed-resolved'; readonly result: MediaCheckResult }
  | { readonly type: 'slowed-failed'; readonly message: string };

export const INITIAL_GIF_STATE: GifDisplayState = { kind: 'pending' };

/**
 * Pure per-GIF reducer. `source` is the Blob this tab is checking; it only
 * reaches `shown` when its own result passed. Late or unrelated actions leave
 * the state unchanged.
 */
export function reduceGifPlayback(
  state: GifDisplayState,
  action: GifPlaybackAction,
  source: Blob,
): GifDisplayState {
  switch (state.kind) {
    case 'pending':
      return action.type === 'check-started' ? { kind: 'checking' } : state;
    case 'checking':
      if (action.type === 'check-resolved') {
        if (isWithinFlashLimits(action.result.report)) {
          return { kind: 'shown', gif: source };
        }
        return {
          kind: 'held',
          result: action.result,
          phase:
            action.result.slowedVersion === undefined
              ? { kind: 'unavailable' }
              : { kind: 'awaiting' },
        };
      }
      if (action.type === 'check-failed') {
        return { kind: 'error', message: action.message };
      }
      return state;
    case 'held':
      return reduceHeld(state, action);
    default:
      return state;
  }
}

function reduceHeld(
  state: Extract<GifDisplayState, { kind: 'held' }>,
  action: GifPlaybackAction,
): GifDisplayState {
  const { phase } = state;
  if (phase.kind === 'awaiting' && action.type === 'slowed-requested') {
    return { ...state, phase: { kind: 'checking-slowed' } };
  }
  if (phase.kind !== 'checking-slowed') {
    return state;
  }
  if (action.type === 'slowed-resolved') {
    const slowed = state.result.slowedVersion;
    if (slowed !== undefined && isWithinFlashLimits(action.result.report)) {
      return {
        ...state,
        phase: { kind: 'slowed', slowed, recheck: action.result.report },
      };
    }
    return { ...state, phase: { kind: 'unverified' } };
  }
  if (action.type === 'slowed-failed') {
    return { ...state, phase: { kind: 'error', message: action.message } };
  }
  return state;
}
