/** Fields shared by every Message in the Party_Room. */
export interface MessageBase {
  readonly id: string;
  readonly sender: string;
  readonly sentAtMs: number;
}

/** GIF bytes and the path they took into the room. */
export interface GifAttachment {
  readonly blob: Blob;
  readonly origin: 'picker' | 'drop' | 'sample-over-limit' | 'sample-calm';
  readonly fileName?: string;
}

/** One posted item: a Text_Message or a GIF_Message. */
export type Message =
  | (MessageBase & { readonly kind: 'text'; readonly text: string })
  | (MessageBase & { readonly kind: 'gif'; readonly gif: GifAttachment });

/**
 * The structured-clone payload carried inside an Envelope.
 *
 * GIF bytes ride as a `Blob` in `bytes`; there is no upload path and no
 * server, so the bytes stay in the browser's channel implementation.
 */
export type WireMessage =
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly sender: string;
      readonly sentAtMs: number;
      readonly text: string;
    }
  | {
      readonly kind: 'gif';
      readonly id: string;
      readonly sender: string;
      readonly sentAtMs: number;
      readonly bytes: Blob;
      readonly origin: GifAttachment['origin'];
      readonly fileName?: string;
    };

/** The only BroadcastChannel payload shape Banshee Chat sends or accepts. */
export interface Envelope {
  readonly protocol: 'banshee-chat';
  readonly version: 1;
  readonly message: WireMessage;
}

const PROTOCOL = 'banshee-chat';
const VERSION = 1;

let fallbackCounter = 0;
const fallbackTabPrefix = `tab-${Date.now().toString(36)}`;

/**
 * Create a Message id from `crypto.randomUUID()` when it is available.
 *
 * The fallback is a per-tab counter prefixed with a per-tab token, so ids
 * stay distinct within this tab. Ids key DOM nodes, check jobs, and Ghost
 * instances only; they never order or dedupe channel delivery.
 */
export function createMessageId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi !== undefined && typeof cryptoApi.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // Fall through to the per-tab counter.
    }
  }

  fallbackCounter += 1;
  return `${fallbackTabPrefix}-${fallbackCounter}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isBlob(value: unknown): value is Blob {
  return typeof Blob !== 'undefined' && value instanceof Blob;
}

function isGifOrigin(value: unknown): value is GifAttachment['origin'] {
  return (
    value === 'picker' ||
    value === 'drop' ||
    value === 'sample-over-limit' ||
    value === 'sample-calm'
  );
}

/**
 * Validate an incoming BroadcastChannel payload.
 *
 * Returns the Envelope only when it carries the `banshee-chat` protocol tag,
 * version `1`, a non-empty sender, a finite `sentAtMs`, non-empty text, and a
 * `Blob` for GIF bytes. Malformed or unknown envelopes return `null` and are
 * ignored by the caller.
 */
export function parseEnvelope(value: unknown): Envelope | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value.protocol !== PROTOCOL || value.version !== VERSION) {
    return null;
  }

  const message = value.message;
  if (!isRecord(message)) {
    return null;
  }

  const { id, sender, sentAtMs } = message;
  if (typeof id !== 'string' || id.length === 0) {
    return null;
  }
  if (typeof sender !== 'string' || sender.length === 0) {
    return null;
  }
  if (typeof sentAtMs !== 'number' || !Number.isFinite(sentAtMs)) {
    return null;
  }

  if (message.kind === 'text') {
    const { text } = message;
    if (typeof text !== 'string' || text.length === 0) {
      return null;
    }

    return {
      protocol: PROTOCOL,
      version: VERSION,
      message: { kind: 'text', id, sender, sentAtMs, text },
    };
  }

  if (message.kind === 'gif') {
    const { bytes, origin, fileName } = message;
    if (!isBlob(bytes) || !isGifOrigin(origin)) {
      return null;
    }
    if (fileName !== undefined && typeof fileName !== 'string') {
      return null;
    }

    const wireMessage: WireMessage =
      fileName === undefined
        ? { kind: 'gif', id, sender, sentAtMs, bytes, origin }
        : { kind: 'gif', id, sender, sentAtMs, bytes, origin, fileName };

    return {
      protocol: PROTOCOL,
      version: VERSION,
      message: wireMessage,
    };
  }

  return null;
}