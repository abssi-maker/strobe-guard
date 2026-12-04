# Requirements Document

## Introduction

Banshee Chat is a party group chat app in `apps/banshee-chat`, built on the Strobe Guard template. Guests share one party room with no server, accounts, or API keys. A guest chooses a display name on first open, then posts text and GIFs from a file picker, drag-and-drop, or two locally generated sample GIF buttons.

The room lives only while tabs are open. BroadcastChannel delivers new messages between live tabs, a newly opened tab starts with an empty message list, and localStorage remembers only the display name.

Every GIF is checked against the WCAG 2.3.1 flash limits with the Core_Package `checkMedia` before any participant sees it. The sending tab checks before display, and every receiving tab checks its own copy before display. A GIF within the limits displays normally through an `img` element. A GIF over the limits is held behind a calm placeholder while the Ghost offers a verified slowed version. The reader can play that slowed version and see the measured before and after flash rates.

Banshee Chat is a thin app on the shared `strobe-guard` core. It uses `checkMedia` and `Ghost` exactly as published and makes no changes to `packages/`. It contains no canvas drawing code; GIFs are presented with `img` elements only.

## Glossary

- **Banshee_Chat**: The party group chat app in `apps/banshee-chat`.
- **Core_Package**: The shared browser library in `packages/strobe-guard`.
- **Public_API**: The Core_Package entry-point values `createCompositor`, `effects`, `createMeter`, `checkMedia`, and `Ghost`, together with their exported types. Banshee_Chat uses `checkMedia` and `Ghost` and never imports Core_Package internals.
- **Strobe_Config**: The Banshee_Chat `apps/banshee-chat/strobe.config.ts` module declaring the checked media types and the failure action for media over the flash limits.
- **Party_Room**: The single conversation shared by all Live_Tabs. It has no room list, room creation, accounts, or server state.
- **Live_Tab**: One open browser tab running Banshee_Chat and participating in the Party_Room.
- **Display_Name**: The non-empty name a participant chooses on first open. It is the only value Banshee_Chat persists in localStorage.
- **Broadcast_Channel**: The browser BroadcastChannel API used to deliver newly posted messages between Live_Tabs without a server.
- **Message**: One posted item in the Party_Room, either a Text_Message or a GIF_Message, carrying the sender Display_Name and its content.
- **Text_Message**: A Message whose content is participant-entered text.
- **GIF_Message**: A Message whose content is a GIF file or a locally generated Sample_GIF.
- **GIF**: A file or Blob whose media type is `image/gif`.
- **Size_Limit**: 10 × 1024 × 1024 bytes (10 MiB), presented in the UI as 10 MB.
- **Media_Check**: One local call to `checkMedia(blob)` on the sending tab or a receiving tab. The bytes stay in the calling tab.
- **Media_Check_Result**: The `checkMedia` result `{ report, slowedVersion }`. `report` describes the source GIF. `slowedVersion` is a verified slowed GIF Blob present only when an over-limit GIF was successfully slowed.
- **Meter_Report**: The stable report `{ maxGeneralPerSecond, maxRedPerSecond, areaExceeded, window }`, where `window` is the `{ startMs, endMs }` of the worst rolling one-second window.
- **Within_Flash_Limits**: `(maxGeneralPerSecond <= 3 and maxRedPerSecond <= 3) or areaExceeded is false`, matching the Core_Package pass rule.
- **Placeholder**: A calm, static panel shown in place of GIF pixels while a Media_Check is pending, after a Media_Check failure, or when a GIF is held. It contains no animation and no flashing content.
- **Slowed_Version**: The verified slowed GIF Blob from a Media_Check_Result. Banshee_Chat re-checks it with `checkMedia(slowedVersion)` before display.
- **Rate_Note**: The text `Slowed from X to Y flashes per second`, where X is the source report's `maxGeneralPerSecond` and Y is the Slowed_Version re-check report's `maxGeneralPerSecond`.
- **Sample_GIF**: A GIF generated in-browser with gifenc when a participant activates a sample button. No Sample_GIF is downloaded.
- **Over_Limit_Sample**: The Sample_GIF whose measured report exceeds the flash limits.
- **Calm_Sample**: The Sample_GIF whose measured report is Within_Flash_Limits.
- **Ghost**: The Core_Package guide component used through the Public_API and styled only through its documented CSS custom properties and `::part` hooks. It presents one sentence and one action per appearance.
- **Reduced_Motion_Preference**: The user setting expressed by `prefers-reduced-motion: reduce`.
- **Test_Suite**: The Banshee_Chat Vitest tests, including fast-check property tests.
- **Property_Test**: A fast-check test with a requirement id in its name, `numRuns: 100`, a 30-second timeout, and a fixed seed when a reproducible regression requires one.

## Requirements

### Requirement 1: Thin Browser App and Subfolder Build

**User Story:** As a Banshee Chat developer, I want a thin browser app with a relocatable build, so that the chat can be hosted in any static folder while all flash measurement stays in the shared core.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL reside in `apps/banshee-chat` as a pnpm workspace package.
2. THE Banshee_Chat SHALL declare `strobe-guard` as a workspace dependency and `gifenc` as a pinned devDependency.
3. THE Banshee_Chat SHALL import Core_Package functionality only through the Public_API and its exported types.
4. THE Banshee_Chat SHALL use `checkMedia` and `Ghost` as published and keep `packages/strobe-guard` unchanged.
5. THE Banshee_Chat SHALL run entirely in a browser with no backend service, account, API key, or network request.
6. THE Banshee_Chat SHALL extend `tsconfig.base.json` and build with Vite and TypeScript.
7. THE Banshee_Chat Vite configuration SHALL set `base` to `'./'` so every production asset URL resolves relative to the deployed `index.html` in a subfolder.
8. THE Banshee_Chat SHALL consist of screen modules, chat-logic modules, styles, browser bootstrap, tests, and `strobe.config.ts`.
9. THE Banshee_Chat SHALL present GIFs with `img` elements and contain no canvas context, shape, image, or pixel-drawing calls.

**Property_Test traceability:** `BC-R1-PT1` audits package boundaries, Public_API imports, the unchanged Core_Package surface, and the absence of app canvas drawing and network calls.

### Requirement 2: Display Name on First Open

**User Story:** As a party guest, I want to enter my name once, so that my messages are labelled without creating an account.

#### Acceptance Criteria

1. WHEN a participant opens Banshee_Chat without a stored Display_Name, THE Banshee_Chat SHALL ask for a Display_Name before enabling Message posting.
2. WHEN a participant submits a Display_Name containing non-whitespace characters, THE Banshee_Chat SHALL store the trimmed Display_Name in localStorage and use it as the sender name.
3. IF a participant submits an empty or whitespace-only Display_Name, THEN THE Banshee_Chat SHALL keep posting disabled and present a local prompt for a non-empty name.
4. WHEN a participant opens Banshee_Chat with a stored Display_Name, THE Banshee_Chat SHALL use the stored Display_Name without asking again.
5. THE Banshee_Chat SHALL restrict localStorage persistence to the Display_Name and keep Message content out of localStorage, sessionStorage, and IndexedDB.

**Property_Test traceability:** `BC-R2-PT1` checks first-open, stored-name, and blank-name flows and verifies that no Message content reaches persistent storage.

### Requirement 3: Party Room Lifetime and Live Tab Sync

**User Story:** As a party guest, I want messages to reach the tabs that are open now, so that the room feels live without storing a history.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL provide exactly one Party_Room with no room selection, room creation, or account state.
2. WHEN a participant posts a Message, THE Banshee_Chat SHALL deliver that Message to every other Live_Tab through Broadcast_Channel.
3. WHILE a Live_Tab remains open, THE Banshee_Chat SHALL retain its Message list in memory and display Messages in arrival order.
4. WHEN a new Live_Tab opens the Party_Room, THE Banshee_Chat SHALL start with an empty Message list and request no Message history from other Live_Tabs.
5. THE Banshee_Chat SHALL limit Broadcast_Channel traffic to newly posted Messages and provide no history replay.
6. WHEN a Live_Tab closes, THE Banshee_Chat SHALL discard that tab's in-memory Message list with the tab.

**Property_Test traceability:** `BC-R3-PT1` models multiple Live_Tabs and verifies live delivery, empty starts for new tabs, and the absence of history-request messages.

### Requirement 4: Text Messaging

**User Story:** As a party guest, I want to post text to the room, so that everyone with the chat open can read it.

#### Acceptance Criteria

1. WHEN a participant submits non-empty text, THE Banshee_Chat SHALL append a Text_Message carrying the sender Display_Name and text to the sending tab and broadcast it to the other Live_Tabs.
2. WHEN a Live_Tab receives a Text_Message, THE Banshee_Chat SHALL display the sender Display_Name and the text in that tab.
3. IF a participant submits empty or whitespace-only text, THEN THE Banshee_Chat SHALL leave the Message list unchanged and broadcast no Message.
4. THE Banshee_Chat SHALL render Text_Message content as text rather than markup.

**Property_Test traceability:** `BC-R4-PT1` checks generated text submissions for sender labelling, live delivery, empty-input handling, and text-only rendering.

### Requirement 5: GIF Intake, Type Validation, and Size Limit

**User Story:** As a party guest, I want to share a GIF from my device, so that the room can see it after it passes the flash check.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL provide both a GIF file picker and a drag-and-drop target for posting GIFs.
2. WHEN a participant selects or drops a file whose media type is not `image/gif`, THE Banshee_Chat SHALL reject the file with a local error stating that only GIF is supported and leave the Message list unchanged.
3. IF a selected or dropped GIF exceeds the Size_Limit, THEN THE Banshee_Chat SHALL reject the GIF with a local error stating the 10 MB limit and leave the Message list unchanged.
4. WHEN a participant posts a GIF within the Size_Limit, THE Banshee_Chat SHALL create a GIF_Message and start a Media_Check before any display of that GIF.
5. THE Banshee_Chat SHALL apply the same type and size validation to picker selections, dropped files, and Sample_GIFs.

**Property_Test traceability:** `BC-R5-PT1` generates file types and byte sizes around the Size_Limit and verifies acceptance, local error wording, and that rejected files never reach the Message list or Broadcast_Channel.

### Requirement 6: Locally Generated Sample GIFs

**User Story:** As a party guest, I want one-tap sample GIFs, so that I can try the flash check without finding a file.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL present two sample actions, one labelled as the Over_Limit_Sample and one labelled as the Calm_Sample.
2. WHEN a participant activates a sample action, THE Banshee_Chat SHALL generate the corresponding Sample_GIF in-browser with gifenc at that moment.
3. THE Banshee_Chat SHALL generate both Sample_GIFs locally with no downloaded asset and no network request.
4. WHEN the Over_Limit_Sample is generated, THE Banshee_Chat SHALL produce a GIF whose Media_Check_Result report is not Within_Flash_Limits.
5. WHEN the Calm_Sample is generated, THE Banshee_Chat SHALL produce a GIF whose Media_Check_Result report is Within_Flash_Limits.
6. WHEN a Sample_GIF is generated, THE Banshee_Chat SHALL post it as a GIF_Message subject to the same Media_Check, Placeholder, and display rules as an uploaded GIF.

**Property_Test traceability:** `BC-R6-PT1` generates both samples repeatedly and verifies local gifenc output, the over-limit and calm classifications, and the shared posting path.

### Requirement 7: Check Before Any Participant Sees a GIF

**User Story:** As a party guest, I want every GIF checked before it appears, so that no participant is shown an unmeasured GIF.

#### Acceptance Criteria

1. WHEN a GIF is posted, THE Banshee_Chat SHALL run a Media_Check on the sending tab before displaying that GIF in the sending tab.
2. WHEN a GIF is posted, THE Banshee_Chat SHALL run a Media_Check on every receiving Live_Tab before displaying that GIF in the receiving tab.
3. WHILE a GIF Media_Check is pending, THE Banshee_Chat SHALL show a Placeholder or pending state and keep the GIF pixels hidden.
4. WHEN a GIF Media_Check_Result report is Within_Flash_Limits, THE Banshee_Chat SHALL display that GIF through an `img` element at its original speed.
5. THE Banshee_Chat SHALL perform every Media_Check locally in the tab presenting the GIF and transmit no GIF bytes to a server.
6. IF a Media_Check cannot decode a posted GIF, THEN THE Banshee_Chat SHALL keep the GIF hidden behind a Placeholder and present a local decode error.

**Property_Test traceability:** `BC-R7-PT1` drives posting and receiving models with generated GIFs and verifies that no `img` displays a GIF before the local Media_Check resolves, and that passing GIFs display at original speed.

### Requirement 8: Over-Limit Hold and Slowed-Version Offer

**User Story:** As a party guest, I want a too-fast GIF held back with a slowed alternative, so that the room can choose a slower version instead of seeing the original at full speed.

#### Acceptance Criteria

1. IF a posted GIF Media_Check_Result report is not Within_Flash_Limits, THEN THE Banshee_Chat SHALL hold that GIF behind a Placeholder and prevent the original GIF from playing at full speed in every tab that measured the failure.
2. IF a posted GIF exceeds the flash limits, THEN THE Banshee_Chat SHALL present the Ghost with the sentence `This GIF flashes too fast. Want a slowed version?` and the single action `View slowed version`.
3. THE Banshee_Chat SHALL derive each tab's Placeholder, Ghost guidance, and offer from that tab's own Media_Check_Result.
4. WHILE an over-limit GIF is held, THE Banshee_Chat SHALL keep the original GIF out of every `img` element in the sending tab and every receiving Live_Tab.
5. IF a Media_Check_Result for an over-limit GIF provides no Slowed_Version, THEN THE Banshee_Chat SHALL keep the Placeholder and present a local message that a slowed version is unavailable.

**Property_Test traceability:** `BC-R8-PT1` checks over-limit results in sending and receiving tabs for a Placeholder, the exact Ghost sentence and action, and the absence of any full-speed original display.

### Requirement 9: Slowed-Version Playback and Measured Rates

**User Story:** As a party guest, I want to view the slowed GIF with its measured improvement, so that I can see a version that stays within the flash limits.

#### Acceptance Criteria

1. WHEN the reader activates `View slowed version`, THE Banshee_Chat SHALL call `checkMedia(slowedVersion)` on that tab's Slowed_Version before displaying it.
2. WHEN the reader chooses the slowed version, THE Banshee_Chat SHALL display the Slowed_Version through an `img` element only when the re-check Media_Check_Result report is Within_Flash_Limits.
3. WHEN the Slowed_Version is displayed, THE Banshee_Chat SHALL show a Rate_Note reading `Slowed from X to Y flashes per second`, where X is the source Media_Check_Result report's `maxGeneralPerSecond` and Y is the Slowed_Version re-check report's `maxGeneralPerSecond`.
4. THE Banshee_Chat SHALL populate the Rate_Note with the measured values from the two Media_Check_Results rather than hard-coded numbers.
5. IF the Slowed_Version re-check report is not Within_Flash_Limits, THEN THE Banshee_Chat SHALL keep the Placeholder, leave the original GIF undisplayed, and present a local message that the slowed version could not be verified.
6. THE Banshee_Chat SHALL keep the original over-limit GIF undisplayed after the Slowed_Version is shown.

**Property_Test traceability:** `BC-R9-PT1` verifies the re-check call, the Within_Flash_Limits gate, the exact Rate_Note template with measured before and after values, and continued suppression of the original GIF.

### Requirement 10: Media Policy in Strobe Config

**User Story:** As a Banshee Chat developer, I want the media policy declared in one config module, so that validation and failure handling cannot drift between screens.

#### Acceptance Criteria

1. THE Strobe_Config SHALL declare `gif` as the media type checked by Banshee_Chat.
2. THE Strobe_Config SHALL declare the failure action for media over the flash limits as holding the media behind a Placeholder and offering the Slowed_Version.
3. THE Banshee_Chat SHALL read the checked media types and the failure action from the Strobe_Config wherever those values are used.
4. THE Banshee_Chat SHALL keep media-policy values in `apps/banshee-chat/strobe.config.ts` as the single source for GIF validation and over-limit handling.

**Property_Test traceability:** `BC-R10-PT1` checks the exported Strobe_Config values and verifies that validation and over-limit handling consume them.

### Requirement 11: One-Sentence, One-Action Ghost Guidance

**User Story:** As a party guest, I want the Ghost to speak only when a GIF needs a decision, so that its guidance stays noticeable and clear.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL present Ghost guidance through the Core_Package `Ghost` component without modifying the Core_Package.
2. WHEN the Ghost presents the over-limit guidance, THE Banshee_Chat SHALL supply exactly one sentence and exactly one action through `Ghost.present(sentence, action)`.
3. WHILE no over-limit GIF awaits a reader decision, THE Banshee_Chat SHALL keep the Ghost hidden.
4. THE Banshee_Chat SHALL style the Ghost only through its documented CSS custom properties and `::part` hooks.

**Property_Test traceability:** `BC-R11-PT1` checks Ghost visibility transitions and verifies that each appearance contains one sentence and one action.

### Requirement 12: Spooky Style, Readability, and Reduced Motion

**User Story:** As a party guest, I want a dark, readable room that does not rely on flashing for atmosphere, so that the chat stays comfortable at party distance.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL use blue-black surfaces, candle-amber accents, and ghost-white text across the Party_Room screens.
2. THE Banshee_Chat SHALL render body text at a minimum of 16 px with a line height of at least 1.5 and high contrast against its background.
3. THE Banshee_Chat SHALL keep large saturated-red areas out of every screen and use amber or orange for warm accents.
4. THE Banshee_Chat SHALL present one visually primary action per screen.
5. WHILE the Reduced_Motion_Preference is active, THE Banshee_Chat SHALL replace nonessential animation with a static state rather than a slower animation.
6. THE Banshee_Chat SHALL keep the Placeholder and Ghost guidance free of flashing and pulsing animation in both motion modes.

**Property_Test traceability:** `BC-R12-PT1` audits palette tokens, body sizing, reduced-motion rules, and the absence of large saturated-red surfaces and Placeholder animation.

### Requirement 13: Accessible Chat Controls

**User Story:** As a party guest, I want to operate the chat with a keyboard or pointer, so that posting and viewing slowed GIFs do not depend on drag-and-drop.

#### Acceptance Criteria

1. THE Banshee_Chat SHALL make Display_Name entry, the text composer, the GIF file picker, both sample actions, and `View slowed version` operable by keyboard alone and by pointer.
2. THE Banshee_Chat SHALL give every interactive control an accessible name and a visible focus indicator.
3. THE Banshee_Chat SHALL provide the GIF file picker as a keyboard-operable alternative to the drag-and-drop target.
4. THE Banshee_Chat SHALL expose local validation errors, decode errors, and newly arrived Messages through an `aria-live` region.
5. THE Banshee_Chat SHALL implement actions as native buttons or equivalent focusable controls with Enter and Space activation.

**Property_Test traceability:** `BC-R13-PT1` checks the control model for accessible names, focus visibility, keyboard activation, and live-region announcements.

### Requirement 14: Local Verification

**User Story:** As a Banshee Chat developer, I want the posting and media rules verified locally, so that regressions in check-before-display and slowed-version behaviour are caught before release.

#### Acceptance Criteria

1. THE Test_Suite SHALL run under Vitest from `apps/banshee-chat/tests` using the workspace test conventions.
2. THE Test_Suite SHALL include Property_Tests for live-tab delivery, GIF validation, check-before-display, over-limit holding, and slowed-version rate reporting.
3. THE Test_Suite SHALL use shared fast-check arbitraries, `numRuns: 100`, a 30-second timeout, and fixed seeds for reproducible regressions.
4. THE Test_Suite SHALL verify that no test or app path uploads GIF bytes or requires a network service.

**Property_Test traceability:** `BC-R14-PT1` audits the Test_Suite for the required Property_Test coverage and local-only execution.