// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type BudgetAdjustmentNotice,
  type Compositor,
  createCompositor,
  effects,
} from 'strobe-guard';
import {
  BUDGET_GHOST_ACTION,
  BUDGET_GHOST_SENTENCE,
  createBudgetGhostController,
} from '../src/screens/budgetGhost';
import { noticeSequence } from './arbitraries';
import { type FakeCanvas, createFakeCanvas } from './fakeCanvas';

function asCanvas(fake: FakeCanvas): HTMLCanvasElement {
  return fake as unknown as HTMLCanvasElement;
}

function fakeCompositor(): {
  compositor: Compositor;
  emit: (notice: BudgetAdjustmentNotice) => void;
} {
  let listener: ((notice: BudgetAdjustmentNotice) => void) | null = null;
  const compositor = {
    onBudgetAdjustment(next: (notice: BudgetAdjustmentNotice) => void) {
      listener = next;
      return () => {
        listener = null;
      };
    },
  } as unknown as Compositor;
  return {
    compositor,
    emit: (notice) => listener?.(notice),
  };
}

describe('budget-driven Ghost messages', () => {
  // Feature: nightfall, Property 7: One real budget adjustment produces
  // exactly one exact Ghost message.
  it('NF-R7-PT1: notices come from real adjustments and the Ghost speaks once per distinct id', {
    timeout: 30_000,
  }, () => {
    fc.assert(
      fc.property(fc.boolean(), (overrun) => {
        const fake = createFakeCanvas(4, 4);
        const effectList = overrun
          ? [
              effects.lightning({ startMs: 0 }),
              effects.lightning({ startMs: 414 }),
              effects.glitch({ startMs: 0, durationMs: 51 }),
              effects.glitch({ startMs: 400, durationMs: 51 }),
              effects.glitch({ startMs: 800, durationMs: 50 }),
            ]
          : [effects.lightning({ startMs: 0 })];
        const compositor = createCompositor(asCanvas(fake), {
          width: 96,
          height: 54,
          frameDurationMs: 1000 / 60,
          effects: effectList,
        });
        const notices: BudgetAdjustmentNotice[] = [];
        const unsubscribe = compositor.onBudgetAdjustment((notice) => {
          notices.push(notice);
        });

        compositor.render(0);
        compositor.render(1000 / 60);
        unsubscribe();
        compositor.destroy();

        if (overrun) {
          expect(notices.length).toBeGreaterThanOrEqual(1);
          expect(notices[0]!.changedCount).toBeGreaterThan(0);
        } else {
          expect(notices).toEqual([]);
        }
      }),
      { numRuns: 100, seed: 20261204 },
    );

    fc.assert(
      fc.property(noticeSequence, (notices) => {
        const host = document.createElement('div');
        host.hidden = true;
        const presented: { sentence: string; action: string }[] = [];
        const { compositor, emit } = fakeCompositor();
        const controller = createBudgetGhostController({
          compositor,
          ghost: {
            present(sentence, action) {
              presented.push({ sentence, action });
            },
          },
          host,
        });

        for (const notice of notices) {
          controller.handle(notice);
          controller.handle(notice);
          emit(notice);
        }

        const distinctIds = new Set(notices.map((notice) => notice.adjustmentId));
        expect(presented).toHaveLength(distinctIds.size);
        for (const message of presented) {
          expect(message.sentence).toBe(BUDGET_GHOST_SENTENCE);
          expect(message.action).toBe(BUDGET_GHOST_ACTION);
          expect(message.action.length).toBeGreaterThan(0);
        }
        expect(host.hidden).toBe(distinctIds.size === 0);

        controller.destroy();
        const countAfterDestroy = presented.length;
        emit({ adjustmentId: 999, effectCount: 1, changedCount: 1 });
        expect(presented).toHaveLength(countAfterDestroy);
      }),
      { numRuns: 100, seed: 20261204 },
    );
  });
});
