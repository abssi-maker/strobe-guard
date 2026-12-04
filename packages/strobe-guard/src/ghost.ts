import { type MeterReport, withinLimits } from './meter';

/** Pass/fail wording and the two rendered text blocks for one report. */
export interface GhostMessage {
  readonly status: 'pass' | 'fail';
  readonly sentence: string;
  readonly action: string;
}

/** Construction options for the theme-neutral guide. */
export interface GhostOptions {
  /** Element that receives the ghost. A detached div is created when omitted. */
  readonly host?: HTMLElement;
  /** Document used to create the shadow DOM. Defaults to `globalThis.document`. */
  readonly document?: Document;
}

/** Thrown when Ghost cannot resolve a usable DOM implementation. */
export class GhostEnvironmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GhostEnvironmentError';
  }
}

const REQUIRED_WORDING = 'checks against the WCAG 2.3.1 flash limits';

const GHOST_STYLES = `
:host {
  --strobe-ghost-background: #f7f7f7;
  --strobe-ghost-foreground: #1f1f1f;
  --strobe-ghost-border: #a3a3a3;
  --strobe-ghost-accent: #262626;
  --strobe-ghost-padding: 0.75rem 1rem;
  --strobe-ghost-radius: 0.25rem;
  display: block;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

[part="container"] {
  box-sizing: border-box;
  padding: var(--strobe-ghost-padding);
  color: var(--strobe-ghost-foreground);
  background: var(--strobe-ghost-background);
  border: 1px solid var(--strobe-ghost-border);
  border-radius: var(--strobe-ghost-radius);
  line-height: 1.4;
}

[part="sentence"] {
  margin: 0 0 0.5em;
}

[part="action"] {
  margin: 0;
  color: var(--strobe-ghost-accent);
  font-weight: 600;
}
`;

const INITIAL_REPORT: MeterReport = {
  maxGeneralPerSecond: 0,
  maxRedPerSecond: 0,
  areaExceeded: false,
  window: { startMs: 0, endMs: 0 },
};

/**
 * Pure message model for the Ghost guide.
 *
 * It has no DOM dependency so message wording can be checked independently.
 * The pass rule is shared with the rest of the core: the counters are within
 * the limits or the area exception applies.
 */
export function buildGhostMessage(report: MeterReport): GhostMessage {
  const status: GhostMessage['status'] = withinLimits(report) ? 'pass' : 'fail';
  const general = pluralize(report.maxGeneralPerSecond, 'general flash', 'general flashes');
  const red = pluralize(report.maxRedPerSecond, 'red flash', 'red flashes');
  const area = report.areaExceeded
    ? 'the flashing area exceeds the reference rectangle'
    : 'the flashing area is within the reference rectangle';
  const sentence =
    `This scene ${REQUIRED_WORDING} (status: ${status}): ${general} and ${red} ` +
    `in the worst one-second window ${formatWindow(report)}; ${area}.`;
  const action =
    status === 'pass'
      ? 'Keep the current timing and intensity.'
      : 'Lengthen attack, lower peak, or shorten pulses.';

  return { status, sentence, action };
}

/**
 * Theme-neutral guide component. It renders the latest Meter_Report into an
 * open shadow root and exposes parts and CSS custom properties for app
 * styling. Importing this module never touches the DOM.
 */
export class Ghost {
  readonly element: HTMLElement;

  private readonly sentenceElement: HTMLElement;
  private readonly actionElement: HTMLElement;

  constructor(options: GhostOptions = {}) {
    const document = resolveDocument(options.document);
    const element = resolveHost(options.host, document);
    const shadow = attachShadow(element);

    element.setAttribute('data-strobe-ghost', '');

    const style = document.createElement('style');
    style.textContent = GHOST_STYLES;

    const container = document.createElement('div');
    container.setAttribute('part', 'container');
    container.setAttribute('role', 'status');
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');

    const sentence = document.createElement('div');
    sentence.setAttribute('part', 'sentence');

    const action = document.createElement('div');
    action.setAttribute('part', 'action');

    container.appendChild(sentence);
    container.appendChild(action);
    shadow.appendChild(style);
    shadow.appendChild(container);

    this.element = element;
    this.sentenceElement = sentence;
    this.actionElement = action;
    this.update(INITIAL_REPORT);
  }

  /** Replaces the displayed message; the latest report wins. */
  update(report: MeterReport): void {
    const message = buildGhostMessage(report);
    this.sentenceElement.textContent = message.sentence;
    this.actionElement.textContent = message.action;
    this.element.setAttribute('data-status', message.status);
  }

  /**
   * Presents one caller-supplied sentence and one next action. Used for
   * event-driven guidance such as a real budget adjustment, where the
   * report-derived wording would not describe what happened.
   */
  present(sentence: string, action: string): void {
    this.sentenceElement.textContent = sentence;
    this.actionElement.textContent = action;
    this.element.setAttribute('data-status', 'notice');
  }

  /** Removes the guide from the DOM. Repeated calls are harmless. */
  destroy(): void {
    this.element.remove();
  }
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatWindow(report: MeterReport): string {
  const { startMs, endMs } = report.window;
  // Keep the exact millisecond bounds and the design's human-readable
  // seconds. Three decimals preserve frame-level timing at 120 fps.
  return (
    `${startMs}-${endMs} ms ` +
    `(${formatSeconds(startMs)}-${formatSeconds(endMs)} s)`
  );
}

function formatSeconds(milliseconds: number): string {
  return (milliseconds / 1000).toFixed(3);
}

function resolveDocument(provided: Document | undefined): Document {
  const candidate: unknown = provided === undefined ? globalThis.document : provided;
  if (!isUsableDocument(candidate)) {
    throw new GhostEnvironmentError(
      'Ghost requires a usable Document; pass options.document or run in a browser',
    );
  }
  return candidate;
}

function isUsableDocument(value: unknown): value is Document {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Document).createElement === 'function'
  );
}

function resolveHost(provided: HTMLElement | undefined, document: Document): HTMLElement {
  const host = provided ?? document.createElement('div');
  if (typeof host.setAttribute !== 'function') {
    throw new GhostEnvironmentError('Ghost requires a host element with setAttribute support');
  }
  return host;
}

function attachShadow(host: HTMLElement): ShadowRoot {
  if (typeof host.attachShadow !== 'function') {
    throw new GhostEnvironmentError('Ghost requires a host element with shadow DOM support');
  }

  try {
    // Reusing an existing open root keeps reconstruction on the same host
    // deterministic; a closed root is not visible through `shadowRoot`.
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    shadow.textContent = '';
    return shadow;
  } catch {
    throw new GhostEnvironmentError('Ghost could not attach an open shadow root');
  }
}