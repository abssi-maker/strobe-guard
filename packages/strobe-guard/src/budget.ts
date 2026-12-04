import { type Effect } from './effects';
import { type MeterEngine } from './meter';

/**
 * Reserved boundary for the shared flash budget (Requirement 4).
 *
 * This module is types only. No adjustment algorithm, softening rule, or
 * overrun strategy exists yet; the budget is delivered by a separate Bugfix
 * Spec and is not re-exported from the package entry point.
 *
 * @internal
 */
export interface BudgetContext {
  readonly width: number;
  readonly height: number;
  readonly meter: MeterEngine;
}

/**
 * Shared flash budget contract. An implementation must preserve effect count
 * and order, adjusting only timing and intensity.
 *
 * @internal
 */
export interface FlashBudget {
  /** Returns adjusted effects. Must preserve effect count and order. */
  adjust(effects: readonly Effect[], context: BudgetContext): readonly Effect[];
}
