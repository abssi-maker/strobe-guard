import { Ghost } from 'strobe-guard';
import { strobeConfig } from '../../strobe.config';

export interface GhostGuide {
  /** Wrapper holding the Ghost host and the app-owned action button. */
  readonly element: HTMLElement;
  readonly button: HTMLButtonElement;
  /** Disables the action while the slowed version is being re-checked. */
  setBusy(busy: boolean): void;
  /** Removes the Ghost and the button. Repeated calls are harmless. */
  destroy(): void;
}

/**
 * One Ghost for one over-limit Message card. The core renders its action as
 * non-interactive text, so the app supplies the real native button beside it.
 * `present` is called exactly once, with the configured sentence and action.
 * Styling happens only through `--strobe-ghost-*` properties and `::part`
 * selectors in the stylesheet; the shadow root is never touched here.
 */
export function createGhostGuide(onAction: () => void): GhostGuide {
  const { overLimitSentence, overLimitAction } = strobeConfig.ghost;

  const element = document.createElement('div');
  element.className = 'ghost-guide';

  const host = document.createElement('div');
  host.className = 'ghost-host';
  let ghost: Ghost | null = null;
  try {
    ghost = new Ghost({ host });
    ghost.present(overLimitSentence, overLimitAction);
  } catch {
    // Same sentence and action as local text when the core cannot render.
    ghost = null;
    const sentence = document.createElement('p');
    sentence.className = 'ghost-fallback-sentence';
    sentence.textContent = overLimitSentence;
    host.replaceChildren(sentence);
  }

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ghost-action secondary';
  button.textContent = overLimitAction;
  button.addEventListener('click', () => {
    if (!button.disabled) {
      onAction();
    }
  });

  element.append(host, button);

  return {
    element,
    button,
    setBusy(busy: boolean): void {
      button.disabled = busy;
    },
    destroy(): void {
      ghost?.destroy();
      ghost = null;
      element.remove();
    },
  };
}
