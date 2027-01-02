# Business events

Facts one owner announces to others on the server's event bus. This page is the contract between them: who publishes,
what the fact names, who acts on it, and what recovers a fact that nobody heard.

The table in [Live updates](../iam/live-updates.md) covers something else: which screens may hear which topic over the
WebSocket connection. A topic can appear in both.

## Rules

- Publish a recorded fact after saving it. The record is the truth. Live observations below are transient,
  and the OMR relay queues its audit write independently of delivery.
- The bus lives in memory. It has no replay: a subscriber that is not running misses the fact.
- Publishing succeeds when nobody listens. Each subscriber therefore names its own recovery below.
- A subscriber must accept the same fact twice.
- Broadcast starts server handlers before sending to screens. It does not wait for asynchronous handlers to finish.
  A screen can receive the message before a subscriber finishes writing.
- When you add a topic or a subscriber, add it here in the same change.

## Topics

| Topic | Publisher | Names | Acts on it | If it is missed |
|---|---|---|---|---|
| `fitness.session.ended` | Fitness | session, learners, start and end in epoch ms, whether final and, if not, when it will be ([fields](#fitnesssessionended)) | Economy settles the week the workout started in, once the workout is final, and refreshes the Rewards Board | Hourly payout check |
| `fitness.school-attempt.accepted` | Fitness | learner and attempt | School rereads the day; Economy refreshes the Rewards Board | The next read of the day |
| `fitness.school-attempt.assessed` | Fitness | learner and attempt | School closes the lesson and rereads the day; Economy refreshes the Rewards Board | Fitness keeps the verdict pending until School acknowledges it; School asks for pending verdicts at start and after a failure |
| `school.session.outcome-recorded` | School | learner, session, study day | Economy settles that week; School rereads the day | Hourly payout check |
| `school.completion.state-observed` | School | learner | Economy settles the week | Hourly payout check |
| `school.assignments.changed` | School | learner | School rereads the day; Rewards Board refreshes | The next read of the day |
| `school.language.day-complete` | School | learner and day | School rereads the day; Rewards Board refreshes | The next read of the day |
| `school.card-ladder.day-complete` | School | learner and day | The same | The next read of the day |
| `school` (`story-read`, `program-day-bypass-changed`) | School | learner | Economy settles the week | Hourly payout check |
| `playback.log` | Playback, by server-only publish after recording non-stale, non-ephemeral progress | `contentId`, `type`, `assetId`, `percent`, `playhead`, `storagePath`, `timestamp`. No device ID | DoNow observes playback, but its default per-screen match ignores this unscoped payload. The device transport offers an optional content watcher | DoNow checks the screen activity snapshot. An armed content watcher times out without a match |
| `game-together` | Two-player game invitations | Invitation (title, both screens, state, expiry) as `{ event, invitation }` on each change; a screen's own queue as `{ event: 'screen', screenId, state }` | The piano kiosk and the office screen show or withdraw the invitation; the lobby reads the same state | A screen that subscribes is sent every open invitation; the screens' own reads (`GET /api/v1/piano-games/together/screens/:screenId`) catch up anything missed |
| `midi` | Piano recorder or simulator through client ingress | Piano source, type, timestamp, session ID and MIDI data | DoNow treats each arrival as piano activity, including session end | The next message refreshes activity. Five minutes of silence clears it by default |
| `omr` | OMR relay and School | Reader and timestamp with sheet marks or an NFC tap. School also announces print and scan outcomes on this topic | School processes sheets and refreshes day evidence on `scan-*` outcomes. NFC ingress handles taps | Read saved results again. A missed input has no bus replay. A tap must be made again |
| `fitness` (`ble_device_status`) | Fitness controller through client ingress | Bridge status, configuration state and device reports | Fitness watches the bridge and expected devices. It accepts only this type from source `fitness` | The bridge reports every five seconds by default. The watch checks for silence after a first report |
| `piano.lesson.completed` | Playback, when a piano lesson video is finished | person | Economy settles the week; School rereads the day | Hourly payout check |
| `piano.school-challenge.completed` | Piano | learner | School rereads the day; Rewards Board refreshes | The next read of the day |
| `economy.coins-changed` | Economy | `userId` (one trimmed person ID, never blank) and `reason` | School and Fitness update the balance they show | The next read of the balance |
| `state-gates` | State Gates | gate, subject and revision | School, Economy and Home Assistant react to the new state | Read the current state; see [State Gates events](../state-gates/api-and-events.md) |
| `trigger:<location>:<modality>` | Device Dispatch | trigger, `receipt`, `effect` and a public code; never the person or an error message | Home Assistant bridge forwards a confirmed effect of an exposed trigger | Nothing: the tap is over. See [Trigger events](../trigger/events.md) |
| `fitness.identity.detected` | Fitness, for the fingerprint reader | person and the time of the scan | Emulator opens that player's 10-minute window, measured from the scan | The player scans again |
| `location` | Location | person, batch, point and event counts and newest point time, never coordinates | Nobody in this repository today | The next read of the timeline |
| `donow` | DoNow | the dispatched job | School follows a job it asked for | The job's own record |

The `omr` relay can use a reader-specific topic. School's print listener includes configured reader topics.
The assessment and NFC inputs shown here subscribe to the default `omr` topic. Relay diagnostics and print notices
share that channel. The `fitness` channel also carries live samples, launch commands and balance notices.
The status row describes only the bridge report.

The hourly payout check settles the current week for every learner, and last week's until Wednesday. The Rewards Board
also drops its kept answer after 60 seconds.

### `fitness.session.ended`

Fitness builds it with `endedPayloadFor`. Optional fields are left out when they do not apply, never sent as `NaN` or
null. A subscriber must work without them.

| Field | Present | Meaning |
|---|---|---|
| `sessionId`, `learnerIds` | always | the session and everyone in it |
| `endMs` | always | when it ended |
| `finalized` | always | `true`: ended by hand, final now |
| `startMs` | when known | when it started, taken from the duration if the record has no start. It decides the week the workout pays into. Without it Economy uses `endMs` |
| `eligibleAtMs` | when not `finalized` | when the session becomes final if nobody resumes it. Fitness owns the resume window. A subscriber waits for this time and never copies the window |
| `householdId` | when the publisher names it | whose session it is. Economy ignores a fact that names another household. A fact without it belongs to the household the bus serves |

A changed fact for the same session (a new end, start or roster) is news and settles again. An identical one within a
minute is ignored. An event that is neither final nor carries `eligibleAtMs` settles at once: Economy pays only what the
workout evidence calls final, and the hourly check pays the rest.
