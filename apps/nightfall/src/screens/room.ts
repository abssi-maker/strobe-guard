import { type NightfallConfig } from '../../strobe.config';
import { type MeterPanelElements } from './meterPanel';

export interface RoomScene {
  readonly element: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly objectButtons: readonly HTMLButtonElement[];
  readonly stormSlider: HTMLInputElement;
  readonly stormValue: HTMLOutputElement;
  readonly candle: HTMLElement;
  readonly candleTimer: HTMLElement;
  readonly keyReadout: HTMLElement;
  readonly searchResponse: HTMLElement;
  readonly ghostHost: HTMLElement;
  readonly meter: MeterPanelElements;
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`Nightfall room is missing ${selector}`);
  }
  return element;
}

/** Builds the HTML/CSS/SVG room. The canvas is only the effects layer. */
export function createRoomScene(config: NightfallConfig): RoomScene {
  const element = document.createElement('section');
  element.className = 'room';
  element.setAttribute('aria-label', 'Haunted manor room');
  element.innerHTML = `
    <div class="room__scene" data-scene>
      <div class="storm-window" aria-hidden="true">
        <div class="storm-window__cloud"></div>
        <div class="storm-window__rain"></div>
      </div>
      <svg class="room__decor decor-drift" viewBox="0 0 960 540" aria-hidden="true">
        <path d="M40 470 L180 160 L320 470 Z" fill="currentColor" opacity="0.16" />
        <path d="M650 470 L800 130 L930 470 Z" fill="currentColor" opacity="0.12" />
        <rect x="420" y="80" width="120" height="180" rx="60" fill="none" stroke="currentColor" stroke-width="8" opacity="0.2" />
      </svg>
      <div class="fog fog--one" aria-hidden="true"></div>
      <div class="fog fog--two" aria-hidden="true"></div>
      <div class="haunted-ghost" data-haunted-ghost aria-hidden="true"></div>
      <div class="candle candle--left" data-candle aria-hidden="true">
        <span class="candle__body"></span>
      </div>
      <div class="candle candle--right" aria-hidden="true">
        <span class="candle__body"></span>
      </div>
      <div class="room__objects" data-objects role="group" aria-label="Search the room">
        <button type="button" class="scene-object" data-object-id="clock">Clock</button>
        <button type="button" class="scene-object" data-object-id="portrait">Portrait</button>
        <button type="button" class="scene-object" data-object-id="cabinet">Cabinet</button>
        <button type="button" class="scene-object" data-object-id="mirror">Mirror</button>
        <button type="button" class="scene-object" data-object-id="bookshelf">Bookshelf</button>
        <button type="button" class="scene-object" data-object-id="chest">Chest</button>
      </div>
      <canvas class="effects-layer" aria-hidden="true"></canvas>
    </div>
    <div class="hud">
      <p class="hud__keys" data-key-readout>0 / 3 keys</p>
      <p class="hud__timer" data-candle-timer>120 seconds</p>
      <p class="hud__response" data-search-response aria-live="polite"></p>
      <div class="storm-control">
        <label for="storm-intensity">Storm</label>
        <input id="storm-intensity" data-storm type="range" />
        <output data-storm-value for="storm-intensity"></output>
        <span class="storm-control__endpoint">calm</span>
        <span class="storm-control__endpoint">maximum</span>
      </div>
    </div>
    <section class="meter" aria-label="Flash meter">
      <button type="button" data-meter-toggle aria-expanded="true" aria-controls="meter-panel">Hide meter</button>
      <div class="meter__panel" id="meter-panel" data-meter-panel>
        <p data-meter-general>general flashes: 0</p>
        <p data-meter-red>red flashes: 0</p>
        <p data-meter-area>flashing area within threshold</p>
        <p data-meter-status>checks against the WCAG 2.3.1 flash limits</p>
      </div>
    </section>
    <div class="ghost-host" data-ghost-host hidden></div>
  `;

  const stormSlider = required<HTMLInputElement>(element, '[data-storm]');
  stormSlider.min = String(config.storm.min);
  stormSlider.max = String(config.storm.max);
  stormSlider.step = String(config.storm.step);
  stormSlider.value = String(config.storm.defaultValue);

  const stormValue = required<HTMLOutputElement>(element, '[data-storm-value]');
  stormValue.value = String(config.storm.defaultValue);
  stormValue.textContent = String(config.storm.defaultValue);

  return {
    element,
    canvas: required<HTMLCanvasElement>(element, '.effects-layer'),
    objectButtons: Array.from(
      element.querySelectorAll<HTMLButtonElement>('[data-object-id]'),
    ),
    stormSlider,
    stormValue,
    candle: required<HTMLElement>(element, '[data-candle]'),
    candleTimer: required<HTMLElement>(element, '[data-candle-timer]'),
    keyReadout: required<HTMLElement>(element, '[data-key-readout]'),
    searchResponse: required<HTMLElement>(element, '[data-search-response]'),
    ghostHost: required<HTMLElement>(element, '[data-ghost-host]'),
    meter: {
      panel: required<HTMLElement>(element, '[data-meter-panel]'),
      toggle: required<HTMLButtonElement>(element, '[data-meter-toggle]'),
      general: required<HTMLElement>(element, '[data-meter-general]'),
      red: required<HTMLElement>(element, '[data-meter-red]'),
      area: required<HTMLElement>(element, '[data-meter-area]'),
      status: required<HTMLElement>(element, '[data-meter-status]'),
    },
  };
}
