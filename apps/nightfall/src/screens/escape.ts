import { projectMeterReport } from './meterPanel';
import { type SessionResult } from './sessionResult';

export interface EndScreen {
  readonly element: HTMLElement;
  readonly actionButton: HTMLButtonElement;
  destroy(): void;
}

export function mountEscapeScreen(
  host: HTMLElement,
  result: SessionResult,
  onRestart: () => void,
): EndScreen {
  const meter = projectMeterReport(result.report);
  const element = document.createElement('section');
  element.className = 'end-screen';
  element.setAttribute('aria-labelledby', 'escape-title');
  element.innerHTML = `
    <h1 id="escape-title">You escaped the manor.</h1>
    <p>Elapsed time: ${(result.elapsedMs / 1000).toFixed(1)} seconds.</p>
    <p>Keys found: ${result.discoveredCount} / 3.</p>
    <p>${meter.generalText}</p>
    <p>${meter.redText}</p>
    <p>${meter.areaText}</p>
    <p>This game checks against the WCAG 2.3.1 flash limits: ${
      meter.withinLimits ? 'within' : 'over'
    } the measured limits.</p>
    <button type="button" class="primary-action" data-primary>Escape again</button>
  `;

  const actionButton = element.querySelector<HTMLButtonElement>('button')!;
  actionButton.addEventListener('click', onRestart);
  host.replaceChildren(element);

  return {
    element,
    actionButton,
    destroy(): void {
      actionButton.removeEventListener('click', onRestart);
      host.replaceChildren();
    },
  };
}
