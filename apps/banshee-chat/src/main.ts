import './styles/banshee.css';
import { type BansheeStrobeConfig, strobeConfig } from '../strobe.config';
import { loadDisplayName } from './logic/displayName';
import { type NameEntryScreen, mountNameEntry } from './screens/nameEntry';
import { mountRoom } from './screens/room';

const NAME_GATE_MOUNT_ID = 'name-gate-mount';
const ROOM_MOUNT_ID = 'room-mount';

/**
 * Check the config values Banshee Chat cannot run without.
 *
 * Returns one message per problem so the bootstrap can show every reason the
 * room was not opened. An empty list means the config is usable.
 */
export function validateStrobeConfig(
  config: BansheeStrobeConfig,
): readonly string[] {
  const problems: string[] = [];

  if (
    !Array.isArray(config.media.checkedKinds) ||
    config.media.checkedKinds.length === 0
  ) {
    problems.push('At least one checked media kind is required.');
  }

  if (
    !Number.isFinite(config.media.sizeLimitBytes) ||
    config.media.sizeLimitBytes <= 0
  ) {
    problems.push('The media size limit must be greater than zero.');
  }

  if (config.ghost.overLimitSentence.trim().length === 0) {
    problems.push('The Ghost over-limit sentence must not be empty.');
  }

  if (config.ghost.overLimitAction.trim().length === 0) {
    problems.push('The Ghost over-limit action must not be empty.');
  }

  return problems;
}

function fatalMessage(problems: readonly string[]): HTMLElement {
  const section = document.createElement('section');
  section.setAttribute('role', 'alert');
  section.setAttribute('aria-labelledby', 'fatal-title');

  const title = document.createElement('h1');
  title.id = 'fatal-title';
  title.textContent = 'Banshee Chat cannot start';

  const explanation = document.createElement('p');
  explanation.textContent =
    'The Strobe configuration is invalid, so the party room was not opened.';

  const list = document.createElement('ul');
  for (const problem of problems) {
    const item = document.createElement('li');
    item.textContent = problem;
    list.append(item);
  }

  section.append(title, explanation, list);
  return section;
}

function missingHostMessage(): HTMLElement {
  const section = document.createElement('section');
  section.setAttribute('role', 'alert');

  const title = document.createElement('h1');
  title.textContent = 'Banshee Chat cannot start';

  const explanation = document.createElement('p');
  explanation.textContent = 'The page is missing its #app host element.';

  section.append(title, explanation);
  return section;
}

interface PartyRoomShell {
  readonly element: HTMLElement;
  readonly status: HTMLElement;
  readonly nameGateMount: HTMLElement;
  readonly roomMount: HTMLElement;
}

function mountPartyRoomShell(host: HTMLElement): PartyRoomShell {
  const shell = document.createElement('section');
  shell.id = 'party-room-shell';
  shell.setAttribute('aria-labelledby', 'party-room-title');

  const eyebrow = document.createElement('p');
  eyebrow.textContent = 'Banshee Chat';

  const title = document.createElement('h1');
  title.id = 'party-room-title';
  title.textContent = 'Party room';

  const status = document.createElement('p');
  status.id = 'party-room-status';
  status.setAttribute('role', 'status');
  status.textContent = 'The room is ready for the name gate and live chat.';

  // Task 2 mounts the Display_Name gate here.
  const nameGateMount = document.createElement('div');
  nameGateMount.id = NAME_GATE_MOUNT_ID;
  nameGateMount.dataset.mountPoint = 'name-gate';

  // Task 3 replaces the shell content with the Party_Room screen.
  const roomMount = document.createElement('div');
  roomMount.id = ROOM_MOUNT_ID;
  roomMount.dataset.mountPoint = 'party-room';

  shell.append(eyebrow, title, status, nameGateMount, roomMount);
  host.replaceChildren(shell);

  return { element: shell, status, nameGateMount, roomMount };
}

/**
 * In-memory Storage used only when the browser storage object itself is
 * unavailable. It keeps the name for this tab without persisting anything.
 */
function createMemoryStorage(): Storage {
  const values = new Map<string, string>();

  return {
    get length(): number {
      return values.size;
    },
    clear(): void {
      values.clear();
    },
    getItem(key: string): string | null {
      return values.get(key) ?? null;
    },
    key(index: number): string | null {
      return [...values.keys()][index] ?? null;
    },
    removeItem(key: string): void {
      values.delete(key);
    },
    setItem(key: string, value: string): void {
      values.set(key, String(value));
    },
  };
}

function resolveStorage(): {
  readonly storage: Storage;
  readonly persistent: boolean;
} {
  try {
    return { storage: window.localStorage, persistent: true };
  } catch {
    return { storage: createMemoryStorage(), persistent: false };
  }
}

function showRoom(
  shell: PartyRoomShell,
  displayName: string,
  storageNotice: string | null,
): void {
  shell.nameGateMount.hidden = true;
  shell.nameGateMount.replaceChildren();
  shell.roomMount.hidden = false;
  shell.roomMount.dataset.displayName = displayName;
  shell.roomMount.dataset.postingEnabled = 'true';

  const welcome = `Welcome, ${displayName}. The party room is ready.`;
  shell.status.textContent =
    storageNotice === null ? welcome : `${welcome} ${storageNotice}`;
  mountRoom(shell.roomMount, { displayName });
}

function showNameGate(
  shell: PartyRoomShell,
  storage: Storage,
  storagePersistent: boolean,
): void {
  let nameEntry: NameEntryScreen | null = null;
  let storageNotice: string | null = null;

  shell.nameGateMount.hidden = false;
  shell.roomMount.hidden = true;

  nameEntry = mountNameEntry(shell.nameGateMount, {
    config: strobeConfig,
    storage,
    storagePersistent,
    onStorageNotice: (message: string): void => {
      storageNotice = message;
    },
    onJoin: (displayName: string): void => {
      nameEntry?.destroy();
      nameEntry = null;
      showRoom(shell, displayName, storageNotice);
    },
  });
}

function startPartyRoom(host: HTMLElement): void {
  const shell = mountPartyRoomShell(host);
  const { storage, persistent } = resolveStorage();
  const storedName = loadDisplayName(storage, strobeConfig);

  // A stored non-empty name skips the gate entirely (R2.4).
  if (storedName !== null) {
    showRoom(shell, storedName, null);
    return;
  }

  showNameGate(shell, storage, persistent);
}

const configProblems = validateStrobeConfig(strobeConfig);
const host = document.querySelector<HTMLElement>('#app');

if (host === null) {
  document.body.prepend(missingHostMessage());
} else if (configProblems.length > 0) {
  host.replaceChildren(fatalMessage(configProblems));
} else {
  startPartyRoom(host);
}
