/** The media kinds Banshee Chat checks before display. */
export type CheckedMediaKind = 'gif';

/** Banshee Chat's single source of media policy: checked kinds, size limit, failure action, and Ghost wording. */
export interface BansheeStrobeConfig {
  readonly media: {
    readonly checkedKinds: readonly CheckedMediaKind[];
    readonly mimeByKind: Readonly<Record<CheckedMediaKind, string>>;
    readonly sizeLimitBytes: number;
    readonly sizeLimitLabel: string;
  };
  readonly failureAction: {
    readonly kind: 'hold-and-offer-slowed';
    readonly holdBehindPlaceholder: true;
    readonly offerSlowedVersion: true;
  };
  readonly ghost: {
    readonly overLimitSentence: string;
    readonly overLimitAction: string;
  };
  /** Card text for each over-limit outcome; the screens render these verbatim. */
  readonly heldNotes: {
    readonly held: string;
    readonly slowedUnavailable: string;
    readonly slowedUnverified: string;
  };
  readonly channelName: string;
  readonly displayNameStorageKey: string;
}

/** Frozen-by-convention media policy consumed by intake, hold, and Ghost wiring. */
export const strobeConfig: BansheeStrobeConfig = {
  media: {
    checkedKinds: ['gif'],
    mimeByKind: { gif: 'image/gif' },
    sizeLimitBytes: 10 * 1024 * 1024,
    sizeLimitLabel: '10 MB',
  },
  failureAction: {
    kind: 'hold-and-offer-slowed',
    holdBehindPlaceholder: true,
    offerSlowedVersion: true,
  },
  ghost: {
    overLimitSentence: 'This GIF flashes too fast. Want a slowed version?',
    overLimitAction: 'View slowed version',
  },
  heldNotes: {
    held: 'This GIF is held because it flashes too fast.',
    slowedUnavailable: 'A slowed version is unavailable for this GIF.',
    slowedUnverified: 'The slowed version could not be verified.',
  },
  channelName: 'banshee-chat:party-room:v1',
  displayNameStorageKey: 'banshee-chat:displayName',
};
