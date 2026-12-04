import { projectMeterReport } from './meterPanel';
import { type SessionResult } from './sessionResult';
import { type EndScreen } from './escape';

export function mountCandleOutScreen(
  host: HTMLElement,
  result: SessionResult,
  onRetry: () => void,
): EndScreen {
  const meter = projectMeterReport(result.report);
  const element = document.createElement('section');
  element.className = 'end-screen';
  element.setAttribute('aria-labelledby', 'candle-out-title');
  element.innerHTML = `
    <h1 id="candle-out-title">The candle burned out.</h1>
    <p>Keys found: ${result.discoveredCount} / 3.</p>
    <p>${meter.generalText}</p>
    <p>${meter.redText}</p>
    <p>${meter.areaText}</p>
    <p>This game checks against the WCAG 2.3.1 flash limits: ${
      meter.withinLimits ? 'within' : 'over'
    } the measured limits.</p>
    <button type="button" class="primary-action" data-primary>Try again</button>
  `;

  const actionButton = element.querySelector<HTMLButtonElement>('button')!;
  actionButton.addEventListener('click', onRetry);
  host.replaceChildren(element);

  return {
    element,
    actionButton,
    destroy(): void {
      actionButton.removeEventListener('click', onRetry);
      host.replaceChildren();
    },
  };
}
