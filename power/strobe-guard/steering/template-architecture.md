---
inclusion: always
---
# Template architecture
Strobe Guard is one shared core for apps that render flashing content. Every
flashing pixel must stay measurable: if an app can draw around the compositor,
the flash budget cannot see it and the report means nothing.
## Apps never draw flashing content directly
Every effect goes through `compositor.add(effect)`. The compositor owns the
only canvas that reaches the screen, so the meter, the budget and the area
accounting all see the same pixels.
Good:
```ts
const compositor = createCompositor(canvas, config);
compositor.add(effects.lightning({ startMs: 0 }));
```
Bad:
```ts
// app rAF loop painting straight to the screen, invisible to the meter
ctx.fillStyle = '#fff';
ctx.fillRect(0, 0, canvas.width, canvas.height);
```
## Apps add only screens, logic and strobe.config.ts
An app contributes its screens, its app logic, and a small
`strobe.config.ts`. Everything else lives in `packages/strobe-guard`, so fixes
and new effects land once in the core and every app gets them.
Good:
```text
apps/<your-app>/src/screens/scene.ts   # adds effects via the compositor
apps/<your-app>/src/logic/scene.ts     # app rules
apps/<your-app>/strobe.config.ts       # canvas size, budget, effects
```
Bad:
```text
apps/<your-app>/src/flashMeter.ts      # forked copy of core logic
```
## Small public API
Keep the core's public surface to these five exports. A small API is
learnable in minutes and keeps apps from depending on internals.
```ts
createCompositor(canvas, config); // composites effects, enforces the budget
effects.*;                        // lightning, glitch, and future effects
createMeter(canvas);              // measures the composited output
checkMedia(file);                 // -> { report, slowedVersion? } for GIFs
Ghost;                            // the guide component
```
Good: `import { createCompositor, effects, checkMedia } from 'strobe-guard';`
Bad: `import { FlashMeter } from 'strobe-guard/dist/internal/flashMeter.js';`
## Meter report shape
`createMeter(canvas)` returns one stable shape for UI, tests and Ghost:
```ts
{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }
// window: { startMs, endMs } of the worst rolling one-second window
```
Good: `const { maxGeneralPerSecond, maxRedPerSecond, areaExceeded } = meter.report();`
Bad: `meter.flashTimes.length` reads private state; the shape drifts per app.
## GIF decoding: WebCodecs ImageDecoder, small library fallback
`checkMedia(file)` decodes GIFs with the WebCodecs `ImageDecoder` API, which
runs in the browser and preserves frame durations. Where WebCodecs is
missing, fall back to a small decoding library. Never upload the file.
Good:
```ts
const frames = 'ImageDecoder' in window
  ? decodeWithImageDecoder(file)
  : decodeWithFallbackLib(file);
```
Bad:
```ts
const frames = await fetch('/decode', { method: 'POST', body: file }); // upload
```
