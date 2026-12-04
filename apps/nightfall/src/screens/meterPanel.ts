import { type MeterReport } from 'strobe-guard';
import { isWithinFlashLimits } from '../logic/reports';

export interface MeterPanelElements {
  readonly panel: HTMLElement;
  readonly toggle: HTMLButtonElement;
  readonly general: HTMLElement;
  readonly red: HTMLElement;
  readonly area: HTMLElement;
  readonly status: HTMLElement;
}

export interface MeterPanelModel {
  readonly generalText: string;
  readonly redText: string;
  readonly areaText: string;
  readonly statusText: string;
  readonly withinLimits: boolean;
}

/** Pure projection of the stable meter report into panel text. */
export function projectMeterReport(report: MeterReport): MeterPanelModel {
  const withinLimits = isWithinFlashLimits(report);
  const countersWithinLimits =
    report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3;
  const areaText = !report.areaExceeded
    ? 'flashing area within threshold'
    : countersWithinLimits
      ? 'flashing area is large; allowed because general and red flashes are 3 or fewer per second'
      : 'flashing area is large; general or red flashes exceed 3 per second';

  return {
    generalText: `general flashes: ${report.maxGeneralPerSecond}`,
    redText: `red flashes: ${report.maxRedPerSecond}`,
    areaText,
    statusText: `checks against the WCAG 2.3.1 flash limits: ${
      withinLimits ? 'within' : 'over'
    } the measured limits`,
    withinLimits,
  };
}

export function updateMeterPanel(
  elements: MeterPanelElements,
  report: MeterReport,
): MeterPanelModel {
  const model = projectMeterReport(report);
  elements.general.textContent = model.generalText;
  elements.red.textContent = model.redText;
  elements.area.textContent = model.areaText;
  elements.status.textContent = model.statusText;
  elements.panel.setAttribute(
    'data-status',
    model.withinLimits ? 'within' : 'over',
  );
  return model;
}

export function setMeterPanelVisible(
  elements: MeterPanelElements,
  visible: boolean,
): void {
  elements.panel.hidden = !visible;
  elements.toggle.setAttribute('aria-expanded', String(visible));
  elements.toggle.textContent = visible ? 'Hide meter' : 'Show meter';
}
