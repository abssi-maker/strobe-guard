# Strobe Guard

Strobe Guard is a shared browser core for apps that render flashing content. It checks against the WCAG 2.3.1 flash limits. It is a developer tool, not a medical device.

## How to work with it

- Add every effect through the compositor: `compositor.add(effect)`. Never draw flashing content straight to the screen canvas, because the meter and the flash budget only see what the compositor composites.
- When the combined output goes over the limits, soften or stretch an effect (longer attack, lower peak, shorter pulse). Do not remove it.
- Use the `add-flashing-effect` skill to add a new effect.
- Keep the core's public API small: `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`.

## Steering files

- `flash-safety`: the thresholds, definitions, and wording rules.
- `template-architecture`: how the core and the apps fit together.
- `testing-strategy`: how to test effects and the budget.

Say "checks against the WCAG 2.3.1 flash limits". Never claim output is guaranteed harmless.
