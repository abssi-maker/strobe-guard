import { type NightfallConfig } from '../../strobe.config';
import { createRoomScene } from './room';

export interface ReadyScreen {
  readonly element: HTMLElement;
  readonly startButton: HTMLButtonElement;
  readonly stormSlider: HTMLInputElement;
  destroy(): void;
}

/** Title/ready screen: room, start action, and the storm slider. */
export function mountReadyScreen(
  host: HTMLElement,
  config: NightfallConfig,
  onStart: (stormIntensity: number) => void,
): ReadyScreen {
  const room = createRoomScene(config);
  const actions = document.createElement('div');
  actions.className = 'screen-actions';

  const startButton = document.createElement('button');
  startButton.type = 'button';
  startButton.className = 'primary-action';
  startButton.dataset.primary = '';
  startButton.textContent = 'Enter the manor';
  actions.appendChild(startButton);
  room.element.appendChild(actions);

  for (const button of room.objectButtons) {
    button.disabled = true;
  }

  const updateStorm = (): void => {
    room.stormValue.value = room.stormSlider.value;
    room.stormValue.textContent = room.stormSlider.value;
  };
  const start = (): void => {
    onStart(Number(room.stormSlider.value));
  };

  room.stormSlider.addEventListener('input', updateStorm);
  startButton.addEventListener('click', start);
  host.replaceChildren(room.element);

  return {
    element: room.element,
    startButton,
    stormSlider: room.stormSlider,
    destroy(): void {
      room.stormSlider.removeEventListener('input', updateStorm);
      startButton.removeEventListener('click', start);
      host.replaceChildren();
    },
  };
}
