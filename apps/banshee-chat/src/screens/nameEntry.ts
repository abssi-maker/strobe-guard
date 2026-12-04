import { type BansheeStrobeConfig } from '../../strobe.config';
import {
  loadDisplayName,
  normaliseDisplayName,
  saveDisplayName,
} from '../logic/displayName';

const NAME_ENTRY_TITLE_ID = 'name-entry-title';
const DISPLAY_NAME_INPUT_ID = 'display-name-input';
const DISPLAY_NAME_PROMPT_ID = 'display-name-prompt';
const STORAGE_NOTICE_ID = 'name-entry-storage-notice';

/** Local prompt shown when a blank or whitespace-only Display_Name is submitted. */
export const BLANK_NAME_PROMPT = 'Enter a name to join the party.';

/** Local notice shown when the Display_Name cannot be persisted on this device. */
export const STORAGE_NOTICE =
  'Your name could not be saved on this device, so it will only be used in this tab.';

export interface NameEntryOptions {
  readonly config: BansheeStrobeConfig;
  readonly storage: Storage;
  readonly onJoin: (displayName: string) => void;
  /** False when storage itself is unavailable (for example blocked cookies). */
  readonly storagePersistent?: boolean;
  /** Receives the local notice when the name cannot be remembered. */
  readonly onStorageNotice?: (message: string) => void;
}

export interface NameEntryScreen {
  readonly element: HTMLElement;
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  readonly submitButton: HTMLButtonElement;
  readonly prompt: HTMLElement;
  /** Message posting stays disabled until a valid Display_Name is submitted. */
  isPostingEnabled(): boolean;
  destroy(): void;
}

/**
 * First-open Display_Name gate.
 *
 * A native labelled form with one primary action, `Join the party`. A blank
 * submission keeps posting disabled and shows a local prompt; a valid
 * submission stores the trimmed name and hands it back through `onJoin`.
 */
export function mountNameEntry(
  host: HTMLElement,
  options: NameEntryOptions,
): NameEntryScreen {
  const { config, storage, onJoin } = options;
  const storagePersistent = options.storagePersistent ?? true;

  const section = document.createElement('section');
  section.className = 'name-entry';
  section.dataset.screen = 'name-entry';
  section.dataset.postingEnabled = 'false';
  section.setAttribute('aria-labelledby', NAME_ENTRY_TITLE_ID);

  const eyebrow = document.createElement('p');
  eyebrow.className = 'name-entry-eyebrow';
  eyebrow.textContent = 'Banshee Chat';

  const title = document.createElement('h2');
  title.id = NAME_ENTRY_TITLE_ID;
  title.textContent = 'Who goes there?';

  const intro = document.createElement('p');
  intro.className = 'name-entry-intro';
  intro.textContent =
    'Choose a display name so the room knows who is speaking.';

  const form = document.createElement('form');
  form.className = 'name-entry-form';
  form.noValidate = true;
  form.dataset.postingEnabled = 'false';
  form.setAttribute('aria-labelledby', NAME_ENTRY_TITLE_ID);

  const label = document.createElement('label');
  label.htmlFor = DISPLAY_NAME_INPUT_ID;
  label.textContent = 'Display name';

  const input = document.createElement('input');
  input.id = DISPLAY_NAME_INPUT_ID;
  input.name = 'displayName';
  input.type = 'text';
  input.setAttribute('autocomplete', 'nickname');
  input.autocapitalize = 'words';
  input.spellcheck = false;
  input.setAttribute(
    'aria-describedby',
    `${DISPLAY_NAME_PROMPT_ID} ${STORAGE_NOTICE_ID}`,
  );

  const submitButton = document.createElement('button');
  submitButton.type = 'submit';
  submitButton.className = 'primary-action';
  submitButton.dataset.primary = '';
  submitButton.textContent = 'Join the party';

  const prompt = document.createElement('p');
  prompt.id = DISPLAY_NAME_PROMPT_ID;
  prompt.className = 'name-entry-prompt';
  prompt.setAttribute('role', 'alert');
  prompt.hidden = true;

  const storageNotice = document.createElement('p');
  storageNotice.id = STORAGE_NOTICE_ID;
  storageNotice.className = 'name-entry-storage-notice';
  storageNotice.setAttribute('role', 'status');
  storageNotice.hidden = true;

  form.append(label, input, submitButton, prompt, storageNotice);
  section.append(eyebrow, title, intro, form);
  host.replaceChildren(section);
  host.dataset.postingEnabled = 'false';

  let postingEnabled = false;
  let joined = false;

  const setPostingEnabled = (enabled: boolean): void => {
    postingEnabled = enabled;
    section.dataset.postingEnabled = String(enabled);
    form.dataset.postingEnabled = String(enabled);
    host.dataset.postingEnabled = String(enabled);
  };

  const clearPrompt = (): void => {
    prompt.textContent = '';
    prompt.hidden = true;
    input.removeAttribute('aria-invalid');
  };

  const showPrompt = (message: string): void => {
    prompt.textContent = message;
    prompt.hidden = false;
    input.setAttribute('aria-invalid', 'true');
  };

  const showStorageNotice = (message: string): void => {
    storageNotice.textContent = message;
    storageNotice.hidden = false;
    options.onStorageNotice?.(message);
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (joined) {
      return;
    }

    const displayName = normaliseDisplayName(input.value);
    if (displayName === null) {
      setPostingEnabled(false);
      showPrompt(BLANK_NAME_PROMPT);
      input.focus();
      return;
    }

    clearPrompt();
    saveDisplayName(storage, displayName, config);

    const persisted =
      storagePersistent && loadDisplayName(storage, config) === displayName;
    if (!persisted) {
      showStorageNotice(STORAGE_NOTICE);
    }

    joined = true;
    setPostingEnabled(true);
    onJoin(displayName);
  };

  const handleInput = (): void => {
    if (!prompt.hidden) {
      clearPrompt();
    }
  };

  form.addEventListener('submit', handleSubmit);
  input.addEventListener('input', handleInput);

  if (!storagePersistent) {
    showStorageNotice(STORAGE_NOTICE);
  }

  return {
    element: section,
    form,
    input,
    submitButton,
    prompt,
    isPostingEnabled(): boolean {
      return postingEnabled;
    },
    destroy(): void {
      form.removeEventListener('submit', handleSubmit);
      input.removeEventListener('input', handleInput);
      host.replaceChildren();
      delete host.dataset.postingEnabled;
    },
  };
}