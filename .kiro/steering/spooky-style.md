---
inclusion: fileMatch
fileMatchPattern: ["apps/nightfall/**", "apps/banshee-chat/**"]
---
# Spooky style
The look is night, storm, candlelight and fog. It should feel haunted without
leaning on flashing to do it: a dark, calm frame leaves headroom under the
flash limits and makes the rare flash land harder.
## Palette: blue-black, candle amber, ghost white
Dark blue-black surfaces, candle-amber accents, ghost-white text. Low mean
luminance is not just mood; it keeps transitions small so the meter stays
quiet.
Good:
```css
:root { --night: #05070f; --candle: #f0a832; --ghost: #f5ead6; }
body { background: var(--night); color: var(--ghost); }
```
Bad:
```css
body { background: #fff; } /* every change becomes a big one */
.hero { background: linear-gradient(#f0f, #0ff, #ff0); } /* carnival */
```
## Avoid large saturated-red areas
Red transitions count toward the separate red-flash limit even when the
luminance change is small, and a large red region also blows the area
exception. Use amber and orange for warmth; keep red small and brief.
Good:
```css
.ember { color: #f0a832; } /* candle amber accent */
```
Bad:
```css
.jumpscare { background: #f00; width: 100vw; height: 100vh; } /* red flash */
```
## The ghost appears only when something changed
The Ghost guide is quiet by default. When it appears it says exactly one
sentence and offers exactly one action. One sentence reads at a glance; one
action makes the next step obvious. A ghost that talks every frame becomes
noise and gets ignored.
Good:
```text
"I slowed the storm to stay within the flash limits."  [Undo]
```
Bad:
```text
"Hello! I noticed the storm, the lightning, the glitch, and also your
score changed, and the chat is active, and..."  [Undo] [Settings] [Dismiss]
```
## Readable, calm, and obvious to operate
- Body text is at least 16 px with high contrast; the apps are used in dark
  rooms and at party distance.
- Respect `prefers-reduced-motion`; reduced motion swaps animation for a
  static state, not a slower version of the same flash.
- The next tap is always obvious: one primary action per screen.
Good:
```css
body { font-size: 16px; line-height: 1.5; }
@media (prefers-reduced-motion: reduce) { .storm { animation: none; } }
```
Bad:
```css
body { font-size: 12px; color: #555; background: #444; } /* low contrast */
.storm { animation: pulse 0.5s infinite; } /* ignores the preference */
```