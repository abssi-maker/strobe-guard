---
inclusion: fileMatch
fileMatchPattern: ["**/*.test.ts"]
---
# Testing strategy
Tests are the evidence that the flash limits hold. The meter is the source of
truth, so most of the suite either feeds it synthetic frames with known
answers or asserts invariants over rendered output.
## Every EARS requirement gets a linked property test
Each requirement in the spec (EARS form: "When <trigger>, the <system> shall
<response>") gets at least one property test that names the requirement id.
That keeps spec and suite traceable: a requirement without a test is
unverified, and a test without a requirement is unexplained.
Good:
```ts
// R3: When combined output exceeds the budget, the compositor shall soften
// an effect rather than remove it. Feature: strobe-guard, Property 3.
it('R3: softens an effect instead of removing it', () => {
  fc.assert(fc.property(stormWithOverrun(), (scene) => { /* ... */ }));
});
```
Bad:
```ts
it('works', () => { /* no requirement id, no property, no traceability */ });
```
## Meter tests use synthetic frame sequences
Feed the meter frames whose answer you can compute by hand, and vary the
axis that breaks meters in practice:
- luminance transitions around the 0.10 change and 0.80 darker-image edges
- red transitions around R/(R + G + B) = 0.8 and the 0.2 difference
- area: a flash inside vs outside the scaled 341 x 256 rectangle
- frame rates 30, 60 and 120 fps, so one rate cannot hide timing bugs
- window positions: a flash pair straddling a one-second boundary
Good:
```ts
const counts = sequence.map(({ frame, t }) => meter.sampleFrame(frame, t));
expect(counts).toEqual([0, 0, 1, 1, 2]); // computed by hand
```
Bad:
```ts
// only 60 fps, flashes aligned to whole seconds: passes for the wrong reason
```
## Core properties
Every one of these must hold; each maps to a product promise:
1. Combined output never exceeds the limits (all effects, one meter).
2. The meter counts exactly on known sequences.
3. The max is taken over every rolling one-second window, not fixed buckets.
4. Slowed media measures within the limits and keeps every frame.
5. The budget never removes an effect.
Guard against vacuous passes: assert the effect actually rendered before
asserting the flash count.
Good:
```ts
expect(changed).toBe(true); // the scene really drew something
expect(meter.maxFlashesInAnyWindow).toBeLessThanOrEqual(3);
```
Bad:
```ts
expect(meter.maxFlashesInAnyWindow).toBeLessThanOrEqual(3); // blank frames pass
```
## Keep shrunk counterexamples as named regression tests
When a property fails, fast-check shrinks it to a minimal case. Copy that
case into a named test with the seed and the requirement id. The property
stays as the general guard; the regression test pins the exact bug and runs
fast.
Good:
```ts
// Regression (seed 1547233070): lightning at 0/414 ms plus glitch at
// 0/400/800 ms produced 4 general flashes in one second.
it('combined overrun: lightning 0/414 + glitch 0/400/800 stays within budget', () => {
  // ...
});
```
Bad:
```ts
it.skip('combined output stays within limits', () => { /* hid the failure */ });
```
Never delete a failing property or raise `numRuns` until it passes. A failure
is a found bug; fix the effect or the budget, then keep the shrunk case.