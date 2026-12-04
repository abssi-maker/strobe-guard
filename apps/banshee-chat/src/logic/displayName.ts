import { type BansheeStrobeConfig } from '../../strobe.config';

/**
 * Trim a raw Display_Name. Returns `null` when nothing but whitespace remains,
 * so an empty or whitespace-only submission cannot enable posting.
 */
export function normaliseDisplayName(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Load the Display_Name from the configured key only.
 *
 * A missing, blank, or unreadable value returns `null`, which opens the name
 * gate. Storage exceptions are caught so the app can continue with an
 * in-memory name and a local notice; no other key is read or written.
 */
export function loadDisplayName(
  storage: Storage,
  config: BansheeStrobeConfig,
): string | null {
  try {
    const stored = storage.getItem(config.displayNameStorageKey);
    return stored === null ? null : normaliseDisplayName(stored);
  } catch {
    return null;
  }
}

/**
 * Persist the trimmed Display_Name under `config.displayNameStorageKey` only.
 *
 * A whitespace-only name writes nothing. Storage exceptions are caught so the
 * app keeps using the in-memory name and can show a local notice that the
 * name could not be remembered. No fallback key is written, and
 * sessionStorage and IndexedDB are never touched.
 */
export function saveDisplayName(
  storage: Storage,
  name: string,
  config: BansheeStrobeConfig,
): void {
  const normalised = normaliseDisplayName(name);
  if (normalised === null) {
    return;
  }

  try {
    storage.setItem(config.displayNameStorageKey, normalised);
  } catch {
    // Storage unavailable: keep the in-memory name and surface a local notice.
  }
}