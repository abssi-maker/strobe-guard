import { type BansheeStrobeConfig, strobeConfig } from '../../strobe.config';
import { type ChannelFactory, createChannel } from '../logic/channel';
import { acceptAttribute, validateGif } from '../logic/gifIntake';
import {
  generateCalmSample,
  generateOverLimitSample,
} from '../logic/sampleGifs';
import { type MediaChecker, createDefaultMediaChecker } from '../logic/mediaCheck';
import { type GifItem, createGifItem } from './messageItem';
import {
  type GifAttachment,
  type Message,
  type WireMessage,
  createMessageId,
} from '../logic/messages';

export interface RoomOptions {
  readonly displayName: string;
  readonly config?: BansheeStrobeConfig;
  /** Test seam for the BroadcastChannel transport. */
  readonly channelFactory?: ChannelFactory;
  /** Test seam for the local GIF checker; defaults to the public checkMedia. */
  readonly mediaChecker?: MediaChecker;
}

export interface RoomScreen {
  readonly element: HTMLElement;
  readonly list: HTMLElement;
  readonly status: HTMLElement;
  readonly form: HTMLFormElement;
  readonly input: HTMLInputElement;
  /** Current in-memory messages, in arrival order. */
  messages(): readonly Message[];
  /** Submit text as the local participant; returns false when blank. */
  submitText(text: string): boolean;
  /**
   * Shared GIF path for picker, drop, samples and received GIFs.
   * Returns false (and announces a local error) when validation rejects it.
   */
  postGif(
    blob: Blob,
    origin: GifAttachment['origin'],
    fileName?: string,
  ): boolean;
  readonly picker: HTMLInputElement;
  readonly dropTarget: HTMLElement;
  destroy(): void;
}

function fromWire(wire: WireMessage): Message {
  const base = { id: wire.id, sender: wire.sender, sentAtMs: wire.sentAtMs };
  if (wire.kind === 'text') {
    return { kind: 'text', ...base, text: wire.text };
  }
  const gif =
    wire.fileName === undefined
      ? { blob: wire.bytes, origin: wire.origin }
      : { blob: wire.bytes, origin: wire.origin, fileName: wire.fileName };
  return { kind: 'gif', ...base, gif };
}

/**
 * Party_Room screen: in-memory message list, text composer and one polite
 * live region. All message content is written with `textContent`.
 * GIF messages are checked locally in every tab before any img is created.
 */
export function mountRoom(host: HTMLElement, options: RoomOptions): RoomScreen {
  const config = options.config ?? strobeConfig;

  const section = document.createElement('section');
  section.className = 'party-room';
  section.dataset.screen = 'room';
  section.setAttribute('aria-label', 'Party room');

  const list = document.createElement('ol');
  list.className = 'message-list';
  list.setAttribute('aria-label', 'Messages');

  const status = document.createElement('p');
  status.className = 'room-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');

  // Screen-reader-only region for routine "shared a GIF" / new-message news.
  const srStatus = document.createElement('p');
  srStatus.className = 'visually-hidden';
  srStatus.setAttribute('role', 'status');
  srStatus.setAttribute('aria-live', 'polite');
  srStatus.setAttribute('aria-atomic', 'true');
  const form = document.createElement('form');
  form.className = 'composer';
  form.noValidate = true;

  const label = document.createElement('label');
  label.htmlFor = 'composer-input';
  label.textContent = 'Message';

  const input = document.createElement('input');
  input.id = 'composer-input';
  input.name = 'message';
  input.type = 'text';
  input.autocomplete = 'off';

  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'primary-action';
  send.dataset.primary = '';
  send.textContent = 'Send';

  form.append(label, input, send);

  // GIF intake: the file picker is the keyboard-operable alternative to the
  // drag-and-drop target; both feed the same postGif path.
  const dropTarget = document.createElement('div');
  dropTarget.className = 'drop-target';
  dropTarget.setAttribute('role', 'group');
  dropTarget.setAttribute('aria-label', 'Share a GIF');

  const pickerLabel = document.createElement('label');
  pickerLabel.htmlFor = 'gif-picker';
  pickerLabel.textContent = `Choose a GIF (up to ${config.media.sizeLimitLabel}) or drop one here`;

  const picker = document.createElement('input');
  picker.id = 'gif-picker';
  picker.type = 'file';
  picker.accept = acceptAttribute(config);

  const makeSampleButton = (text: string): HTMLButtonElement => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary-action';
    button.textContent = text;
    return button;
  };
  const overLimitButton = makeSampleButton('Try a too-fast GIF');
  overLimitButton.dataset.sample = 'over-limit';
  const calmButton = makeSampleButton('Try a calm GIF');
  calmButton.dataset.sample = 'calm';

  dropTarget.append(pickerLabel, picker, overLimitButton, calmButton);
  section.append(list, status, srStatus, form, dropTarget);
  host.replaceChildren(section);

  const messages: Message[] = [];

  const announce = (text: string): void => {
    status.textContent = text;
  };

  const announceQuietly = (text: string): void => {
    srStatus.textContent = text;
  };
  const checker = options.mediaChecker ?? createDefaultMediaChecker();
  const gifItems: GifItem[] = [];
  /** Own messages sit on the right in an amber bubble. */
  const markOwn = (element: HTMLElement, message: Message): void => {
    if (message.sender === options.displayName) {
      element.classList.add('message-own');
    }
  };
  const render = (message: Message): void => {
    if (message.kind === 'gif') {
      const gifItem = createGifItem({
        message,
        checker,
        onNotice: announce,
      });
      gifItems.push(gifItem);
      markOwn(gifItem.element, message);
      list.append(gifItem.element);
      return;
    }
    const item = document.createElement('li');
    item.className = 'message';
    item.dataset.messageId = message.id;
    item.dataset.kind = message.kind;

    const sender = document.createElement('strong');
    sender.className = 'message-sender';
    sender.textContent = message.sender;

    const body = document.createElement('span');
    body.className = 'message-body';
    body.textContent = message.text;

    item.append(sender, ': ', body);
    markOwn(item, message);
    list.append(item);
  };

  const append = (message: Message): void => {
    messages.push(message);
    render(message);
  };

  const channel = createChannel({
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.channelFactory === undefined
      ? {}
      : { channelFactory: options.channelFactory }),
    onNotice: announce,
    onMessage: (wire): void => {
      if (wire.kind === 'gif') {
        // Received GIFs get the same type/size validation as local files.
        const check = validateGif(wire.bytes, config);
        if (!check.ok) {
          announce(check.message);
          return;
        }
      }
      const message = fromWire(wire);
      append(message);
      announceQuietly(
        message.kind === 'text'
          ? `${message.sender}: ${message.text}`
          : `${message.sender} shared a GIF`,
      );
    },
  });

  const submitText = (text: string): boolean => {
    if (text.trim().length === 0) {
      return false;
    }
    const message: Message = {
      kind: 'text',
      id: createMessageId(),
      sender: options.displayName,
      sentAtMs: Date.now(),
      text,
    };
    append(message);
    channel.post(message);
    return true;
  };

  const postGif = (
    blob: Blob,
    origin: GifAttachment['origin'],
    fileName?: string,
  ): boolean => {
    const check = validateGif(blob, config);
    if (!check.ok) {
      announce(check.message);
      return false;
    }
    const base = {
      kind: 'gif' as const,
      id: createMessageId(),
      sender: options.displayName,
      sentAtMs: Date.now(),
    };
    const message: Message = {
      ...base,
      gif:
        fileName === undefined
          ? { blob, origin }
          : { blob, origin, fileName },
    };
    append(message);
    channel.post(message);
    return true;
  };

  const handlePick = (): void => {
    const file = picker.files?.[0];
    if (file !== undefined) {
      postGif(file, 'picker', file.name);
    }
    picker.value = '';
  };
  picker.addEventListener('change', handlePick);

  // Samples are generated at activation time and use the shared postGif path.
  const handleOverLimit = (): void => {
    postGif(generateOverLimitSample(), 'sample-over-limit');
  };
  const handleCalm = (): void => {
    postGif(generateCalmSample(), 'sample-calm');
  };
  overLimitButton.addEventListener('click', handleOverLimit);
  calmButton.addEventListener('click', handleCalm);

  const handleDragOver = (event: DragEvent): void => {
    event.preventDefault();
  };
  const handleDrop = (event: DragEvent): void => {
    event.preventDefault();
    const file = event.dataTransfer?.files?.[0];
    if (file !== undefined) {
      postGif(file, 'drop', file.name);
    }
  };
  dropTarget.addEventListener('dragover', handleDragOver);
  dropTarget.addEventListener('drop', handleDrop);

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    if (submitText(input.value)) {
      input.value = '';
    }
    input.focus();
  };
  form.addEventListener('submit', handleSubmit);

  return {
    element: section,
    list,
    status,
    form,
    input,
    messages: (): readonly Message[] => messages,
    submitText,
    postGif,
    picker,
    dropTarget,
    destroy(): void {
      form.removeEventListener('submit', handleSubmit);
      picker.removeEventListener('change', handlePick);
      overLimitButton.removeEventListener('click', handleOverLimit);
      calmButton.removeEventListener('click', handleCalm);
      dropTarget.removeEventListener('dragover', handleDragOver);
      dropTarget.removeEventListener('drop', handleDrop);
      channel.close();
      for (const gifItem of gifItems) {
        gifItem.destroy();
      }
      gifItems.length = 0;
      messages.length = 0;
      host.replaceChildren();
    },
  };
}
