# Strobe Guard

Strobe Guard is a Kiro starter template for apps that show flashing content. It checks that content against the WCAG 2.3.1 flash limits: no more than 3 general flashes and 3 red flashes in any one-second window, unless the flashing area is small enough for the area exception.

It is a developer tool, not a medical device. A passing report means the measured output stayed within those thresholds, nothing more. Sensitivity varies between people.

Everything runs in the browser. There is no backend and there are no API keys.

## The two apps

Live site: https://abssi-maker.github.io/strobe-guard/

- **Nightfall** (`apps/nightfall`): a haunted browser game. Storms, lightning, glitches and candle flicker all go through one compositor, so the flash budget sees the combined output.
- **Banshee Chat** (`apps/banshee-chat`): a party group chat between browser tabs. Every shared GIF is checked in your own tab first. A GIF that flashes too fast is held back, and a ghost offers a slowed version.

Both apps use the shared core in `packages/strobe-guard`: an effects compositor, a flash meter, a shared flash budget, a GIF media checker and a ghost guide.

## Quick start

You need Node.js and pnpm 10.

```sh
pnpm install
pnpm build   # builds the core; the apps import its output
pnpm test
```

Run an app with Vite from the repo root:

```sh
pnpm --filter nightfall exec vite
pnpm --filter banshee-chat exec vite
```

Build an app with `pnpm --filter nightfall build` or `pnpm --filter banshee-chat build`.

## Add an effect

Use the `add-flashing-effect` skill. In Kiro, ask for it by name, for example "use the add-flashing-effect skill to add a fog pulse". The skill walks through these steps:

1. Read the flash rules in `.kiro/steering/flash-safety.md`.
2. Write the effect and register it with `compositor.add(effect)`. Never draw flashing content straight to the screen canvas.
3. Prove with a test that the combined output stays within the flash limits.

When the combined output goes over the limits, the budget softens or stretches an effect. It never removes one.

## Install the Power

The `power/strobe-guard` folder packages the steering files and the skill so other projects can use them. In Kiro, open the Powers panel, choose to add a power from a local folder, and select `power/strobe-guard`. The Power cannot install hooks for you. Its `POWER.md` shows the hook JSON to copy into `.kiro/hooks/` after you review the commands.

## A tour of `.kiro`

- `steering/`: short guides Kiro reads while it works. They cover flash safety, product, structure, tech, template architecture, testing strategy and the spooky visual style.
- `specs/`: requirements, design and task lists for the core, Nightfall, Banshee Chat and the Nightfall frame-freeze fix.
- `hooks/`: automations. One runs the core tests after each spec task, one blocks app code that draws to a canvas directly, and one checks flash-safety wording.
- `skills/add-flashing-effect/`: the skill described above.

## Layout

```
apps/nightfall        haunted browser game
apps/banshee-chat     party chat between browser tabs
packages/strobe-guard shared core
power/strobe-guard    the installable Power
```

## License

See `LICENSE`.
