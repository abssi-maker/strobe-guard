import { type MeterReport } from 'strobe-guard';

export interface SessionResult {
  readonly outcome: 'escaped' | 'candleOut';
  readonly elapsedMs: number;
  readonly discoveredCount: number;
  readonly report: MeterReport;
}
