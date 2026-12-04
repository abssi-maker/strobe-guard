import { type MediaCheckResult, checkMedia } from 'strobe-guard';

/** Injectable seam over the public `checkMedia`. */
export interface MediaChecker {
  check(blob: Blob): Promise<MediaCheckResult>;
}

/**
 * Wrap a `checkMedia` implementation in a per-tab serial queue so a burst of
 * GIFs never starts concurrent decodes. A failed job does not block the next.
 */
export function createMediaChecker(
  checkMediaImpl: typeof checkMedia,
): MediaChecker {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    check(blob: Blob): Promise<MediaCheckResult> {
      const job = (): Promise<MediaCheckResult> => checkMediaImpl(blob);
      const result = queue.then(job, job);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}

/** Production checker backed by the public `checkMedia`. */
export function createDefaultMediaChecker(): MediaChecker {
  return createMediaChecker(checkMedia);
}
