// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strobeConfig } from '../strobe.config';
import { createRoomScene } from '../src/screens/room';

const CSS = readFileSync(
  join(process.cwd(), 'src/styles/nightfall.css'),
  'utf8',
);

const EXPECTED_OBJECTS = [
  { id: 'clock', left: '3%', right: '11%' },
  { id: 'portrait', left: '13%', right: '25%' },
  { id: 'cabinet', left: '26%', right: '38%' },
  { id: 'mirror', left: '60%', right: '70%' },
  { id: 'bookshelf', left: '70%', right: '84%' },
  { id: 'chest', left: '84%', right: '96%' },
] as const;

describe('painted room presentation', () => {
  it('NF-R11-PT2: uses the painted background and six accessible hotspots', () => {
    const room = createRoomScene(strobeConfig);

    expect(room.background.tagName).toBe('IMG');
    expect(room.background.getAttribute('src')).toBe('./room.png');
    expect(room.background.parentElement).toBe(room.canvas.parentElement);
    expect(room.canvas.classList.contains('effects-layer')).toBe(true);
    expect(room.element.querySelector('.room__decor')).toBeNull();
    expect(room.element.querySelector('.storm-window')).toBeNull();
    expect(existsSync(join(process.cwd(), 'public/room.png'))).toBe(true);

    expect(room.objectButtons.map((button) => button.dataset.objectId)).toEqual(
      EXPECTED_OBJECTS.map((object) => object.id),
    );

    for (const [index, object] of EXPECTED_OBJECTS.entries()) {
      const button = room.objectButtons[index]!;
      expect(button.style.getPropertyValue('--object-left').trim()).toBe(object.left);
      expect(button.style.getPropertyValue('--object-right').trim()).toBe(object.right);
      expect(button.style.getPropertyValue('--object-top').trim()).toBe('15%');
      expect(button.style.getPropertyValue('--object-bottom').trim()).toBe('78%');
      expect(button.getAttribute('aria-label')).toBeTruthy();
      expect(button.tabIndex).toBe(0);
    }

    expect(CSS).toContain('.scene-object:focus-visible');
    expect(CSS).toContain('outline: 3px solid var(--candle)');
  });

  it('NF-R11-PT2: aligns candle flames, labels storm ends, and reserves one-screen space', () => {
    const room = createRoomScene(strobeConfig);
    const endpointText = Array.from(
      room.element.querySelectorAll('.storm-control__endpoints span'),
      (node) => node.textContent,
    );

    expect(endpointText).toEqual(['calm', 'maximum']);
    expect(strobeConfig.effectDefaults.candleFlicker.flames).toEqual([
      { x: 0.025, y: 0.57, radius: 0.07 },
      { x: 0.975, y: 0.57, radius: 0.07 },
    ]);
    expect(CSS).toContain('calc((100vh - 330px) * 16 / 9)');
    expect(CSS).toContain('min-height: 3.25rem');
  });
});
