# School Portal design and runtime contracts

The School browser composes existing learning programs through a surface, activity metadata and a layout frame. Pedagogy and authorization stay with each program's server services. This reference describes the installed browser contracts; it does not imply deployment or content enrollment.

## Surface and layouts

`browser/portal/SchoolSurface.jsx` exports `SchoolSurfaceProvider` and `useSchoolSurface`. A provider accepts `surfaceId`, `deviceId` and `density` (`touch` or `compact`), measures its containing element, and supplies bounds, an overlay root, a resource store and a School API client. Device identity belongs to that mounted surface. Nested providers reuse the house theme rather than layering another theme over an activity.

`SchoolActivityFrame` exposes `title`, `identity`, `header`, `navigation`, `progress`, `actions`, `feedback`, `onBack`, `onDone` and children. Layout names are `workspace`, `focus`, `split`, `media` and `board`. The frame keeps headers and actions outside its bounded scrolling body. Supply `contentLabel` when the body needs a named keyboard stop for scrolling, as in the rewards gem list. Card Ladder owns a workspace frame and reflows its choices and controls to the containing width. Sentence Ladder uses the split frame’s navigation slot. The rail and activity share one scroll region and stack when the frame narrows.

`SchoolDialogFrame` provides the standard dialog header, close action, content, status and footer. Term, rewards and the teacher book logger use its underlying `SchoolDialog` with their own activity frame headers. The shared dialog mounts in the surface overlay, moves focus inside, wraps Tab and restores focus to the opener. It can show pending status and keep focus on the panel while the close action is disabled. The standalone rewards dialog uses the browser’s native modal and carries its School theme into the document body.

Shared buttons and selects inside an activity frame draw keyboard focus inside their bounds. Primary buttons use light and dark bands so the focus indicator stays visible against the filled surface and clears the edge of a scrolling pane.

`SchoolButton` and `SchoolSelect` wrap the house UI controls. Button variants are `primary`, `secondary`, `choice` and `plain`; controls preserve native props, refs, form submission and existing classes. `activation="press"` owns touch-down activation and suppresses the matching release click. Existing explicit pointer handlers remain valid. Busy buttons disable activation. Semantic `--school-*` roles resolve to the house `--ds-*` palette at the surface boundary. Instructional art, board and currency colors remain domain-specific.

## Activity metadata and ownership

`browser/activities/activityManifest.js` is the browser source for activity labels, layouts, aliases, capabilities, availability and launch requirements. `programs.js` remains a compatibility facade. `SchoolActivityHost` maps root workspace activities to their renderer. An activity with `ownsFrame` composes its own shared frame. The host wraps other activities in the declared frame. Unavailable renderers present a visible return action.

| Family | Presentation owner |
| --- | --- |
| Home | Home-owned workspace frame |
| My Progress | Report-owned workspace frame |
| Print | Workspace frame owned by the printable catalog |
| Subjects and Library | Workspace frame owned by each shelf |
| Catalog | Workspace frame owned by the catalog |
| Lesson notes and worked examples | Reader-owned workspace with a persistent continuation action |
| Quiz and basic flashcards | Runner-owned focus frame, including the embedded chapter quiz |
| Typing Tutor | Exercise-owned focus frame |
| Geography shelf | Shelf-owned workspace frame |
| Chess units, lessons and board | Course-owned workspace frame with container-sized board |
| Geography drill and learning checks | Runner-owned focus frame |
| Adaptive tutor | Tutor-owned workspace frame |
| Rich flashcards | Program-owned workspace frame |
| Gratitude | Program-owned workspace for typed and preschool reflection |
| After-school debrief | Program-owned split frame with a stacking progress rail |
| Reels and Rubik's Cube | Program-owned media and workspace frames |
| Card Ladder | Workspace frame owned by the program |
| Sentence Ladder | Split frame owned by the program |
| Book log, economy bank, companion readalong | Program-owned workspace and media frames |
| Agenda, treasure/rewards, launch card and preview | Portal shell, scoped overlays and self-service composition |
| Reading session and media lesson | Their existing independently mounted widget providers |
| Material audio and video | Shared media frame with persistent audio transport and a video overlay |
| Teacher | Shared workspace frame, learner tools and scoped editor dialogs |
| Admin review, work sessions, planning and virtual console | Shared admin header, scrolling body and separate action slot |

The manifest includes composed widgets and overlays as well as root renderers; it is not permission to instantiate every entry through `SchoolActivityHost`. Writing is explicitly unavailable. `useSchoolActivityState` gives the workspace one active activity; clearing an obsolete activity lane cannot clear its replacement.

Report links name a program and instance through `/school/program/:program/:instance`. Opening such a route requests a fresh server launch. URLs and manifest requirements never reconstruct grants or authorize a learner. Existing launch validation still checks learner and required grant fields before mounting.

Catalogue launch choices require both a render verdict for the current screen and a browser renderer for the module type. Returning from an activity reloads the lesson for the current learner and checks the screen verdicts again. The activity frame provides a return action if a launch still reaches an unavailable screen.

Portal launches also retain the local mount-confirmation protocol. `LocalMountCommit` wraps the declared activity host inside the activity’s actual render condition, so a launch answers true only after React commits its shell. It does not certify domain readiness, completion or credit. Cancelled, superseded, expired or unmounted requests cannot install a late activity; learner-generation checks remain in force after asynchronous reads. Self-service code uses are settled through the existing opaque mount receipts and bounded acknowledgment retries. The scoped transport propagates acknowledgment cancellation to its fetch signal while retaining the legacy response envelope for standalone callers.

## Reads, writes and realtime

Use `useSchoolApi` or the feature hooks in `runtime/useSchoolFeatureApi.js` inside a surface. Feature facades retain endpoint and grant semantics while using the supplied transport. Standalone legacy API exports remain compatibility entry points. See [failure policy](./failure-policy.md) for response envelopes, causal GET generations, resource states, bounded retention, cancellation and safe diagnostics.

`useSchoolResource` owns read state; `useSchoolInvalidation` coalesces School/State Gates events and repairs on visibility and websocket reconnect. It removes listeners and pending timers on cleanup. Keys include effective surface/device, learner and query identity. Rewards and agenda share a ring-gates read within the same surface, while preserving each field's last successful verification time. Refresh failures keep useful data visibly stale. A cached response never grants credit, launches protected work or authorizes a purchase.

Teacher writes are single-flight from the first activation, settle busy state after thrown failures and ignore UI callbacks after teacher changes or unmount. Resources created by a request, such as marked-sheet object URLs, still have explicit disposal independent of those callbacks. Catalog, print and geography failures expose retry and remain distinct from valid empty collections.

`useSchoolCommands` owns one command dispatcher with surface activation, physical key mapping, IME and modifier guards, input policy and priority. Modal commands take priority over the background activity. Passive scanner, composition and stall observation retain their specialized owners.

## Durable work, economy and media

The browser advances tracked work after durable acknowledgments. Rich flashcards display opening, failed-open and unrecorded-review states; retries retain the card. Reels derive learner and reel from a current grant, validate authored item ids and correctness on the server, and require persisted prerequisite attempts before stage progression. Media and optional speaking remain participation evidence rather than invented mastery.

Capture generations invalidate pending microphone permission after cancellation or unmount. A late stream is stopped before recorder construction. Preview audio, tracks, timers and object URLs have explicit owners and cleanup.

Material playback reports natural completion separately from player clearing. Closing a player cannot manufacture completion. School records learning evidence through its existing services; [economy](../economy/economy.md) owns pricing, payouts, balances and ledger writes. The debrief labels weekly earnings preview as a weekly preview rather than claiming that an unrelated balance change was earned by that debrief. Playback uses the public playback capability and existing media lesson/session services; the Portal does not introduce a second media engine.

## Adding or changing an activity

1. Add metadata and required launch fields to the manifest; mark unsupported delivery unavailable.
2. Keep authorization and evidence recording in the existing server owner. Add an adapter to the root host or the appropriate independently mounted widget owner.
3. Compose a frame and shared controls, use container bounds and semantic tokens, and register commands through the scoped dispatcher.
4. Use scoped API/resource hooks, explicit status/error/retry behavior and event invalidation. Define cleanup for acquired resources and pending writes.
5. Verify durable acknowledgment, learner changes, exit, touch/keyboard behavior and a constrained host. Use the isolated Portal fixture for viewport, overlay and focus checks.

## Screen audit and verification

| Surface | States to include in a design review |
| --- | --- |
| Card Ladder | Course and stage selection, recognition, matching, copy and typing, listening and speaking, dictation, practice assessment, feedback and completion |
| Sentence Ladder | Repetition, recording, dictation, interpretation, review with audio and completion |
| Entry and return | Locked keypad, agenda, learner pickers, launch readiness, refusal, identity and print confirmation, return after completion |
| Browsing | Home, subjects, library, course and lesson catalog, printable catalog, material detail, player and locked next chapter |
| Programs and routines | Quiz and flashcards, tutor and learning check, geography, chess, typing, gratitude, debrief, reels, cube, reading, bank and rewards |
| Teacher | Student selection, review and corrections, ladder records, reading and logging, enrollment, assignments, milestones and reporting |
| Administration | Review sign-off, session lineage, plan changes, simulated devices and print captures |

Check the four boundaries independently. A narrow screenshot can verify spacing and hierarchy. Keyboard and touch interaction need browser checks. A print dialog needs screen checks, while the output needs a rendered PDF checked at its paper size. Fixture saves and simulated devices can verify UI routing and feedback. Real printer output, camera input, media streaming and installed device behavior require their respective hardware or service environments.

Recapture after a visual correction, especially for overflow, token contrast, disabled controls, keyboard focus and confirmation states. Keep sighted and assistive labels aligned with what the action does.

### Rules every flow keeps

- **Retry stays put.** A retry keeps its place and keyboard focus while the request runs and after another failure. Repeated activation sends no duplicate request. On success, focus moves to the recovered content.
- **A failed save keeps the work.** The submitted answer or recording stays visible beside the retry.
- **States are distinct.** Loading, unavailable, failed and empty each look different. A failed lookup never shows as an empty collection.
- **A way out is always there.** Back, Exit or Leave for now stays available while requests are pending. Back returns focus to the action that opened the view.
- **Pending labels do not move controls.**
- **Print separates preview from print.** An unknown allowance reads as a request until it is verified, and each failed worksheet in a batch is named.
- **A learner's visible count is not the server's day-completion verdict.** Label them separately.
- **Small screens.** Check 320×480 as well as desktop widths. Controls wrap; the primary action and the exit stay reachable.
- **Worksheets are 612×792-point US Letter.** Continuation pages repeat the learner name and page count, and answer lines stay with their question.

### Commands

- `npm run test:file -- __app_modules/learning/school/browser` runs the browser suite and the debrief layout checks. The latter use Chromium.
- `npm run test:file -- __app_modules/learning/school/server/rendering tests/isolated/rendering/school/golden` checks PDF rendering, page raster comparisons and exact bubble coordinates.
- `npm run audit:ui` checks styling. Read the School result independently of the repository-wide result.

### Installed hardware checks

Use test learner data and one worksheet proof to verify these flows on the installed devices.

| Check | Evidence to record |
| --- | --- |
| Shield remote and media | Open a test lesson, pause at a checkpoint, select and confirm using the physical remote, then resume playback. Verify that the focus outline is visible from the normal viewing distance and that actions stay within the checkpoint. Open an expired-session notice and dismiss it with the remote. |
| Microphone and speaker | Record a short test phrase, replay it, at least once replay the prompt and the recording together, and save the test take. Check audible playback and a recoverable permission refusal. |
| Book camera | Scan the ISBN from a physical book, confirm the decoded title and reader list, then repeat with camera permission refused and use the typed ISBN path. |
| Printer | Verify that the app reports submission, collect the Letter proof, and compare margins, continuation headers and answer lines with the PDF. When testing a marked bubble sheet, scan a copy to confirm the printed marks align with its pinned coordinates. |

## Activity styling

Every child-facing Portal activity is styled from the Portal's roles, never a
palette of its own. An activity stylesheet owns layout; colour and motion come from:

| Need | Use |
| --- | --- |
| Page, panel, rule, text, muted text | `--school-bg`, `--school-surface`, `--school-surface-2`, `--school-border`, `--school-fg`, `--school-muted` (aliases of `--ds-*`, set on `.school-surface`) |
| Selected / primary / focus | `--school-accent` (the school pack's green), ink on it `--school-accent-ink` |
| Status fills and their ink | `--school-warn` + `--school-warn-ink`, `--school-danger` + `--school-danger-ink`, `--ds-success` |
| Right / wrong on a choice | a 2px `--ds-success` / `--school-danger` edge on the normal surface, not a light fill |
| Shadows, scrims, media letterbox, text on video | `--school-black` / `--school-white`, alpha via `color-mix(in srgb, var(--school-black) 45%, transparent)` |
| Low-emphasis text (counts, index numbers) | `--ds-text-low` |
| Lesson kind (watch / practice / do / listen) | `--kind-video`, `--kind-deck`, `--kind-app`, `--kind-audio` |
| UI transitions | `--ds-motion-fast` / `--ds-motion-base` / `--ds-motion-easing` |

Buttons are the shared `SchoolButton` (`.ds-touch`). Do not repaint them with an
activity palette: that is how white text came to sit on cream buttons in the
Rubik's Cube course. Named art keeps its own colours, declared once and commented
at the top of its file: the Today board and coins (`--school-board-*`,
`--school-coin-*`, in `School.scss`'s `.school-app` block), subject icons, the
cube's plastic and sticker ink, the chess board, the reward chest, and the IME's
Korean/English identities. Teacher console styling (`teacher/`) is a separate
grown-up surface and is not held to this table; the TV-shown reading and lesson
screens (`reading/`, `lesson/`) keep their theatre palette for now.

To judge a styling change, render it: `tests/_fixtures/school/style-gallery/`
captures real activity DOM and shoots it at 1280x800 before and after.

`npm run audit:ui` scans School with a separate per-file baseline for reviewed legacy styling and passive listeners. New `portal`, `runtime` and `activities` mechanisms have no baseline allowance; native controls, raw command listeners and undefined tokens fail the gate. The original global baseline is unchanged. This ratchet intentionally leaves authored artwork, the teacher console and the TV-shown screens rather than claiming every old stylesheet has been eliminated.
