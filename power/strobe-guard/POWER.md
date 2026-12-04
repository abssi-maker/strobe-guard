---
name: strobe-guard
displayName: "Strobe Guard"
description: Build browser apps that check visual output against the WCAG 2.3.1 flash limits with a shared compositor, flash meter, flash budget, media checker, and guide.
keywords:
  - strobe-guard
  - strobe
  - flash
  - flashing
  - wcag
  - accessibility
  - canvas
  - animation
  - gif
---

# Strobe Guard

Strobe Guard is a shared browser core for apps that render flashing content.
It checks against the WCAG 2.3.1 flash limits: the compositor owns the only
screen canvas, the meter measures the combined output, and the shared budget
adjusts timing or intensity without removing effects.

Use the `add-flashing-effect` skill when adding an effect. Read the
`flash-safety`, `template-architecture`, and `testing-strategy` steering files
for the thresholds, architecture, and test conventions.

## Package layout

This package includes both Kiro Power layouts:

- `plugin.json`, `dev.kiro/INSTRUCTIONS.md`, and `dev.kiro/steering/` for the
  current Agent Plugins format.
- `POWER.md` and `steering/` for the still-supported legacy Power format.
- `skills/add-flashing-effect/SKILL.md` in both layouts.

## What a Power can and cannot contain

A Power can contain:

- A manifest with a name, description, version, author, and activation
  keywords.
- Skills under `skills/<skill-name>/SKILL.md`, including scripts and reference
  material.
- MCP server configuration in `mcp.json`.
- Kiro-specific overview and steering files under `dev.kiro/`.
- In the legacy layout, a `POWER.md` file and a `steering/` folder.

A Power cannot install or activate hooks automatically. Kiro loads hooks from
`.kiro/hooks/*.json` in a project or from the global hooks directory. A Power
can ship hook templates as ordinary files, but a person must copy the JSON
into a hooks directory and review the commands before enabling them.

## Add the canvas-guard hook

Create `.kiro/hooks/guard-apps-canvas.json` with:

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "guard-apps-canvas",
      "description": "Block writes under apps/ that draw to a canvas directly; route effects through compositor.add.",
      "trigger": "PreToolUse",
      "matcher": "write",
      "action": {
        "type": "command",
        "command": "scripts/guard-apps.sh"
      }
    }
  ]
}
```

This hook expects the template's `scripts/guard-apps.sh` guard script at that
path. Copy the script into the project, or change the command to a guard that
checks the project's app directory.

## Add the test-after-task hook

Create `.kiro/hooks/test-after-task.json` with:

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "strobe-guard-tests",
      "description": "Run the strobe-guard test suite after each spec task.",
      "trigger": "PostTaskExec",
      "action": {
        "type": "command",
        "command": "pnpm --filter strobe-guard test"
      }
    }
  ]
}
```

Review both commands before enabling the hooks. Hooks run automatically once
their JSON files are in place.

## Format references

- [Kiro Powers documentation](https://kiro.dev/docs/powers/)
- [Create powers](https://kiro.dev/docs/powers/create/)
- [Skills](https://kiro.dev/docs/crew/capabilities/skills/)
- [Hooks](https://kiro.dev/docs/hooks/)
