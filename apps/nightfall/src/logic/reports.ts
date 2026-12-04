import { type MeterReport } from 'strobe-guard';

/** Shared pass rule: counters within three, or the area exception applies. */
export function isWithinFlashLimits(report: MeterReport): boolean {
  return (
    (report.maxGeneralPerSecond <= 3 && report.maxRedPerSecond <= 3) ||
    !report.areaExceeded
  );
}
