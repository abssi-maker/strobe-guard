import { type BansheeStrobeConfig } from '../../strobe.config';

/** Why a candidate GIF was rejected before any Message existed. */
export type GifRejection =
  | { readonly ok: false; readonly reason: 'type'; readonly message: string }
  | { readonly ok: false; readonly reason: 'size'; readonly message: string };

export type GifValidation = { readonly ok: true } | GifRejection;

/** Local error for a file that is not an accepted GIF type. */
export const GIF_TYPE_ERROR = 'Only GIF is supported.';

/** Local error for a GIF over the configured size limit. */
export function gifSizeError(config: BansheeStrobeConfig): string {
  return `GIFs must be ${config.media.sizeLimitLabel} or smaller.`;
}

/** Strip MIME parameters and lower-case, e.g. `IMAGE/GIF; x=y` -> `image/gif`. */
function normaliseMime(type: string): string {
  return (type.split(';')[0] ?? '').trim().toLowerCase();
}

/** The accepted MIME types, derived from the checked kinds in Strobe_Config. */
export function acceptedMimeTypes(config: BansheeStrobeConfig): readonly string[] {
  return config.media.checkedKinds.map((kind) => config.media.mimeByKind[kind]);
}

/** The `accept` attribute value for the file picker, derived from config. */
export function acceptAttribute(config: BansheeStrobeConfig): string {
  return acceptedMimeTypes(config).join(',');
}

/**
 * Validate a picked, dropped, sample or received GIF.
 *
 * Runs before a Message exists, so a rejected file never reaches the message
 * list or the channel. A candidate exactly at the size limit is accepted.
 */
export function validateGif(
  candidate: { readonly type: string; readonly size: number },
  config: BansheeStrobeConfig,
): GifValidation {
  if (!acceptedMimeTypes(config).includes(normaliseMime(candidate.type))) {
    return { ok: false, reason: 'type', message: GIF_TYPE_ERROR };
  }
  if (candidate.size > config.media.sizeLimitBytes) {
    return { ok: false, reason: 'size', message: gifSizeError(config) };
  }
  return { ok: true };
}
