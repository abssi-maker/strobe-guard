import { type MeterReport } from 'strobe-guard';

/**
 * The Rate_Note: the measured general-flash rate of the source GIF (X) and of
 * its re-checked slowed version (Y). Both numbers come from meter reports;
 * nothing here is hard-coded and it makes no safety claim.
 */
export function formatRateNote(source: MeterReport, slowed: MeterReport): string {
  return `Slowed from ${source.maxGeneralPerSecond} to ${slowed.maxGeneralPerSecond} flashes per second`;
}
