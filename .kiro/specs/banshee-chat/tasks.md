# Implementation Plan: Banshee Chat

## Overview

Build `apps/banshee-chat` as a thin browser app over the published `strobe-guard` core, in five increments: a buildable app skeleton and workspace registration, then live text messaging, then GIF intake and local samples, then the check-before-display / hold / slowed-version media flow, then config consolidation, spooky calm styling and accessibility, and finally traceability and full verification. TypeScript is the implementation language throughout.

Hard boundaries for every task:

- Write only inside `apps/banshee-chat`. Do not modify `packages/`, `apps/nightfall`, `pnpm-workspace.yaml`, the root `package.json`, or any other root file. `pnpm-workspace.yaml` already globs `apps/*`, so the only permitted workspace-level change is the new `apps/banshee-chat` importer in `pnpm-lock.yaml` produced by a normal `pnpm install`.
- Import only `checkMedia`, `Ghost`, and their exported types from the `strobe-guard` package root. No internal package paths, no `node:` imports, no network APIs, and no canvas drawing of any kind. GIFs are presented with `img` elements and object URLs only.
- Another session is editing `packages/strobe-guard` and building `apps/nightfall` concurrently. If a core export is temporarily mid-change, keep the app on the published Public_API and raise it with the user; never patch the core from this plan.

Property tests use fast-check with shared arbitraries from `tests/arbitraries.ts`, `numRuns: 100`, a 30-second timeout, and a fixed seed when a regression must be reproducible. Each property test name carries its `BC-Rn-PT1` id and a `Feature: banshee-chat, Property {number}: {property_text}` comment tag. DOM tests opt into `// @vitest-environment happy-dom`; logic tests stay in the default Node environment.

## Tasks

- [x] 1. Create the buildable app skeleton and register the workspace package
  - [x] 1.1 Create `apps/banshee-chat/package.json`: name `banshee-chat`, private, `type: module`, scripts `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `typecheck` (`tsc --noEmit`); dependency `strobe-guard` as `workspace:*`; pinned devDependencies matching the workspace (`fast-check` 4.11.0, `gifenc` 1.0.3, `happy-dom` 20.0.11, `typescript` 7.0.2, `vite` 8.4.1, `vitest` 5.1.2). Run `pnpm install` from the repo root so `pnpm-lock.yaml` gains the `apps/banshee-chat` importer. This lockfile importer is the only change allowed outside `apps/banshee-chat`.
    - Verify: `pnpm --filter banshee-chat typecheck` resolves the workspace and the lockfile diff contains only the new importer.
    - _Requirements: 1.1, 1.2_
  - [x] 1.2 Create `apps/banshee-chat/tsconfig.json` extending `../../tsconfig.base.json` (include `src`, `tests`, `strobe.config.ts`, `vite.config.ts`), `apps/banshee-chat/vite.config.ts` with `base: './'`, Vitest `environment: 'node'`, `include: ['tests/**/*.test.ts']`, and `fileParallelism: false`, and `apps/banshee-chat/index.html` hosting `#app` with a `./src/main.ts` module script.
    - Verify: `pnpm --filter banshee-chat build` emits asset URLs relative to `index.html`.
    - _Requirements: 1.6, 1.7, 1.8_
  - [x] 1.3 Create `apps/banshee-chat/strobe.config.ts` with the design's `BansheeStrobeConfig`: `media.checkedKinds: ['gif']`, `mimeByKind: { gif: 'image/gif' }`, `sizeLimitBytes: 10 * 1024 * 1024`, `sizeLimitLabel: '10 MB'`, `failureAction: { kind: 'hold-and-offer-slowed', holdBehindPlaceholder: true, offerSlowedVersion: true }`, the exact Ghost sentence `This GIF flashes too fast. Want a slowed version?` and action `View slowed version`, `channelName: 'banshee-chat:party-room:v1'`, and `displayNameStorageKey: 'banshee-chat:displayName'`.
    - Verify: the module type-checks under `tsc --noEmit` and exports one frozen-by-convention config value.
    - _Requirements: 10.1, 10.2_
  - [x] 1.4 Create `apps/banshee-chat/src/main.ts` as the browser bootstrap: validate `strobeConfig` at startup (non-empty checked kinds, positive size limit, non-empty Ghost strings), render a visible fatal message and stop on invalid config, otherwise mount a minimal Party_Room shell into `#app`. Leave named mount points for the name gate and room screens added in Tasks 2 and 3. No canvas, no network.
    - Verify: `pnpm --filter banshee-chat build` succeeds and the app boots to the shell in a browser.
    - _Requirements: 1.5, 1.8, 1.9_
  - [ ]* 1.5 Create the shared test scaffolding: `tests/arbitraries.ts` (display names, text submissions, GIF type/size candidates around 10 MiB, meter reports and `MediaCheckResult` values, GIF display states, multi-tab message sequences), `tests/helpers.ts` (controllable fake `MediaChecker`, in-memory BroadcastChannel hub with no self-delivery and structured-clone-like copies, in-memory `Storage` fake, small GIF fixtures), and `tests/smoke.test.ts` proving the Vitest setup runs from `apps/banshee-chat/tests`.
    - Verify: `pnpm --filter banshee-chat test` runs the smoke test in the Node environment.
    - _Requirements: 14.1, 14.3_

- [x] 2. Implement the Display_Name gate and name-only storage
  - [x] 2.1 Create `src/logic/displayName.ts` with `normaliseDisplayName` (trim, `null` for whitespace-only), `loadDisplayName`, and `saveDisplayName` against an injected `Storage` and `strobeConfig.displayNameStorageKey`. Catch storage exceptions so the app can continue with an in-memory name and a local notice. Write no other key and never touch sessionStorage or IndexedDB.
    - Verify: unit-level checks of trim/blank/stored-name behaviour pass.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_
  - [ ] 2.2 Create `src/screens/nameEntry.ts`: a native labelled form with the single primary action `Join the party`, a local prompt when the submitted name is blank, and posting kept disabled until a valid name exists. Wire `src/main.ts` to show `nameEntry` when no stored name exists and to skip it when a stored non-empty name loads.
    - Verify: first open asks for a name; a stored name skips the screen; blank submission keeps posting disabled.
    - _Requirements: 2.1, 2.2, 2.3, 2.4_
  - [ ]* 2.3 Create `tests/displayName.property.test.ts` with `BC-R2-PT1`.
    - **Property 2: Display name flow stores and uses only a valid trimmed name**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5**
    - Generate stored-name states and submitted names; assert the gate opens exactly when no valid stored name exists, non-whitespace submissions store the trimmed value under the configured key, whitespace-only submissions write nothing and keep posting disabled, and after arbitrary text/GIF posting sequences localStorage, sessionStorage, and IndexedDB contain only the Display_Name key. Use the in-memory `Storage` fake and enumerate every write.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 3. Implement Party_Room messaging over BroadcastChannel
  - [x] 3.1 Create `src/logic/messages.ts` with the `Message`, `GifAttachment`, `WireMessage`, and `Envelope` types from the design, message ids from `crypto.randomUUID()` with a per-tab counter fallback, and a strict `parseEnvelope(value: unknown)` that validates the `banshee-chat` protocol tag, version `1`, non-empty sender, finite timestamp, non-empty text, and a `Blob` for GIF bytes. Malformed or unknown envelopes are ignored. GIF bytes ride as a `Blob` inside the structured-cloned envelope; there is no upload path.
    - Verify: representative valid envelopes parse; wrong protocol/version, empty sender/text, and non-Blob GIF bytes are rejected.
    - _Requirements: 3.1, 3.2, 3.5, 4.1, 4.2_
  - [ ] 3.2 Create `src/logic/channel.ts`: one `BroadcastChannel(strobeConfig.channelName)` per Live_Tab, `post(message)` sending exactly one new-message `Envelope`, and no `hello`, `join`, `history-request`, `history-response`, acknowledgement, or replay message of any kind. Receivers append in arrival order and never sort by `sentAtMs`. Close the channel on `pagehide`. If `BroadcastChannel` is unavailable or construction throws, keep the room working in single-tab mode and announce that live sync is unavailable; a failed `post` keeps the local message and shows a local notice.
    - Verify: the channel emits only new-message envelopes; construction failure leaves a usable local room.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_
  - [ ] 3.3 Create `src/screens/room.ts` with the in-memory message list, text composer, and one `aria-live="polite"` status region. Non-empty text appends a Text_Message locally and broadcasts it; whitespace-only text leaves the list unchanged and broadcasts nothing. Render sender and text with `textContent` only, never markup. Announce newly arrived messages (`{sender}: {text}`). Wire `src/main.ts` to mount the room once a Display_Name exists.
    - Verify: two tabs exchange text live; a newly opened tab starts empty; markup strings render as text.
    - _Requirements: 3.3, 3.4, 4.1, 4.2, 4.3, 4.4, 13.4_
  - [ ]* 3.4 Create `tests/roomSync.property.test.ts` with `BC-R3-PT1`, using the in-memory room hub.
    - **Property 3: The room delivers new messages to live tabs only and never replays history**
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5**
    - Model several Live_Tabs and arbitrary posted-message sequences; assert each message appears exactly once in the sender and every other live tab in arrival order, a newly opened tab starts empty and emits no envelope on open, and every recorded envelope is a new-message envelope with no history/join/replay traffic.
    - _Requirements: 3.2, 3.3, 3.4, 3.5_
  - [ ]* 3.5 Create `tests/textMessaging.property.test.ts` with `BC-R4-PT1`.
    - **Property 4: Text submission is exact, live, and text-only**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
    - Generate sender names and submitted strings including markup; assert non-whitespace submissions append one Text_Message with the exact sender and text in every live tab, whitespace-only submissions change nothing and broadcast nothing, and rendered cards contain the exact text as text content with no child markup elements.
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

- [ ] 4. Checkpoint - verify skeleton and messaging
  - Run `pnpm --filter banshee-chat typecheck`, `build`, and `test`. All current tests pass. Confirm no file outside `apps/banshee-chat` changed except the `pnpm-lock.yaml` importer. Ask the user if questions arise.

- [x] 5. Implement the GIF intake pipeline
  - [ ] 5.1 Create `src/logic/gifIntake.ts` with `validateGif(candidate, config)` deriving the accepted MIME set from `strobeConfig.media.checkedKinds`/`mimeByKind` and the limit from `sizeLimitBytes`/`sizeLimitLabel`. Normalise the type (strip parameters, lower-case) and reject anything not `image/gif` with `Only GIF is supported.`; reject `size > sizeLimitBytes` with `GIFs must be 10 MB or smaller.`; accept a candidate exactly at 10 MiB. Validation runs before a Message exists, so rejected files never reach the list or the channel.
    - Verify: boundary sizes (limit − 1, limit, limit + 1) and parameterised/empty types classify correctly.
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 10.3, 10.4_
  - [ ] 5.2 Extend `src/screens/room.ts` with the GIF file picker (`<input type="file">` whose `accept` string is derived from config), a drag-and-drop target that prevents default drag/drop behaviour and reads `DataTransfer.files`, and one shared `postGif(blob, origin)` path for picker, drop, samples, and received GIFs. Rejected files show the local error in the room's `aria-live` region and leave the message list and channel untouched. The picker is the keyboard-operable alternative to dragging.
    - Verify: picker and drop feed the same path; rejected files produce no Message and no envelope.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 13.3_
  - [ ]* 5.3 Create `tests/gifIntake.property.test.ts` with `BC-R5-PT1`.
    - **Property 5: GIF intake accepts only configured GIFs within the size limit and rejects without side effects**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5**
    - Generate intake origins (picker, drop, sample, received) with arbitrary types and byte sizes around the limit; assert acceptance exactly for normalised `image/gif` at or under the configured limit, the exact local error wording for type and size rejections, acceptance at exactly 10 MiB, and no Message-list or BroadcastChannel change for any rejected candidate.
    - _Requirements: 5.2, 5.3, 5.4, 5.5_

- [x] 6. Generate the two sample GIFs locally with gifenc
  - [ ] 6.1 Create `src/gifenc.d.ts` with the minimal local types for the untyped gifenc package (`GIFEncoder`, `writeFrame`, `finish`, `bytes`, frame options), and `src/logic/sampleGifs.ts` generating both samples deterministically at activation time with no `Math.random`: Calm_Sample (32x18, two full-screen frames alternating `#05070f`/`#070a14`, 600 ms delay, loop forever) and Over_Limit_Sample (32x18, twelve full-screen frames alternating `#05070f`/`#f5ead6` every 100 ms, loop forever). The twelve-frame over-limit sample produces five general flashes in the worst rolling one-second window; do not reduce it to eight frames, which reaches only three and would pass. Frames are raw index/palette data, never canvas. Copy the encoded bytes into a plain `ArrayBuffer` before `new Blob([buffer], { type: 'image/gif' })`.
    - Verify: repeated generation is byte-identical and produces a non-empty `image/gif` Blob.
    - _Requirements: 6.2, 6.3_
  - [ ] 6.2 Extend `src/screens/room.ts` with the two sample actions labelled as the Over_Limit_Sample and the Calm_Sample. Activation generates the sample at that moment and posts it through the same validator and `postGif` path with origins `sample-over-limit` and `sample-calm`, so samples cannot bypass type, size, or check-before-display rules. No downloaded asset and no network request.
    - Verify: both buttons post through the shared path and appear as ordinary GIF messages.
    - _Requirements: 6.1, 6.2, 6.3, 6.6_
  - [-]* 6.3 Create `tests/sampleGifs.property.test.ts` with `BC-R6-PT1`, calling the real `checkMedia` on generated samples under Vitest (the core's bundled fallback decoder runs in Node without a canvas).
    - **Property 6: Both samples are generated locally and measure into their required classes**
    - **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6**
    - Generate both variants repeatedly; assert a non-empty local `image/gif` Blob with no network call, a Within_Flash_Limits report for the Calm_Sample, a not-Within_Flash_Limits report for the Over_Limit_Sample, and entry into the same pending/check/Placeholder/display path as an uploaded GIF. Keep samples at 32x18 so 100 runs stay inside the 30-second budget.
    - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.6_

- [x] 7. Implement the per-GIF check-before-display state machine and serial check queue
  - [ ] 7.1 Create `src/logic/reports.ts` mirroring the published pass rule exactly as `isWithinFlashLimits(report) = (maxGeneralPerSecond <= 3 && maxRedPerSecond <= 3) || !areaExceeded` (the core keeps `withinLimits` internal, so it is not imported), and `src/logic/mediaCheck.ts` with the injectable `MediaChecker` interface, `createMediaChecker(checkMediaImpl)`, and a per-tab serial queue (`queue = queue.then(job, job)`) that runs one `checkMedia` at a time and dispatches results by Message id. Production passes the public `checkMedia`; tests inject the controllable fake.
    - Verify: boundary reports (3/3 pass, 4 general fail, area exception pass) classify correctly and queued jobs never overlap.
    - _Requirements: 7.1, 7.2, 7.5_
  - [ ] 7.2 Create `src/logic/gifPlayback.ts` as the pure per-GIF reducer with the design's states: `pending`, `checking`, `shown`, `error`, and `held` with phases `awaiting`, `checking-slowed`, `slowed`, `unavailable`, `unverified`, `error`. Implement every transition in the design table: pass to `shown`, over-limit with/without `slowedVersion` to `held/awaiting` or `held/unavailable`, rejection to `error`, `slowed-requested` to `checking-slowed`, re-check pass to `slowed`, re-check over-limit to `unverified`, re-check rejection to `held/error`. Ignore late or unrelated actions, and ignore repeated `slowed-requested` while `checking-slowed`. No state exposes the source Blob to an `img` unless the source passed.
    - Verify: the transition table is exhaustive and invalid transitions leave state unchanged.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.6, 8.1, 9.2, 9.5_
  - [ ] 7.3 Create `src/screens/messageItem.ts` and wire it into `src/screens/room.ts`: `pending`, `checking`, `error`, and all non-`slowed` held phases render a static Placeholder with no `img` at all (no hidden preloading of the original). `shown` sets `img.src` to a lazily created object URL for the original passing Blob only; `held/slowed` uses an object URL for the slowed Blob only. Cache object URLs by Message id and revoke on replacement, message removal, screen teardown, and `pagehide`. Use `alt` text `GIF from {sender}` plus the file name when available. Each tab runs its own check on its own Blob before any display.
    - Verify: with a controllable checker, no `img` exists before resolution; a passing GIF displays at original speed; object URLs are revoked on teardown.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.4, 9.6_
  - [ ]* 7.4 Create `tests/checkBeforeDisplay.property.test.ts` with `BC-R7-PT1`, reusing the state-machine model and the fake `MediaChecker` for sending and receiving tabs.
    - **Property 7: No GIF pixels display in any tab before that tab's own check resolves**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**
    - Generate posted GIFs and sending/receiving tab models; assert `pending`/`checking` always shows a Placeholder with no `img` until that tab's own check resolves, a Within_Flash_Limits result displays the original through `img` at original speed, a rejected check keeps the GIF hidden with a local decode error, and no check transmits bytes to a server.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6_

- [x] 8. Implement the over-limit hold and one-sentence Ghost guidance
  - [ ] 8.1 Create `src/screens/ghostGuide.ts` owning one `Ghost` per over-limit Message card via the public constructor and `Ghost.present(sentence, action)` only, called exactly once on entry to `held/awaiting` with `strobeConfig.ghost.overLimitSentence` and `strobeConfig.ghost.overLimitAction`. Because the core renders the action as a non-interactive `<div part="action">`, render the app's own native `<button>View slowed version</button>` beside the Ghost host and wire it to `slowed-requested`. Style only through `--strobe-ghost-*` custom properties and `::part(container)`, `::part(sentence)`, `::part(action)`. If `new Ghost(...)` throws, fall back to the same sentence/action as local text while keeping the app-owned button.
    - Verify: entering `held/awaiting` mounts one Ghost and one working native button; no shadow-root access occurs.
    - _Requirements: 8.2, 11.1, 11.2, 11.4, 13.1, 13.5_
  - [ ] 8.2 Extend `src/screens/messageItem.ts` with the held phases: `awaiting` shows Placeholder + Ghost + the real action button; `checking-slowed` keeps the Placeholder and disables the button; `unavailable` (over-limit result with no `slowedVersion`) keeps the Placeholder, shows `A slowed version is unavailable for this GIF.`, and keeps the Ghost hidden; `unverified` and `error` hide the Ghost and show the local failure message; `slowed` hides/destroys the Ghost. The original over-limit Blob is never turned into an object URL or placed in an `img`, before or after any decision, and each tab's Placeholder, Ghost, and offer derive from that tab's own `MediaCheckResult`.
    - Verify: no over-limit state exposes the original Blob to any `img`; the Ghost appears only while a decision is pending.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 11.3_
  - [ ]* 8.3 Create `tests/overLimitHold.property.test.ts` with `BC-R8-PT1`.
    - **Property 8: Over-limit GIFs are held everywhere and never play at full speed**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**
    - Generate over-limit results in sending and receiving tabs; assert a Placeholder and no original `img` in every tab including after later decisions, per-tab derivation from each tab's own result, exactly one Ghost presentation with `This GIF flashes too fast. Want a slowed version?` and `View slowed version` when a Slowed_Version exists, and the local unavailable message with no Ghost offer when it does not.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5_
  - [ ]* 8.4 Create `tests/ghostGuidance.property.test.ts` with `BC-R11-PT1`.
    - **Property 11: The Ghost appears only for a pending decision, with one sentence and one action**
    - **Validates: Requirements 11.2, 11.3, 11.4**
    - Generate sequences of GIF states; assert the Ghost is visible exactly while an over-limit GIF awaits a reader decision and hidden otherwise, each appearance calls `present` exactly once with one non-empty sentence and one non-empty action using the configured wording, and Ghost styling uses only documented custom properties and `::part` hooks.
    - _Requirements: 11.2, 11.3, 11.4_

- [x] 9. Implement the slowed-version re-check and measured Rate_Note
  - [ ] 9.1 Create `src/logic/rateNote.ts` with `formatRateNote(source, slowed)` returning exactly `Slowed from X to Y flashes per second` from the two measured `maxGeneralPerSecond` values, and wire the `View slowed version` flow through `src/screens/messageItem.ts` and the room controller: on activation, enqueue `checkMedia(slowedVersion)` with the exact Slowed_Version Blob on the same tab, display the slowed Blob through `img` only when `isWithinFlashLimits(recheck.report)` holds, then render the Rate_Note with X from the source `MediaCheckResult.report` and Y from the re-check report. An over-limit re-check moves to `held/unverified` with a "could not be verified" message; a rejecting re-check moves to `held/error` with a local error. No number is hard-coded and the original over-limit GIF stays undisplayed after the slowed version is shown.
    - Verify: different measured reports produce different notes; failing and rejecting re-checks keep the Placeholder and never reveal the original.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_
  - [ ]* 9.2 Create `tests/slowedVersion.property.test.ts` with `BC-R9-PT1`.
    - **Property 9: Slowed playback is re-checked, gated, and reported from measured values**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5, 9.6**
    - Generate over-limit results carrying a Slowed_Version; assert activation calls `checkMedia(slowedVersion)` with the exact Blob, the slowed GIF displays through `img` if and only if the re-check report is Within_Flash_Limits, the Rate_Note equals the exact template with X from the source report and Y from the re-check report (different reports yield different notes), failing/rejecting re-checks keep the Placeholder and a local failure message, and the original is never displayed before or after the decision.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6_

- [ ] 10. Checkpoint - verify the media flow
  - Run `pnpm --filter banshee-chat typecheck`, `build`, and `test`. All current tests pass, including the real-`checkMedia` sample classifications. Confirm the original over-limit GIF is never rendered in any test. Ask the user if questions arise.

- [x] 11. Make Strobe_Config the single source of media policy
  - [ ] 11.1 Audit and rewire every consumer so no media-policy literal is duplicated: `src/logic/gifIntake.ts` derives accepted types, size limit, and labels from `strobeConfig`; `src/screens/room.ts` derives the picker `accept` value from config; `src/screens/messageItem.ts` derives hold/offer behaviour from `failureAction` and the unavailable/offer branches from config; `src/screens/ghostGuide.ts` uses `ghost.overLimitSentence`/`overLimitAction`; the channel name and Display_Name storage key come from config. Changing the config must change behaviour without editing screens.
    - Verify: a source scan finds no duplicated `image/gif`, `10 MB`, hold/offer, or Ghost-wording literals outside `strobe.config.ts` (the `reports.ts` pass-rule mirror is the one documented exception).
    - _Requirements: 10.3, 10.4_
  - [ ]* 11.2 Create `tests/strobeConfig.property.test.ts` with `BC-R10-PT1`.
    - **Property 10: Media policy is read from Strobe_Config wherever it is used**
    - **Validates: Requirements 10.3, 10.4**
    - Assert the exported config values (checked kinds, MIME mapping, size limit/label, failure action, Ghost wording) and that intake, hold/offer, and Ghost consumers derive from that config, so mutating the config changes validation and over-limit behaviour without screen edits and media-policy values have `strobe.config.ts` as their single source.
    - _Requirements: 10.1, 10.2, 10.3, 10.4_

- [x] 12. Add the spooky calm style and accessible controls
  - [ ] 12.1 Create `src/styles/banshee.css`: palette tokens `--night: #05070f`, `--candle: #f0a832`, `--ghost: #f5ead6`; blue-black surfaces, candle-amber accents, ghost-white text; body text at least 16 px with line-height at least 1.5 and high contrast; no large saturated-red surface (amber/orange warmth only); one visually primary action per screen with secondary styling for sample buttons and `View slowed version`; a static Placeholder with no flashing or pulsing animation; the only ambient motion a subtle transform/opacity fog drift, replaced by `animation: none` (static, not slower) under `@media (prefers-reduced-motion: reduce)`; visible `:focus-visible` outlines; Ghost styling limited to `--strobe-ghost-*` custom properties and `::part(container)`, `::part(sentence)`, `::part(action)`. Import the stylesheet from `src/main.ts`.
    - Verify: the built app shows the calm palette, readable type, visible focus, and a static reduced-motion mode.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 11.4_
  - [ ] 12.2 Complete the accessibility wiring across `src/screens/nameEntry.ts`, `src/screens/room.ts`, and `src/screens/messageItem.ts`: every action is a native `button` or labelled `input` with an accessible name and Enter/Space activation; the GIF picker is keyboard reachable and equivalent to drag-and-drop; local validation errors, decode errors, and newly arrived Messages (`{sender}: {text}` / `{sender} shared a GIF`) are announced through the room's `aria-live` region; `Join the party` and `Send` are the only primary actions on their screens.
    - Verify: all controls are reachable and operable by keyboard alone and by pointer, with announcements for errors and arrivals.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5_
  - [ ]* 12.3 Create `tests/style.property.test.ts` with `BC-R12-PT1`.
    - **Property 12: Screens stay blue-black, readable, red-free, and calm in both motion modes**
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 12.6**
    - Audit generated screen states and the stylesheet: palette tokens are used, body text is at least 16 px with line-height at least 1.5 and high contrast, no large saturated-red surface exists, exactly one visually primary action is present, every nonessential animation is replaced by a static state under `prefers-reduced-motion: reduce`, and the Placeholder and Ghost have no flashing or pulsing animation in either motion mode.
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_
  - [ ]* 12.4 Create `tests/controls.property.test.ts` with `BC-R13-PT1`.
    - **Property 13: Every control has an accessible name, visible focus, and keyboard/pointer activation**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.4, 13.5**
    - Generate screen states and assert every interactive control exposes a non-empty accessible name, a visible focus indicator, and equivalent keyboard (Tab/Shift+Tab plus Enter/Space) and pointer activation; validation errors, decode errors, and newly arrived Messages are announced through an `aria-live` region; and the GIF file picker provides a keyboard-operable path equivalent to drag-and-drop.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5_

- [ ] 13. Add the traceability and boundary audit suite
  - [ ]* 13.1 Create `tests/traceability.test.ts` covering both `BC-R1-PT1` and `BC-R14-PT1`.
    - **Property 1: Banshee Chat stays inside the public package, browser, and subfolder boundary**
    - **Validates: Requirements 1.3, 1.4, 1.5, 1.7, 1.9**
    - Scan `src/` so every import specifier resolves only to the `strobe-guard` package root or app-local modules (no internal package path, no `node:` import); assert no `fetch`, `XMLHttpRequest`, `sendBeacon`, or WebSocket call in `src/` or `tests/`; assert no canvas token (`getContext`, `fillRect`, `drawImage`, `getImageData`, `putImageData`, and related) in `src/` and that GIFs render only through `img`; assert the manifest, TypeScript config, Vite `base: './'`, and directory layout invariants; and for generated static-host subfolder paths and built asset URLs, assert resolving each URL against the subfolder keeps the asset beneath it.
    - **Property 14: The suite is traceable, local-only, and keeps regressions**
    - **Validates: Requirements 14.2, 14.3, 14.4**
    - Assert every requirement R1-R14 and every `BC-Rn-PT1` id from the requirement-to-test map appears in a named test, every property test uses the shared arbitraries with `numRuns: 100` and `timeout: 30_000`, no test or app path uploads GIF bytes or requires a network service, and every retained shrunk counterexample has a named regression test containing its seed and requirement id.
    - _Requirements: 1.3, 1.4, 1.5, 1.7, 1.9, 14.1, 14.2, 14.3, 14.4_

- [ ] 14. Final checkpoint - verify the whole app
  - Run `pnpm --filter banshee-chat typecheck`, `pnpm --filter banshee-chat build`, and `pnpm --filter banshee-chat test`. All tests pass, including the 14 `BC-Rn-PT1` property tests. Confirm the production build is subfolder-relative and that the only changes outside `apps/banshee-chat` are the `pnpm-lock.yaml` importer; `packages/`, `apps/nightfall`, and all other root files are untouched. Ask the user if questions arise.

## Notes

- Sub-tasks marked `*` are test tasks and may be skipped for a faster MVP; all other sub-tasks are required.
- Property tests use shared fast-check arbitraries, `numRuns: 100`, `timeout: 30_000`, and a fixed seed when a failure must be reproducible. Keep the non-vacuous guards: a check-before-display property must prove the GIF actually reaches `shown`, and the sample property must assert real measured classifications rather than mocks.
- Requirement-to-test map: `BC-R1-PT1` package/public-API/no-canvas/no-network boundary (Property 1); `BC-R2-PT1` name and storage (2); `BC-R3-PT1` live-tab delivery (3); `BC-R4-PT1` text messaging (4); `BC-R5-PT1` GIF intake (5); `BC-R6-PT1` sample generation and classification (6); `BC-R7-PT1` check-before-display (7); `BC-R8-PT1` over-limit hold (8); `BC-R9-PT1` slowed re-check and Rate_Note (9); `BC-R10-PT1` config consumption (10); `BC-R11-PT1` Ghost guidance (11); `BC-R12-PT1` style (12); `BC-R13-PT1` controls (13); `BC-R14-PT1` traceability and local-only execution (14).
- The sending tab appends and broadcasts immediately after validation, then starts its own check; receivers start theirs on arrival. "Check before any participant sees a GIF" is a per-tab rule, not a sender-only gate.
- Do not run the root `pnpm test`/`pnpm build` as a success signal for this feature: those delegate to `strobe-guard`, which another session is changing. Use `pnpm --filter banshee-chat ...` or run from `apps/banshee-chat`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["1.4", "1.5"] },
    { "id": 2, "tasks": ["2.1", "3.1"] },
    { "id": 3, "tasks": ["2.2", "3.2"] },
    { "id": 4, "tasks": ["2.3", "3.3"] },
    { "id": 5, "tasks": ["3.4", "3.5"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5.1", "6.1"] },
    { "id": 8, "tasks": ["5.2", "5.3"] },
    { "id": 9, "tasks": ["6.2", "7.1"] },
    { "id": 10, "tasks": ["6.3", "7.2"] },
    { "id": 11, "tasks": ["7.3"] },
    { "id": 12, "tasks": ["7.4", "8.1"] },
    { "id": 13, "tasks": ["8.2"] },
    { "id": 14, "tasks": ["8.3", "8.4", "9.1"] },
    { "id": 15, "tasks": ["9.2"] },
    { "id": 16, "tasks": ["10"] },
    { "id": 17, "tasks": ["11.1", "12.1"] },
    { "id": 18, "tasks": ["11.2", "12.2"] },
    { "id": 19, "tasks": ["12.3", "12.4"] },
    { "id": 20, "tasks": ["13.1"] },
    { "id": 21, "tasks": ["14"] }
  ]
}
```