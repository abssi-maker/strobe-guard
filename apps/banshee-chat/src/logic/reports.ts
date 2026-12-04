import { type MeterReport } from 'strobe-guard';

/**
 * Mirror of the published pass rule: at most 3 general and 3 red flashes in
 * any one-second window, or the area exception. The core keeps its own
 * `withinLimits` internal, so the app restates the rule here. This is the one
 * documented duplicate of core policy in the app.
 */
export function isWithinFlashLimits(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
    !report.areaExceeded
  );
}
