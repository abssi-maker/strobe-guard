import './styles/nightfall.css';
import { strobeConfig } from '../strobe.config';
import { mountCandleOutScreen } from './screens/candleOut';
import { mountEscapeScreen } from './screens/escape';
import { type GameScreen, mountGameScreen } from './screens/game';
import { type ReadyScreen, mountReadyScreen } from './screens/ready';
import { type SessionResult } from './screens/sessionResult';

const host = document.querySelector<HTMLElement>('#app');
if (host === null) {
  throw new Error('Nightfall requires an #app host element');
}

type Screen = ReadyScreen | GameScreen | { destroy(): void };

let current: Screen | null = null;
let sessionSeed = 0;

function showReady(): void {
  current?.destroy();
  current = mountReadyScreen(host!, strobeConfig, (stormIntensity) => {
    startGame(stormIntensity);
  });
}

function startGame(stormIntensity: number): void {
  current?.destroy();
  current = mountGameScreen({
    host: host!,
    config: strobeConfig,
    sessionSeed,
    stormIntensity,
    onEscape: showEscape,
    onCandleOut: showCandleOut,
  });
}

function showEscape(result: SessionResult): void {
  current?.destroy();
  current = mountEscapeScreen(host!, result, () => {
    sessionSeed += 1;
    startGame(strobeConfig.storm.defaultValue);
  });
}

function showCandleOut(result: SessionResult): void {
  current?.destroy();
  current = mountCandleOutScreen(host!, result, () => {
    sessionSeed += 1;
    startGame(strobeConfig.storm.defaultValue);
  });
}

showReady();
