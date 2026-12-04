# Product

Strobe Guard is a Kiro starter template (Skeleton Crew, Kiroween 2026) for apps that check their visual output against the WCAG 2.3.1 flash limits. Browser only: no backend, no API keys.

## Apps

- **Nightfall** (`apps/nightfall`) — a haunted browser game.
- **Banshee Chat** (`apps/banshee-chat`) — a party group chat between browser tabs.

Both apps share the core in `packages/strobe-guard`.

## Shared core (`packages/strobe-guard`)

- **Effects compositor** — combines effects into a single frame of output.
- **Flash meter** — samples the rendered output once per frame and counts WCAG 2.3.1 general flashes.
- **Shared flash budget** — coordinates effects so their combined output stays within the flash limits.
- **Media checker** — checks GIFs against the WCAG 2.3.1 flash limits and produces a slowed version.
- **Ghost guide** — a guide component shared by the apps.

## WCAG 2.3.1 rules used here

- A general flash is a pair of opposite relative-luminance transitions of at least 0.10 where the darker image is below 0.80. Pairs are non-overlapping; each transition is used in at most one pair.
- The limit is at most 3 general flashes in any rolling one-second window.

## Wording

- Describe what the product does as "checks against the WCAG 2.3.1 flash limits".
- Never imply the output is guaranteed harmless or make absolute claims about medical outcomes.

## Status

In place today: luminance maths, frame helpers, the flash meter, and the lightning and glitch effects. The compositor, shared flash budget, media checker, ghost guide, and the two apps are being added. Until the shared budget lands, `tests/combined.property.test.ts` fails by design: combined lightning + glitch output reaches 4 flashes in one second.