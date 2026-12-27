# One coach across two office screens

## Intent and scope

The learner earned Silver on the TV while the monitor saved two failures on another piece. The pair must run one office piano activity, with a complete experience on the primary even when the companion never connects. The user chose to unmount the activity on the companion, give the available TV priority, and resume the same exercise after a change.

Apply the ownership boundary in the screen framework to paired office piano, including the picker and keyboard gestures. Implement exercise resume for office sheet music Learn. Leave other activities' transfer policies, standalone piano and tablet practice intact. Repairing historical attempts and handling an unplayable passage such as C are separate work. Never silently advance or certify a broken passage.

## Approaches

- Suppressing input alone leaves timers, coaching transitions and saves alive behind the companion.
- **Selected B.** Mount the activity only on the primary. This eliminates the second coach while retaining local MIDI responsiveness and existing supplemental views.
- Running the coach on the server would simplify exact mid-beat continuity at the cost of moving timing-sensitive matching off the browser. Restarting the take makes this unnecessary.

## Ownership

Use ScreenPairService and screenPair.mjs as the sole authority. Keep the four-second stability rule. A powered, connected TV wins even mid-exercise. Off or no picture gives the monitor control. Unknown retains the last confirmed owner. Exempt office Learn from the monitor hold in keepsScreen, including its active drill. Leave ordinary playback moves and unrelated holds alone. Use a piano-specific handoff, independent of media snapshot adoption.

At startup a configured pair waits for confirmed ownership. Change useScreenPair's optimistic standalone fallback for these screens. A failed lookup or uncertain first answer cannot grant control. Explicitly unpaired screens continue normally. The server issues one short renewable grant per pair to the current screen instance, with a unique generation per ownership change or replacement. On loss of contact stop before expiry. On transfer revoke the old generation immediately and wait for teardown acknowledgement or grant expiry before enabling the new instance. Ignore out-of-order responses. Reconnects must revalidate before mounting. A missing companion never delays a primary that already holds a valid grant.

In ScreenRenderer gate the office piano activity at its host, including automatic and command-driven launches. Pausing subscriptions or covering PanelRenderer alone is insufficient. On loss of control stop MIDI handlers, menu gestures, timers, queued audio, grading and activity publication, then unmount. Cancel pending callbacks and launches. Keep ScreenCompanion and its passive score and live note views independent. The companion can observe notes but cannot send piano commands, own a picker, grade, play audio or save. Its own or empty view grants no control.

## Resume

Keep one server-side checkpoint per active pair session. Before arming each exercise, confirm the learner, piece and revision, passage, hands, coaching step and retry context, mode, tempo and other exercise settings. Update on changes and committed results. This must work if the old screen disappears without a final message. Store no live notes, countdown, beat position or partial grade. Clear on explicit exit or learner change, never on handoff. A stale screen cannot clear the checkpoint.

On takeover restore the same learner's authorized session through OfficeSheetMusic and ScorePlayer. Bypass the usual recommended next selection for a valid interrupted exercise. Show the same exercise ready to start. Wait for released keys and a fresh start gesture, then give the normal count-in and a fresh attempt ID. Never record the interruption as a failure or consume a retry. In the picker restore the selection when known. With no valid checkpoint, changed score revision or unavailable content, return to the appropriate picker with a brief reason when recovery failed. Never apply another learner's state.

## Progress and verification

Bind paired writes to authenticated device, active instance, session and generation. Validate at commit for attempts, coach progress, certification and checkpoint changes in the piano API and application services. Missing or stale authority cannot bypass this through the standalone path. Serialize handoff with result acceptance. Preserve each already accepted result exactly once by attempt ID, finish its effects and resume the resulting step. Discard unaccepted partial work. Log ownership, teardown, restoration and rejected writes with correlation IDs.

Test two screen hosts with the same MIDI stream. Reproduce a monitor drill followed by TV takeover and the reverse, including a lost page, held keys, countdown, grading boundary, delayed saves, rapid toggles, reconnect, server restart and a companion reload. Assert a single active coach and audio source, one menu response, no phantom failures, no duplicated rewards and the correct restored exercise. Verify standalone behavior and unrelated media moves. The builder chooses component boundaries, grant timing, checkpoint persistence and transport within these guarantees.

## Proposed recovery rules after review

- Display availability follows the existing pair definition. A TV browser reload alone never promotes the monitor. If the TV still has picture and its page is gone, keep the monitor passive and retain the checkpoint for the TV's return. Grant expiry stops the instance, without electing a different display. After a server restart wait out old grants before issuing new ones.
- Automatic resume is for a continuous handoff within the same study day. If both pages lose contact beyond the grant window or the study day changes, require learner confirmation before restoring. Local remembered learners cannot override the active session. A different learner starts independently.
- Keep existing participant and trusted-writer checks. Derive paired status from authenticated station identity and server configuration. If missing, extend station authentication to supply that binding before enabling paired writes. Only independently authorized personal clients and verified unpaired stations retain the existing grant-free practice path. Leave guest challenge rules unchanged.
