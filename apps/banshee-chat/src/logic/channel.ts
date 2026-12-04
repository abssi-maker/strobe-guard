import { type BansheeStrobeConfig, strobeConfig } from '../../strobe.config';
import {
  type Envelope,
  type Message,
  type WireMessage,
  parseEnvelope,
} from './messages';

/** Local notice shown when this browser cannot open the live channel. */
export const LIVE_SYNC_UNAVAILABLE_NOTICE =
  'Live sync is unavailable in this browser, so messages will only appear in this tab.';

/** Local notice shown when a posted message stays local because the channel failed. */
export const MESSAGE_NOT_SENT_NOTICE =
  'This message could not be sent to other tabs, but it is still shown here.';

/**
 * The slice of `BroadcastChannel` the room uses.
 *
 * Keeping this structural lets the room run against an in-memory channel in
 * tests while production uses the real browser object.
 */
export interface ChannelTransport {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown): void;
  close(): void;
}

/** Creates the transport for one Live_Tab; production opens a BroadcastChannel. */
export type ChannelFactory = (name: string) => ChannelTransport;

/** One Live_Tab's live link to the Party_Room. */
export interface ChatChannel {
  /** True while the BroadcastChannel is open; false in single-tab mode. */
  readonly live: boolean;
  /**
   * Send exactly one new-message Envelope to the other Live_Tabs.
   *
   * Returns true when the envelope was handed to the channel. Returns false
   * when live sync is unavailable or the send threw; the caller keeps the
   * local Message either way.
   */
  post(message: Message): boolean;
  /** Close the channel and stop listening; safe to call more than once. */
  close(): void;
}

export interface ChannelOptions {
  /** Defaults to the app's Strobe_Config. */
  readonly config?: BansheeStrobeConfig;
  /** Receives each validated incoming WireMessage in arrival order. */
  readonly onMessage: (message: WireMessage) => void;
  /** Receives local notices about live sync availability and failed sends. */
  readonly onNotice?: (notice: string) => void;
  /** Test seam; production omits it and uses `BroadcastChannel`. */
  readonly channelFactory?: ChannelFactory;
}

/**
 * Open the real browser BroadcastChannel for this Live_Tab.
 *
 * `BroadcastChannel` is resolved when this runs so an unavailable or throwing
 * constructor is caught by `createChannel` and falls back to single-tab mode.
 */
const browserChannelFactory: ChannelFactory = (
  name: string,
): ChannelTransport => {
  const channel = new BroadcastChannel(name);

  return {
    get onmessage(): ((event: MessageEvent) => void) | null {
      return channel.onmessage as ((event: MessageEvent) => void) | null;
    },
    set onmessage(listener: ((event: MessageEvent) => void) | null) {
      channel.onmessage = listener;
    },
    postMessage(message: unknown): void {
      channel.postMessage(message);
    },
    close(): void {
      channel.onmessage = null;
      channel.close();
    },
  };
};

/**
 * Convert a local Message into the wire payload for one Envelope.
 *
 * GIF bytes travel as the attachment's `Blob` inside the structured clone.
 * There is no upload path and no server.
 */
function toWireMessage(message: Message): WireMessage {
  const base = {
    id: message.id,
    sender: message.sender,
    sentAtMs: message.sentAtMs,
  };

  if (message.kind === 'text') {
    return { kind: 'text', ...base, text: message.text };
  }

  const { blob, origin, fileName } = message.gif;
  return fileName === undefined
    ? { kind: 'gif', ...base, bytes: blob, origin }
    : { kind: 'gif', ...base, bytes: blob, origin, fileName };
}

/** Build the only payload shape Banshee Chat ever sends. */
function toEnvelope(message: Message): Envelope {
  return {
    protocol: 'banshee-chat',
    version: 1,
    message: toWireMessage(message),
  };
}

/**
 * Create one Live_Tab's BroadcastChannel link to the Party_Room.
 *
 * Protocol rules:
 * - Exactly one `BroadcastChannel(strobeConfig.channelName)` per Live_Tab.
 * - `post(message)` sends exactly one new-message Envelope. There is no
 *   `hello`, `join`, `history-request`, `history-response`, acknowledgement,
 *   or replay message, so a new tab starts empty and hears nothing back.
 * - Incoming payloads go through `parseEnvelope`; malformed or unknown
 *   envelopes are ignored. Valid messages reach `onMessage` synchronously in
 *   arrival order. The channel never sorts by `sentAtMs`, which is display
 *   metadata only; the room appends in arrival order.
 * - The channel closes on `pagehide` and on `close()`.
 * - If BroadcastChannel is unavailable or construction throws, the room
 *   continues in single-tab mode and `onNotice` announces that live sync is
 *   unavailable. A failed `post` leaves the local Message in place and
 *   announces that other tabs did not receive it.
 */
export function createChannel(options: ChannelOptions): ChatChannel {
  const config = options.config ?? strobeConfig;
  const factory = options.channelFactory ?? browserChannelFactory;

  let transport: ChannelTransport | null = null;
  let closed = false;

  const notify = (notice: string): void => {
    options.onNotice?.(notice);
  };

  const handleMessage = (event: MessageEvent): void => {
    const envelope = parseEnvelope(event.data);
    if (envelope === null) {
      return;
    }

    options.onMessage(envelope.message);
  };

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;

    if (typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('pagehide', close);
    }

    if (transport !== null) {
      transport.onmessage = null;
      transport.close();
      transport = null;
    }
  };

  try {
    transport = factory(config.channelName);
  } catch {
    transport = null;
  }

  if (transport === null) {
    notify(LIVE_SYNC_UNAVAILABLE_NOTICE);
  } else {
    transport.onmessage = handleMessage;
    if (typeof globalThis.addEventListener === 'function') {
      globalThis.addEventListener('pagehide', close);
    }
  }

  return {
    get live(): boolean {
      return transport !== null;
    },
    post(message: Message): boolean {
      if (transport === null) {
        return false;
      }

      try {
        transport.postMessage(toEnvelope(message));
        return true;
      } catch {
        // The caller has already appended the local Message; it stays.
        notify(MESSAGE_NOT_SENT_NOTICE);
        return false;
      }
    },
    close,
  };
}