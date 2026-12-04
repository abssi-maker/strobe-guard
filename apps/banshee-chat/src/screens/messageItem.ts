import { strobeConfig } from '../../strobe.config';
import {
  type GifDisplayState,
  type GifPlaybackAction,
  INITIAL_GIF_STATE,
  reduceGifPlayback,
} from '../logic/gifPlayback';
import { type MediaChecker } from '../logic/mediaCheck';
import { type Message } from '../logic/messages';
import { formatRateNote } from '../logic/rateNote';
import { type GhostGuide, createGhostGuide } from './ghostGuide';

type GifMessage = Extract<Message, { kind: 'gif' }>;

export interface GifItemOptions {
  readonly message: GifMessage;
  readonly checker: MediaChecker;
  /** Called when the card's visible text changes, for the live region. */
  readonly onNotice?: (text: string) => void;
}

export interface GifItem {
  readonly element: HTMLLIElement;
  state(): GifDisplayState;
  /** Revokes object URLs and stops reacting to late check results. */
  destroy(): void;
}

/**
 * Render one GIF Message. Every tab checks its own copy of the bytes first:
 * until that check passes, the card holds a static Placeholder and contains no
 * `img` at all. Object URLs are created lazily, only for a passing Blob (the
 * original when it passed, or the slowed version once re-checked), cached per
 * Message and revoked on replacement, destroy and `pagehide`.
 */
export function createGifItem(options: GifItemOptions): GifItem {
  const { message, checker } = options;
  const item = document.createElement('li');
  item.className = 'message';
  item.dataset.messageId = message.id;
  item.dataset.kind = 'gif';

  const sender = document.createElement('strong');
  sender.className = 'message-sender';
  sender.textContent = message.sender;
  const body = document.createElement('div');
  body.className = 'message-body gif-body';
  item.append(sender, ': ', body);

  let state: GifDisplayState = INITIAL_GIF_STATE;
  let destroyed = false;
  let objectUrl: { readonly blob: Blob; readonly url: string } | null = null;

  const revoke = (): void => {
    if (objectUrl !== null) {
      URL.revokeObjectURL(objectUrl.url);
      objectUrl = null;
    }
  };
  const urlFor = (blob: Blob): string => {
    if (objectUrl !== null && objectUrl.blob === blob) {
      return objectUrl.url;
    }
    revoke();
    objectUrl = { blob, url: URL.createObjectURL(blob) };
    return objectUrl.url;
  };

  const placeholder = (text: string): void => {
    const box = document.createElement('div');
    box.className = 'gif-placeholder';
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', 'GIF placeholder');
    const note = document.createElement('p');
    note.className = 'gif-note';
    note.textContent = text;
    body.replaceChildren(box, note);
  };

  const picture = (blob: Blob): void => {
    const img = document.createElement('img');
    img.className = 'gif-image';
    img.alt =
      message.gif.fileName === undefined
        ? `GIF from ${message.sender}`
        : `GIF from ${message.sender}: ${message.gif.fileName}`;
    img.src = urlFor(blob);
    body.replaceChildren(img);
  };

  let guide: GhostGuide | null = null;
  const dropGuide = (): void => {
    guide?.destroy();
    guide = null;
  };

  const render = (): void => {
    // The Ghost exists only while an over-limit decision is pending (or its
    // re-check is running, with the action disabled).
    const offering =
      strobeConfig.failureAction.offerSlowedVersion &&
      state.kind === 'held' &&
      (state.phase.kind === 'awaiting' || state.phase.kind === 'checking-slowed');
    if (!offering) {
      dropGuide();
    }
    switch (state.kind) {
      case 'pending':
      case 'checking':
        revoke();
        placeholder('Checking this GIF…');
        return;
      case 'error':
        revoke();
        placeholder(state.message);
        return;
      case 'shown':
        picture(state.gif);
        return;
      case 'held': {
        const { phase } = state;
        if (phase.kind === 'slowed') {
          picture(phase.slowed);
          const rate = document.createElement('p');
          rate.className = 'gif-note rate-note';
          rate.textContent = formatRateNote(state.result.report, phase.recheck);
          body.append(rate);
          return;
        }
        // The original over-limit Blob is never turned into a URL.
        revoke();
        if (phase.kind === 'unavailable') {
          placeholder(strobeConfig.heldNotes.slowedUnavailable);
        } else if (phase.kind === 'error') {
          placeholder(phase.message);
        } else if (phase.kind === 'unverified') {
          placeholder(strobeConfig.heldNotes.slowedUnverified);
        } else {
          placeholder(strobeConfig.heldNotes.held);
          if (!strobeConfig.failureAction.offerSlowedVersion) {
            return;
          }
          if (guide === null) {
            guide = createGhostGuide(() => dispatch({ type: 'slowed-requested' }));
          }
          guide.setBusy(phase.kind === 'checking-slowed');
          body.append(guide.element);
        }
      }
    }
  };

  const dispatch = (action: GifPlaybackAction): void => {
    if (destroyed) {
      return;
    }
    const next = reduceGifPlayback(state, action, message.gif.blob);
    if (next === state) {
      return;
    }
    const wasChecking =
      state.kind === 'held' && state.phase.kind === 'checking-slowed';
    state = next;
    render();
    if (
      !wasChecking &&
      state.kind === 'held' &&
      state.phase.kind === 'checking-slowed' &&
      state.result.slowedVersion !== undefined
    ) {
      // Re-check the exact Slowed_Version Blob on this tab, in the same queue.
      checker.check(state.result.slowedVersion).then(
        (result) => dispatch({ type: 'slowed-resolved', result }),
        () => {
          dispatch({
            type: 'slowed-failed',
            message: 'The slowed version could not be checked on this device.',
          });
          options.onNotice?.('A slowed GIF could not be checked.');
        },
      );
    }
  };

  render();
  dispatch({ type: 'check-started' });
  checker.check(message.gif.blob).then(
    (result) => dispatch({ type: 'check-resolved', result }),
    () => {
      dispatch({
        type: 'check-failed',
        message: 'This GIF could not be decoded, so it is not shown.',
      });
      options.onNotice?.('A GIF could not be decoded.');
    },
  );

  const onPageHide = (): void => revoke();
  window.addEventListener('pagehide', onPageHide);

  return {
    element: item,
    state: (): GifDisplayState => state,
    destroy(): void {
      destroyed = true;
      window.removeEventListener('pagehide', onPageHide);
      revoke();
      dropGuide();
      body.replaceChildren();
    },
  };
}
