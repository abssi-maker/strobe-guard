/** The six searchable objects in the manor room. */
export const SCENE_OBJECT_IDS = [
  'clock',
  'portrait',
  'cabinet',
  'mirror',
  'bookshelf',
  'chest',
] as const;

export type SceneObjectId = (typeof SCENE_OBJECT_IDS)[number];

export interface HiddenKey {
  readonly objectId: SceneObjectId;
  readonly found: boolean;
}

/** Small app-local PRNG; core internals are not part of the public API. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Places exactly three keys in distinct objects, deterministically. */
export function placeHiddenKeys(sessionSeed: number): readonly HiddenKey[] {
  const available = [...SCENE_OBJECT_IDS];
  const random = seededRandom(sessionSeed);
  const keys: HiddenKey[] = [];

  for (let count = 0; count < 3; count += 1) {
    const index = Math.floor(random() * available.length);
    const [objectId] = available.splice(index, 1);
    keys.push({ objectId: objectId!, found: false });
  }

  return keys;
}
