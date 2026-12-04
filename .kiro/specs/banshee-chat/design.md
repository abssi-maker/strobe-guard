# Design Document

## Overview

Banshee Chat is a thin browser app in `apps/banshee-chat` over the published `strobe-guard` core. It has exactly one Party_Room, no server, and no accounts. A tab chooses a Display_Name once, then posts text and GIFs to the tabs that are open now. `BroadcastChannel` carries new Messages only; a new tab starts empty and localStorage holds only the Display_Name.

Every GIF is measured before any participant sees it. The sending tab runs `checkMedia(blob)` before display, and each receiving tab runs its own `checkMedia` on its own cloned Blob before display. A passing GIF is shown through an `img` element at original speed. An over-limit GIF stays behind a calm Placeholder while the Ghost offers a verified Slowed_Version; the app supplies the real `View slowed version` button and re-checks `slowedVersion` before showing it, then prints the measured before/after rates.

The app imports only `checkMedia`, `Ghost`, and their public types from `strobe-guard`. It contains no canvas drawing code of any kind: GIFs are presented with `img` elements and object URLs, and all decoding, measurement, and slowdown work happens inside the core. `packages/`, other apps, and root files are unchanged. The only workspace-level effect is a new `apps/banshee-chat` importer in `pnpm-lock.yaml` produced by a normal `pnpm install`; `pnpm-workspace.yaml` already globs `apps/*`.

### Requirements traceability summary

| Requirement | Design owner |
| --- | --- |
| R1 Thin app and subfolder build | `apps/banshee-chat` package, public-only imports, Vite `base: './'`, source audit |
| R2 Display name on first open | `logic/displayName.ts`, `screens/nameEntry.ts`, name-only storage |
| R3 Room lifetime and live sync | `logic/channel.ts`, `logic/messages.ts`, in-memory list per tab |
| R4 Text messaging | `logic/messages.ts`, `screens/room.ts`, text-only rendering |
| R5 GIF intake and limits | `logic/gifIntake.ts`, picker/drop/sample shared path |
| R6 Local sample GIFs | `logic/sampleGifs.ts`, `src/gifenc.d.ts`, gifenc at activation time |
| R7 Check before display | `logic/gifPlayback.ts`, per-tab check queue, Placeholder gate |
| R8 Over-limit hold and offer | `screens/messageItem.ts`, `screens/ghostGuide.ts`, `strobe.config.ts` failure action |
| R9 Slowed playback and rates | `logic/rateNote.ts`, `checkMedia(slowedVersion)` re-check |
| R10 Media policy config | `strobe.config.ts` consumed by intake, hold, and Ghost wiring |
| R11 One-sentence one-action Ghost | `screens/ghostGuide.ts`, `Ghost.present(sentence, action)` |
| R12 Spooky calm style | `styles/banshee.css`, reduced-motion rules, static Placeholder |
| R13 Accessible controls | Native controls, labels, focus styles, `aria-live` region |
| R14 Local verification | `tests/traceability.test.ts`, shared arbitraries, local-only test doubles |

## Architecture

### Repository layout

```text
apps/banshee-chat/
  index.html                  # #app host, ./src/main.ts module script
  package.json                # strobe-guard workspace:*, pinned gifenc devDependency
  tsconfig.json               # extends ../../tsconfig.base.json
  vite.config.ts              # base: './', Vitest node environment
  strobe.config.ts            # checked media kinds, size limit, failure action, Ghost wording
  src/
    main.ts                   # browser bootstrap: Display_Name gate, then Party_Room
    gifenc.d.ts               # minimal local types for the untyped gifenc package
    logic/
      displayName.ts          # trim/validate Display_Name, name-only storage
      messages.ts             # Message model, wire envelope, parse/validate, ordering
      channel.ts              # BroadcastChannel wrapper; new messages only, no replay
      gifIntake.ts            # type/size validation from Strobe_Config
      sampleGifs.ts           # deterministic gifenc Calm_Sample / Over_Limit_Sample
      reports.ts              # local mirror of the public Within_Flash_Limits rule
      mediaCheck.ts           # injected checkMedia queue and error classification
      gifPlayback.ts          # pure per-GIF check-before-display state machine
      rateNote.ts             # measured "Slowed from X to Y flashes per second"
    screens/
      nameEntry.ts            # first-open Display_Name screen
      room.ts                 # message list, composer, picker, drop target, samples, live region
      messageItem.ts          # text/GIF rendering, Placeholder, img, Rate_Note
      ghostGuide.ts           # per-card Ghost present/hide and the real action button
    styles/
      banshee.css             # blue-black / candle-amber / ghost-white, reduced motion
  tests/
    arbitraries.ts            # shared fast-check generators
    helpers.ts                # fake MediaChecker, fake room hub, fake storage, GIF fixtures
    displayName.property.test.ts
    roomSync.property.test.ts
    textMessaging.property.test.ts
    gifIntake.property.test.ts
    sampleGifs.property.test.ts
    checkBeforeDisplay.property.test.ts
    overLimitHold.property.test.ts
    slowedVersion.property.test.ts
    strobeConfig.property.test.ts
    ghostGuidance.property.test.ts
    style.property.test.ts
    controls.property.test.ts
    traceability.test.ts
```

### Public API and platform boundary

The only runtime imports from `strobe-guard` are `checkMedia` and `Ghost`. `createCompositor`, `effects`, and `createMeter` are part of the Public_API but are not used: Banshee Chat has no effect canvas. Types are imported with the inline `type` keyword (`MediaCheckResult`, `MeterReport`, `GhostOptions`).

Two core internals are deliberately not imported:

- `withinLimits` is module-internal. `logic/reports.ts` mirrors the published pass rule exactly: `(maxGeneralPerSecond <= 3 && maxRedPerSecond <= 3) || !areaExceeded`. The mirror is unit-tested against boundary reports so it cannot drift.
- `MediaDecodeError`, `MediaSlowdownError`, and `UnsupportedMediaTypeError` are not exported from the package root. The app catches `unknown`, keeps the GIF hidden, and derives a local message from `error instanceof Error ? error.name : 'Error'`. It never imports core error classes.

The app uses only browser APIs: DOM, `Blob`, `URL.createObjectURL`/`revokeObjectURL`, `BroadcastChannel`, `localStorage`, and `crypto.randomUUID`. It makes no `fetch`, `XMLHttpRequest`, `sendBeacon`, or WebSocket call. There is no `getContext`, `fillRect`, `drawImage`, `getImageData`, `putImageData`, or other canvas call in `src/`; the traceability test enforces this by source scan.

### Runtime data flow

```mermaid
flowchart TD
  Name[Display_Name gate] --> Room[Party_Room screen]
  Picker[GIF file picker] --> Intake[gifIntake validation]
  Drop[Drag-and-drop target] --> Intake
  Samples[Sample buttons: gifenc] --> Intake
  Intake -->|invalid| LocalError[local error + aria-live]
  Intake -->|valid Blob| Post[create GIF_Message]
  Text[Text composer] --> TextPost[create Text_Message]
  Post --> AppendSelf[append pending in sending tab]
  Post --> Wire[BroadcastChannel envelope]
  TextPost --> AppendText[append in sending tab]
  TextPost --> Wire
  Wire --> Recv[other Live_Tabs]
  Recv --> Validate[validate envelope + GIF type/size]
  Validate --> AppendOther[append pending in receiving tab]
  AppendSelf --> Queue[per-tab serial checkMedia queue]
  AppendOther --> Queue
  Queue --> Check[checkMedia blob]
  Check -->|within limits| Shown[img: original object URL]
  Check -->|over limits| Held[Placeholder + Ghost + View slowed version]
  Check -->|reject| DecodeError[Placeholder + local decode error]
  Held -->|View slowed version| Recheck[checkMedia slowedVersion]
  Recheck -->|within limits| Slowed[img: slowed object URL + Rate_Note]
  Recheck -->|over limits| Unverified[Placeholder + not verified message]
  Recheck -->|reject| SlowedError[Placeholder + local error]
```

Posting is not gated by the sender's check. The sender appends and broadcasts immediately after validation, then starts its own check; receivers start theirs on arrival. This is what makes "check before any participant sees it" a per-tab rule rather than a sender-only rule.

### Strobe config

`strobe.config.ts` is the single source for media policy. Validation, the file picker `accept` value, sample generation, Placeholder/hold behavior, and Ghost wording all consume it.

```ts
export type CheckedMediaKind = 'gif';

export interface BansheeStrobeConfig {
  readonly media: {
    readonly checkedKinds: readonly CheckedMediaKind[];
    readonly mimeByKind: Readonly<Record<CheckedMediaKind, string>>;
    readonly sizeLimitBytes: number;
    readonly sizeLimitLabel: string;
  };
  readonly failureAction: {
    readonly kind: 'hold-and-offer-slowed';
    readonly holdBehindPlaceholder: true;
    readonly offerSlowedVersion: true;
  };
  readonly ghost: {
    readonly overLimitSentence: string;
    readonly overLimitAction: string;
  };
  readonly channelName: string;
  readonly displayNameStorageKey: string;
}

export const strobeConfig: BansheeStrobeConfig = {
  media: {
    checkedKinds: ['gif'],
    mimeByKind: { gif: 'image/gif' },
    sizeLimitBytes: 10 * 1024 * 1024,
    sizeLimitLabel: '10 MB',
  },
  failureAction: {
    kind: 'hold-and-offer-slowed',
    holdBehindPlaceholder: true,
    offerSlowedVersion: true,
  },
  ghost: {
    overLimitSentence: 'This GIF flashes too fast. Want a slowed version?',
    overLimitAction: 'View slowed version',
  },
  channelName: 'banshee-chat:party-room:v1',
  displayNameStorageKey: 'banshee-chat:displayName',
};
```

`gifIntake.ts` derives the accepted MIME set from `checkedKinds`/`mimeByKind`, so a second media type cannot be added in one place and forgotten in another. `messageItem.ts` reads `failureAction` to decide hold/offer behavior and `ghost` for the exact wording.

## Data Models

### Message model and BroadcastChannel protocol

```ts
export interface MessageBase {
  readonly id: string;
  readonly sender: string;
  readonly sentAtMs: number;
}

export interface GifAttachment {
  readonly blob: Blob;
  readonly origin: 'picker' | 'drop' | 'sample-over-limit' | 'sample-calm';
  readonly fileName?: string;
}

export type Message =
  | (MessageBase & { readonly kind: 'text'; readonly text: string })
  | (MessageBase & { readonly kind: 'gif'; readonly gif: GifAttachment });

export type WireMessage =
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly sender: string;
      readonly sentAtMs: number;
      readonly text: string;
    }
  | {
      readonly kind: 'gif';
      readonly id: string;
      readonly sender: string;
      readonly sentAtMs: number;
      readonly bytes: Blob;
      readonly origin: GifAttachment['origin'];
      readonly fileName?: string;
    };

export interface Envelope {
  readonly protocol: 'banshee-chat';
  readonly version: 1;
  readonly message: WireMessage;
}
```

Protocol rules:

- `channel.ts` opens one `BroadcastChannel(strobeConfig.channelName)` per Live_Tab. `post(message)` sends one `Envelope`. There is no `hello`, `join`, `history-request`, `history-response`, or acknowledgement message, so R3.5 holds by construction.
- The sending tab appends its own Message locally and posts the envelope. `BroadcastChannel` does not deliver to the sending channel object, so there is no duplicate and no self-echo.
- Receivers append in arrival order and never sort by `sentAtMs`. `sentAtMs` is display metadata only. A new tab constructs an empty list and sends nothing, so it receives no backlog.
- `parseEnvelope(value: unknown)` validates the protocol tag, version, non-empty sender, finite timestamp, non-empty text, and a `Blob` for GIF bytes. Malformed or unknown envelopes are ignored. A received GIF is passed through the same type/size validation as a local file before it enters the list; a rejected received GIF never displays.
- GIF bytes travel as a `Blob` inside the structured-cloned envelope. There is no upload and no server; the bytes stay in the browser's channel implementation.
- The channel closes on `pagehide`/`destroy`. Closing the tab discards the in-memory list; nothing is persisted.
- If `BroadcastChannel` is unavailable or construction throws, the room continues in single-tab mode and announces that live sync is unavailable. Posting still works locally.

Message ids come from `crypto.randomUUID()` when available, with a per-tab counter fallback. Ids key DOM nodes, check jobs, and Ghost instances; they are not used for ordering or dedupe of channel delivery.

## Components and Interfaces

### GIF intake pipeline

`gifIntake.ts` exposes one validator used by the picker, the drop target, the sample buttons, and received GIFs:

```ts
export type GifRejection =
  | { readonly ok: false; readonly reason: 'type'; readonly message: string }
  | { readonly ok: false; readonly reason: 'size'; readonly message: string };

export type GifValidation = { readonly ok: true } | GifRejection;

export function validateGif(
  candidate: { readonly type: string; readonly size: number },
  config: BansheeStrobeConfig,
): GifValidation;
```

Rules:

- The MIME type is normalised (parameters stripped, lower-cased) and must equal `config.media.mimeByKind.gif`. Anything else, including an empty type, is rejected with `Only GIF is supported.`
- `size > config.media.sizeLimitBytes` is rejected with `GIFs must be 10 MB or smaller.` A file exactly at the limit is accepted. The UI label comes from `config.media.sizeLimitLabel`.
- Validation happens before a Message exists, so rejected files never enter the list and are never broadcast. The error is rendered locally and announced through the room's `aria-live` region.
- The picker is `<input type="file" accept="image/gif">`; the `accept` string is derived from config. The drop target prevents default drag/drop behavior and reads `DataTransfer.files`. Both feed the same `postGif(blob, origin)` path. The picker is the keyboard-operable alternative to dragging (R13.3).
- Sample GIFs go through the same validator and the same `postGif` path, so a sample can never bypass type, size, or check-before-display rules.

### Sample GIF generation

`sampleGifs.ts` generates both samples at activation time with the pinned `gifenc` devDependency. gifenc ships no types, so `src/gifenc.d.ts` declares the minimal surface used (`GIFEncoder`, `writeFrame`, `finish`, `bytes`, and frame options). The generated bytes are copied into a plain `ArrayBuffer` before constructing `new Blob([buffer], { type: 'image/gif' })`.

Both samples are deterministic functions of a variant seed, so repeated generation is testable without `Math.random`. Frames are raw index/palette data, never canvas drawing.

| Sample | Construction | Why the measured report should classify it |
| --- | --- | --- |
| Calm_Sample | 32x18, two full-screen frames alternating `#05070f` and `#070a14`, 600 ms delay, loop forever | Mean relative luminance barely moves (well under the 0.10 transition threshold), so no general or red flash pair is counted; the report is Within_Flash_Limits. |
| Over_Limit_Sample | 32x18, twelve full-screen frames alternating `#05070f` and `#f5ead6` every 100 ms, loop forever | Mean luminance alternates far more than 0.10 with the darker state below 0.80, producing five general flashes in the worst rolling one-second window; the full-screen change also exceeds the area threshold. The report is not Within_Flash_Limits. Keep at least nine frames: an eight-frame version reaches only three general flashes in the measured window and would pass. |

`BC-R6-PT1` calls the real `checkMedia` on generated samples under Vitest. The core falls back to its bundled `gifuct-js` decoder in Node, which needs no canvas, so the classification assertions are real measurements, not mocks. Generated samples are then posted through `postGif` with origins `sample-calm` and `sample-over-limit`.

### Check-before-display state machine

Each GIF Message has its own pure state machine in `logic/gifPlayback.ts`. The same machine runs in the sending tab and every receiving tab. A state never exposes the source Blob to an `img` unless the source passed.

```ts
export type GifDisplayState =
  | { readonly kind: 'pending' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'shown'; readonly gif: Blob }
  | { readonly kind: 'error'; readonly message: string }
  | {
      readonly kind: 'held';
      readonly result: MediaCheckResult;
      readonly phase: HeldPhase;
    };

export type HeldPhase =
  | { readonly kind: 'awaiting' }
  | { readonly kind: 'checking-slowed' }
  | {
      readonly kind: 'slowed';
      readonly slowed: Blob;
      readonly recheck: MeterReport;
    }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'unverified' }
  | { readonly kind: 'error'; readonly message: string };

export type GifPlaybackAction =
  | { readonly type: 'check-started' }
  | { readonly type: 'check-resolved'; readonly result: MediaCheckResult }
  | { readonly type: 'check-failed'; readonly message: string }
  | { readonly type: 'slowed-requested' }
  | { readonly type: 'slowed-resolved'; readonly result: MediaCheckResult }
  | { readonly type: 'slowed-failed'; readonly message: string };
```

Transitions:

| From | Event | To | Display |
| --- | --- | --- | --- |
| `pending` | check job starts | `checking` | Placeholder |
| `checking` | result Within_Flash_Limits | `shown` | `img` of original Blob |
| `checking` | result over limits, `slowedVersion` present | `held/awaiting` | Placeholder, Ghost, real action button |
| `checking` | result over limits, no `slowedVersion` | `held/unavailable` | Placeholder, local unavailable message, no Ghost offer |
| `checking` | `checkMedia` rejects | `error` | Placeholder, local decode/check error |
| `held/awaiting` | reader activates `View slowed version` | `held/checking-slowed` | Placeholder, button disabled |
| `held/checking-slowed` | re-check Within_Flash_Limits | `held/slowed` | `img` of Slowed_Version, Rate_Note |
| `held/checking-slowed` | re-check over limits | `held/unverified` | Placeholder, "could not be verified" message |
| `held/checking-slowed` | re-check rejects | `held/error` | Placeholder, local error |
| any other state | unrelated/late action | unchanged | no original display |

`pending` exists so tests can assert the Placeholder before the async job starts. The controller moves `pending -> checking` immediately when the job is dequeued. Repeated `slowed-requested` actions while `checking-slowed` are ignored.

`mediaCheck.ts` defines the injectable seam:

```ts
export interface MediaChecker {
  check(blob: Blob): Promise<MediaCheckResult>;
}

export function createMediaChecker(checkMediaImpl: typeof checkMedia): MediaChecker;
```

Production passes the public `checkMedia`. A per-tab serial queue (`queue = queue.then(job, job)`) runs checks one at a time so a burst of GIFs cannot start concurrent decodes; results are dispatched by Message id. Tests inject a controllable fake that resolves or rejects on demand, which is what makes "no `img` before the check resolves" directly assertable.

The pass/fail decision in the reducer uses `isWithinFlashLimits(result.report)` from `logic/reports.ts`. The `MediaCheckResult.report` always describes the source GIF; the app never treats it as the slowed report.

### GIF presentation and object URLs

`messageItem.ts` renders GIFs only through `img` elements:

- `shown` sets `img.src` to an object URL for `state.gif` (the original passing GIF).
- `held/slowed` sets `img.src` to an object URL for `phase.slowed` only. The original over-limit Blob is never turned into a URL, before or after the slowed decision (R8.4, R9.6).
- `pending`, `checking`, `error`, and all other `held` phases render a static Placeholder and no `img` at all. There is no hidden `img` preloading the original.
- Object URLs are created lazily per displayed state, cached by Message id, and revoked on replacement, message removal, screen teardown, and `pagehide`. `alt` text is `GIF from {sender}` plus the file name when available.

### Ghost and slowed-version wiring

`ghostGuide.ts` owns one `Ghost` instance per over-limit Message card, hosted inside that card. It uses only the public constructor and `present`:

```ts
const ghost = new Ghost({ host: ghostHost });
ghost.present(config.ghost.overLimitSentence, config.ghost.overLimitAction);
```

The core renders `present(sentence, action)` as two text blocks; the action is a `<div part="action">`, not a button. Therefore the app renders its own native `<button>View slowed version</button>` immediately beside the Ghost host and wires it to `slowed-requested`. The Ghost supplies the one sentence and one action text; the app supplies the operable control (R8.2, R11.2, R13.1).

Lifecycle per card:

- Enter `held/awaiting`: mount/show the Ghost host and call `present` exactly once with `This GIF flashes too fast. Want a slowed version?` and `View slowed version`.
- Enter `held/checking-slowed`: keep the Placeholder and disable the button.
- Enter `held/slowed`: hide/destroy the Ghost because no decision is pending, keep the original hidden, show the slowed `img`, and render the Rate_Note.
- Enter `held/unavailable`: no reader decision exists, so the Ghost stays hidden; the card shows `A slowed version is unavailable for this GIF.` (R8.5). This is the no-offer branch of R8.2.
- Enter `held/unverified` or `held/error`: hide the Ghost and show the local failure message.
- When no over-limit card is awaiting a decision, no Ghost is visible (R11.3).

Ghost styling is limited to the documented `--strobe-ghost-*` custom properties and `::part(container)`, `::part(sentence)`, `::part(action)`. The app never reaches into the shadow root.

### Slowed-version re-check and Rate_Note

The `slowedVersion` returned by `checkMedia` is pre-verified by the core, but its report is not returned. The app therefore treats it as a new local check:

1. On `View slowed version`, call `checkMedia(slowedVersion)` on the same tab. This is a `MediaChecker` job, not a network call.
2. Only if `isWithinFlashLimits(recheck.report)` is true, transition to `held/slowed` and display the slowed Blob.
3. `logic/rateNote.ts` formats the exact note from the two measured reports:

```ts
export function formatRateNote(
  source: MeterReport,
  slowed: MeterReport,
): string {
  return `Slowed from ${source.maxGeneralPerSecond} to ${slowed.maxGeneralPerSecond} flashes per second`;
}
```

`source` is the original `MediaCheckResult.report`; `slowed` is the re-check report. No number is hard-coded. If the re-check is over limits or rejects, the original stays hidden and the card shows the local failure message.

### Display name and storage

`displayName.ts` owns the only persisted value:

```ts
export function normaliseDisplayName(raw: string): string | null;
export function loadDisplayName(storage: Storage, config: BansheeStrobeConfig): string | null;
export function saveDisplayName(storage: Storage, name: string, config: BansheeStrobeConfig): void;
```

- `normaliseDisplayName` trims and returns `null` for empty/whitespace-only input.
- On boot, a stored non-empty name skips the name screen. Otherwise `nameEntry.ts` asks for one and keeps posting disabled until a valid name is submitted.
- `saveDisplayName` writes only `config.displayNameStorageKey`. No Message, Blob, report, or setting is written to localStorage, sessionStorage, or IndexedDB. Storage exceptions are caught; the app continues with the in-memory name and a local notice that the name could not be remembered.

### Screens, accessibility, and style

`main.ts` mounts `nameEntry` or `room` into `#app` and tears down the previous screen. `room.ts` owns the message list, text composer, picker, drop target, sample buttons, and one `aria-live="polite"` status region.

- Every action is a native `button` or labelled `input`; the picker is keyboard reachable, so drag-and-drop is never required. `Enter`/`Space` activation comes from native semantics.
- Every control has an accessible name and a `:focus-visible` outline. The live region announces local validation/decode errors and newly arrived Messages (`{sender}: {text}` or `{sender} shared a GIF`).
- One visually primary action per screen: `Join the party` on name entry, `Send` in the composer. Sample buttons and `View slowed version` use secondary styling.
- Palette tokens are `--night: #05070f`, `--candle: #f0a832`, `--ghost: #f5ead6`. Body text is at least 16 px with line-height at least 1.5 and high contrast. Warm accents are amber/orange only; there are no large saturated-red surfaces.
- The Placeholder is static in both motion modes. The only ambient motion is a subtle transform/opacity fog drift, and `@media (prefers-reduced-motion: reduce)` sets `animation: none` (static, not slower). GIF `img` elements are user content and are not restyled into a different animation.

## Error Handling

- **Invalid config**: `main.ts` validates `strobeConfig` at bootstrap (non-empty checked kinds, positive size limit, non-empty Ghost strings). Invalid config renders a visible fatal message and does not open the room.
- **Storage unavailable**: load/save catches exceptions. Posting continues with an in-memory Display_Name; a local notice says the name will not be remembered. No fallback key is written.
- **BroadcastChannel unavailable**: the room runs locally and announces that live sync is unavailable. A failed `post` is caught, the local Message remains, and a local notice says other tabs did not receive it.
- **Malformed wire data**: `parseEnvelope` rejects unknown protocol/version, wrong field types, empty sender/text, and non-Blob GIF bytes. Rejected envelopes are ignored and never displayed.
- **Rejected intake**: wrong type or oversized files produce the exact local messages above; the Message list and channel are untouched.
- **Source check failure**: `checkMedia` rejection (decode failure, unsupported type, slowdown failure) moves the GIF to `error` with a local decode/check message. The Placeholder remains and no `img` is created. Error classes are not imported from core internals.
- **No Slowed_Version**: over-limit result without `slowedVersion` moves to `held/unavailable`; the Placeholder stays and the local unavailable message is shown. The original never displays.
- **Slowed re-check failure**: over-limit re-check moves to `held/unverified`; rejection moves to `held/error`. Both keep the original hidden and show a local message.
- **Ghost construction failure**: if `new Ghost(...)` throws (for example, no usable DOM), the card renders the same sentence and action as local text and keeps the app-owned button. Measurement and holding are unaffected.
- **Object URLs**: creation is guarded; URLs are revoked on teardown and `pagehide`. Revocation never triggers a state transition.

## Testing Strategy

### Dual approach

- **Unit/example tests** pin exact config values, error wording, the Rate_Note template, object-URL lifecycle, native control semantics, and representative screen states.
- **Property tests** cover the universal rules: name handling, live-tab delivery, text submission, GIF validation, sample classification, check-before-display, over-limit holding, slowed re-check/rate reporting, Ghost visibility, config consumption, style/control audits, and traceability.
- Property tests use fast-check with `numRuns: 100`, a 30-second timeout, and a fixed seed when a failure must be reproducible. Each property test name includes its `BC-Rn-PT1` id and a comment tag `Feature: banshee-chat, Property {number}: {property_text}`.

### Test seams and doubles

- `MediaChecker` is injected. State-machine and screen tests use a controllable fake that resolves or rejects with generated `MediaCheckResult` values, so "no `img` before resolution" and "original never displayed" are asserted directly. The production wiring passes the public `checkMedia`.
- `roomSync.property.test.ts` uses an in-memory hub that mimics `BroadcastChannel` (no self-delivery, structured-clone-like copies). It models several Live_Tabs, records every envelope, and verifies that no history-request or replay message exists.
- Storage is an in-memory `Storage` fake. The name tests enumerate every write and assert that only the configured Display_Name key is touched.
- DOM tests use `// @vitest-environment happy-dom`; logic tests stay in the default `node` environment. `vite.config.ts` keeps `fileParallelism: false` like Nightfall so CPU-bound checks stay inside their budgets.
- `sampleGifs.property.test.ts` calls the real `checkMedia` on generated samples. In Node the core uses its bundled fallback decoder, which needs no canvas, so the over-limit/calm classifications are genuine measurements. Samples stay small (32x18) so 100 runs remain within the 30-second budget.
- `traceability.test.ts` audits `src/` for imports (`strobe-guard` root or relative only), `node:` imports, network APIs, and canvas drawing tokens; audits `src/` and `tests/` for network calls; verifies every requirement id appears in a named test; and verifies every `BC-Rn-PT1` property test uses `numRuns: 100` and `timeout: 30_000`.

### Requirement-to-test map

| Property_Test | Focus |
| --- | --- |
| `BC-R1-PT1` | Package/config boundary, Public_API imports, no canvas/network in app source |
| `BC-R2-PT1` | First-open, stored-name, blank-name flows; only Display_Name persisted |
| `BC-R3-PT1` | Multi-tab live delivery, empty new tabs, no history messages |
| `BC-R4-PT1` | Generated text submissions, sender labels, empty input, text-only rendering |
| `BC-R5-PT1` | Generated types/sizes around 10 MiB, exact errors, no rejected broadcast |
| `BC-R6-PT1` | Repeated gifenc generation, real measured classifications, shared post path |
| `BC-R7-PT1` | Sending/receiving models: no `img` before check, pass shows original, decode error hides |
| `BC-R8-PT1` | Over-limit Placeholder, exact Ghost sentence/action, no full-speed original anywhere |
| `BC-R9-PT1` | Re-check call, Within_Flash_Limits gate, measured Rate_Note, original stays hidden |
| `BC-R10-PT1` | Exported config values and validation/hold/Ghost consumers |
| `BC-R11-PT1` | Ghost visibility transitions and exactly one sentence/action per appearance |
| `BC-R12-PT1` | Palette, 16 px/1.5 type, no large red, reduced-motion and static Placeholder |
| `BC-R13-PT1` | Accessible names, visible focus, keyboard activation, live-region announcements |
| `BC-R14-PT1` | Traceability, required property coverage, local-only execution |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT is appropriate here: the Display_Name model, room/channel model, intake validator, sample generator, per-GIF state machine, Ghost controller, and source/style audits are deterministic logic with large input spaces. Package/config wiring, the single-room shell, the picker alternative, and the Vitest setup use example or smoke checks. Every property test uses fast-check with `numRuns: 100`, a 30-second timeout, and a fixed seed when a failure must be reproducible.

Reflection was applied before writing this section. R1.1/R1.2/R1.6/R1.8 are package/layout smoke checks and do not need separate properties; R1.3/R1.4/R1.5/R1.7/R1.9 share one boundary property. R2.1-R2.5 share one name/storage property. R3.2-R3.5 share one live-room property, with R3.1/R3.6 as examples. R4.1-R4.4 share one text-messaging property. R5.2-R5.5 share one intake property, with R5.1 as an example. R6.2-R6.6 share one sample-generation property, with R6.1 as an example. R7.1-R7.6 share one check-before-display property. R8.1-R8.5 share one over-limit hold property, while R11.2-R11.4 are a separate Ghost-guidance property: R8 owns the exact offer and original-suppression, and R11 owns visibility and call shape. R9.1-R9.6 share one slowed-version property. R10.3/R10.4 share one config-consumption property, with R10.1/R10.2 as examples. R12.1-R12.6 share one style property. R13.1-R13.5 share one controls property, including the keyboard-operable picker path. R14.2-R14.4 share one traceability property, with R14.1 as a smoke check. R7, R8, and R9 deliberately reuse the same state-machine model and generators, but each asserts a distinct phase of the lifecycle.

### Property 1: Banshee Chat stays inside the public package, browser, and subfolder boundary

For any app source file, its import specifiers SHALL resolve only to the `strobe-guard` package root or to app-local modules, with no internal package path, no Node-only API, and no network API; the app SHALL contain no canvas drawing call and SHALL present GIFs only through `img` elements. For any generated static-host subfolder path and any built asset URL, resolving that URL against the subfolder SHALL keep the asset beneath the subfolder. The workspace manifest, TypeScript config, Vite config, and directory layout SHALL also satisfy the package/build invariants.

**Validates: Requirements 1.3, 1.4, 1.5, 1.7, 1.9**

### Property 2: Display name flow stores and uses only a valid trimmed name

For any stored-name state and any submitted name string, booting SHALL ask for a Display_Name exactly when no valid stored name exists; a submission with non-whitespace characters SHALL store the trimmed value under the configured key and use it as sender; a whitespace-only submission SHALL leave posting disabled and write nothing; and for any sequence of posted text or GIF messages, localStorage, sessionStorage, and IndexedDB SHALL contain only the Display_Name key.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**

### Property 3: The room delivers new messages to live tabs only and never replays history

For any number of Live_Tabs and any sequence of posted messages, each posted message SHALL appear exactly once in the sending tab and in every other Live_Tab, in arrival order, and in no other storage. A newly opened Live_Tab SHALL start with an empty Message list and SHALL emit no envelope on open. Every envelope recorded on the Broadcast_Channel SHALL be a new-message envelope; no history-request, history-response, join, or replay message SHALL exist.

**Validates: Requirements 3.2, 3.3, 3.4, 3.5**

### Property 4: Text submission is exact, live, and text-only

For any sender name and any submitted string, a non-whitespace submission SHALL append one Text_Message carrying that sender and exact text to the sender and every other Live_Tab, while a whitespace-only submission SHALL leave every Message list unchanged and broadcast nothing. For any received Text_Message, including strings containing markup, the rendered card SHALL contain the sender and the exact text as text content with no child markup elements.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 5: GIF intake accepts only configured GIFs within the size limit and rejects without side effects

For any intake origin (picker, drop, sample, or received) and any candidate type and byte size, validation SHALL accept exactly the candidates whose normalised type is `image/gif` and whose size is at most the configured limit, SHALL reject other types with the local "only GIF" message and oversized GIFs with the local 10 MB message, and SHALL leave the Message list and Broadcast_Channel unchanged for every rejected candidate. A candidate exactly at 10 MiB SHALL be accepted.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5**

### Property 6: Both samples are generated locally and measure into their required classes

For any generated sample variant, activating a sample action SHALL produce a non-empty `image/gif` Blob locally with gifenc and no network call; the Calm_Sample SHALL produce a Media_Check_Result that is Within_Flash_Limits; the Over_Limit_Sample SHALL produce a Media_Check_Result that is not Within_Flash_Limits; and each sample SHALL enter the same pending/check/Placeholder/display path as an uploaded GIF.

**Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6**

### Property 7: No GIF pixels display in any tab before that tab's own check resolves

For any posted GIF and any sending/receiving tab, the GIF SHALL remain in `pending` or `checking` with a Placeholder and no `img` element until that tab's own Media_Check resolves. A Within_Flash_Limits result SHALL display the original GIF through an `img` element at original speed, and a rejected check SHALL leave the GIF hidden behind a Placeholder with a local decode error. No check SHALL transmit bytes to a server.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**

### Property 8: Over-limit GIFs are held everywhere and never play at full speed

For any over-limit Media_Check_Result in any tab, that tab SHALL show a Placeholder and SHALL never place the original GIF in an `img` element, including after any later decision. Each tab's Placeholder, Ghost guidance, and offer SHALL derive from that tab's own result. An over-limit result carrying a Slowed_Version SHALL present the Ghost exactly once with `This GIF flashes too fast. Want a slowed version?` and `View slowed version`; an over-limit result without a Slowed_Version SHALL keep the Placeholder and show the local unavailable message.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**

### Property 9: Slowed playback is re-checked, gated, and reported from measured values

For any over-limit result with a Slowed_Version, activating `View slowed version` SHALL call `checkMedia(slowedVersion)` on that tab with the exact Blob. The Slowed_Version SHALL be displayed through an `img` element if and only if the re-check report is Within_Flash_Limits. When displayed, the Rate_Note SHALL equal `Slowed from X to Y flashes per second` with X from the source report and Y from the re-check report, so different measured reports produce different notes. A failing or rejecting re-check SHALL keep the Placeholder and a local failure message, and the original over-limit GIF SHALL never be displayed, before or after the decision.

**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6**

### Property 10: Media policy is read from Strobe_Config wherever it is used

For any Strobe_Config value, the intake validator SHALL derive accepted media types and the size limit from that config, and the over-limit path SHALL derive hold/offer behavior and Ghost wording from that config, so changing the config changes behavior without editing screens. Media-policy values (checked kinds, MIME mapping, size limit, failure action, Ghost wording) SHALL have `strobe.config.ts` as their single source rather than duplicated literals in screen or logic modules.

**Validates: Requirements 10.3, 10.4**

### Property 11: The Ghost appears only for a pending decision, with one sentence and one action

For any sequence of GIF states, the Ghost SHALL be visible exactly while an over-limit GIF awaits a reader decision and hidden when no such decision is pending. Each appearance SHALL call `Ghost.present` exactly once with exactly one non-empty sentence and one non-empty action, using the configured over-limit wording. Ghost styling SHALL use only the documented CSS custom properties and `::part` hooks.

**Validates: Requirements 11.2, 11.3, 11.4**

### Property 12: Screens stay blue-black, readable, red-free, and calm in both motion modes

For any generated screen state and stylesheet, surfaces, accents, and text SHALL use the blue-black/candle-amber/ghost-white palette; body text SHALL be at least 16 px with line-height at least 1.5 and high contrast; no large saturated-red surface SHALL exist; exactly one visually primary action SHALL be present; every nonessential animation SHALL be replaced by a static state under `prefers-reduced-motion: reduce`; and the Placeholder and Ghost SHALL have no flashing or pulsing animation in either motion mode.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**

### Property 13: Every control has an accessible name, visible focus, and keyboard/pointer activation

For any interactive control in any screen state, the control SHALL expose a non-empty accessible name, a visible focus indicator, and equivalent keyboard (Tab/Shift+Tab plus Enter/Space) and pointer activation. Validation errors, decode errors, and newly arrived Messages SHALL be announced through an `aria-live` region, and the GIF file picker SHALL provide a keyboard-operable path equivalent to drag-and-drop.

**Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5**

### Property 14: The suite is traceable, local-only, and keeps regressions

For every requirement R1 through R14 and every `BC-Rn-PT1` id, the Test_Suite SHALL contain a named test; every property test SHALL use shared fast-check arbitraries, `numRuns: 100`, and a 30-second timeout; app source SHALL contain no non-public core import, canvas drawing path, or network call; no test or app path SHALL upload GIF bytes or require a network service; and every retained shrunk counterexample SHALL have a named regression test containing its seed and requirement id.

**Validates: Requirements 14.2, 14.3, 14.4**