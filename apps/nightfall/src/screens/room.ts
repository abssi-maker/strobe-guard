import { type NightfallConfig } from '../../strobe.config';
import { type MeterPanelElements } from './meterPanel';

export interface RoomScene {
  readonly element: HTMLElement;
  readonly background: HTMLImageElement;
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

/** Builds the painted room. The canvas is only the effects layer. */
export function createRoomScene(config: NightfallConfig): RoomScene {
  const element = document.createElement('section');
  element.className = 'room';
  element.setAttribute('aria-label', 'Haunted manor room');
  element.innerHTML = `
    <div class="room__scene" data-scene>
      <img class="room__background" src="./room.png" alt="" draggable="false" />
      <div class="fog fog--one" aria-hidden="true"></div>
      <div class="fog fog--two" aria-hidden="true"></div>
      <div class="haunted-ghost" data-haunted-ghost aria-hidden="true"></div>
      <div data-candle aria-hidden="true" hidden></div>
      <div class="room__objects" data-objects role="group" aria-label="Search the room">
        <button type="button" class="scene-object" data-object-id="clock" aria-label="Clock" style="--object-left: 3%; --object-right: 11%; --object-top: 15%; --object-bottom: 78%;">Clock</button>
        <button type="button" class="scene-object" data-object-id="portrait" aria-label="Portrait" style="--object-left: 13%; --object-right: 25%; --object-top: 15%; --object-bottom: 78%;">Portrait</button>
        <button type="button" class="scene-object" data-object-id="cabinet" aria-label="Cabinet" style="--object-left: 26%; --object-right: 38%; --object-top: 15%; --object-bottom: 78%;">Cabinet</button>
        <button type="button" class="scene-object" data-object-id="mirror" aria-label="Mirror" style="--object-left: 60%; --object-right: 70%; --object-top: 15%; --object-bottom: 78%;">Mirror</button>
        <button type="button" class="scene-object" data-object-id="bookshelf" aria-label="Bookshelf" style="--object-left: 70%; --object-right: 84%; --object-top: 15%; --object-bottom: 78%;">Bookshelf</button>
        <button type="button" class="scene-object" data-object-id="chest" aria-label="Chest" style="--object-left: 84%; --object-right: 96%; --object-top: 15%; --object-bottom: 78%;">Chest</button>
      </div>
      <canvas class="effects-layer" aria-hidden="true"></canvas>
    </div>
    <div class="hud">
      <p class="hud__keys" data-key-readout>0 / 3 keys</p>
      <p class="hud__timer" data-candle-timer>120 seconds</p>
      <p class="hud__response" data-search-response aria-live="polite"></p>
      <div class="storm-control">
        <label for="storm-intensity">Storm</label>
        <div class="storm-control__control">
          <input id="storm-intensity" data-storm type="range" />
          <span class="storm-control__endpoints" aria-hidden="true">
            <span>calm</span>
            <span>maximum</span>
          </span>
        </div>
        <output data-storm-value for="storm-intensity"></output>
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
    background: required<HTMLImageElement>(element, '.room__background'),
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
