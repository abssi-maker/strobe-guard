import {
  type BudgetAdjustmentNotice,
  type Compositor,
} from 'strobe-guard';

export const BUDGET_GHOST_SENTENCE =
  'I slowed the storm to stay within the flash limits.';
export const BUDGET_GHOST_ACTION = 'Keep searching.';

export interface GhostPresenter {
  present(sentence: string, action: string): void;
  destroy?(): void;
}

export interface LazyGhostPresenter extends GhostPresenter {
  destroy(): void;
}

export interface BudgetGhostController {
  handle(notice: BudgetAdjustmentNotice): void;
  destroy(): void;
}

/**
 * Creates the report-driven Ghost only when a real adjustment needs it. This
 * keeps the empty template report out of the ghost box before anything has
 * happened.
 */
export function createLazyGhostPresenter(
  host: HTMLElement,
  createGhost: () => GhostPresenter,
): LazyGhostPresenter {
  let ghost: GhostPresenter | null = null;

  return {
    present(sentence: string, action: string): void {
      ghost ??= createGhost();
      ghost.present(sentence, action);
    },
    destroy(): void {
      ghost?.destroy?.();
      ghost = null;
      host.replaceChildren();
    },
  };
}

/**
 * Shows the Ghost once per real BudgetAdjustmentNotice. The controller never
 * reads the storm slider or predicts an overrun.
 */
export function createBudgetGhostController(options: {
  readonly compositor: Compositor;
  readonly ghost: GhostPresenter;
  readonly host: HTMLElement;
}): BudgetGhostController {
  let lastAdjustmentId = 0;
  options.host.hidden = true;

  const handle = (notice: BudgetAdjustmentNotice): void => {
    if (notice.adjustmentId <= lastAdjustmentId) {
      return;
    }
    lastAdjustmentId = notice.adjustmentId;
    options.host.hidden = false;
    options.ghost.present(BUDGET_GHOST_SENTENCE, BUDGET_GHOST_ACTION);
  };

  const unsubscribe = options.compositor.onBudgetAdjustment(handle);

  return {
    handle,
    destroy(): void {
      unsubscribe();
    },
  };
}
