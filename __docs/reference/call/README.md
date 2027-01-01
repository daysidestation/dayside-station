# Home Line Call System

Open `/connect` to browse screens with video calling enabled. The directory does
not request camera or microphone access. Choose a screen for its preview at
`/connect/call/<device-id>`, or use `/connect/call` to preview before choosing.
The original `/call` link remains an alias for that picker. A destination URL
preselects a screen. Press Call to ring it. Native shortcuts can still pass
`window.daysideCallTarget` to start a call after choosing a room in the phone app.

Home Line is an unauthenticated, one-to-one LAN WebRTC call between Dayside Connect and
the TV `videocall` screen. Media remains peer-to-peer. The backend controls an
in-memory call lease, device wake/recovery, signaling authorization, and safe
restoration. No STUN or other outside server is asked anything. There is no TURN service, group calling, recording, or durable
call-history store.

A call is two ends talking. Several people on several screens, sharing activities with or without a call, are a
[gathering](../gathering/README.md).

## Call authority

`CallLeaseService` permits one non-ended lease per TV. `POST
/api/v1/homeline/calls` captures the TV's power and content state before any
device action and returns an unguessable `homeline-call:{callId}` topic plus a
memory-only phone credential. A second caller receives `409 DEVICE_BUSY` and
does not wake or change the TV.

There is no user provisioning, no sign-in and no identification. Home Line is a
tin can on a string: two ends, and whoever picks one up can talk into it. The
access boundary is the network — the house LAN or the VPN — not anything in the
call code, and `/call` is deliberately served ungated.

A caller still gets an identity, but only so the lease has an owner: an
unidentified local request is `trusted-local-network` (the same anonymous
identity the state-gates ingress adapter uses), which is what stops a stray tab
from ending a call it did not place and lets a phone that refreshed mid-call
resume its own. A JWT is honoured if one happens to be present, giving that
caller a distinct owner, but nobody is ever asked for one.

A request that is not local is refused and logged as `homeline.call.denied` with
`cause: off_network`. Behind the reverse proxy every request presents a private
peer, so in practice this refuses nobody. A caller the composition's `canCall`
check rejects gets 403 `CALL_FORBIDDEN`, logged with `cause: no_permission`.
The TV bootstrap route is stricter: it
requires a local request whose `X-Dayside-Device` is `fleet:<deviceId>` — the
name a rendered screen takes from its own served config
(`websocket.guardrails.device`, published by `useFleetDeviceIdentity`) — then
rotates to its short-lived call credential. Anonymous `browser:`/`ephemeral:`
tokens can never match. A refusal is logged as `homeline.join.denied` with the
declared value.

## The shared calling capability

`__capabilities/calling` holds what every call uses: the lease, call signaling, the peer connection, media health
and the volume hold. Each owner adds its own kinds of call when the station is composed (`createCallLease({ kinds })`):

| Kind | Owner | What it does |
| --- | --- | --- |
| `call`, `screen` | Home Line | Opens a page on the screen and restores the screen afterwards (`view`) |
| `lesson` | Piano | Rings a page that is already open and leaves it as it is (`ring`) |
| `visit` | Instruct | Opens `visit/<device>` on the screen, which rings there, and restores the screen afterwards (`view`). A page already open there that takes calls is asked first (`openPage`); if it joins, the call becomes a `page-visit` |
| `page-visit` | Instruct | Rings a page that stays open, such as the gym's, and shows the visit over it (`ring`) |

A kind with `ring` reads no prior state, loads nothing and restores nothing. `useCallLine` is one end of a call between
two open pages: every channel is agreed at the start, so a microphone or camera can come and go, and small messages
travel over the same connection. `useCaller` is the end that places such a call: it reserves, rings, gives up and hangs
up. `screen-media.mjs` opens a household screen's own camera and microphone. A called page that opens something else gives
`CallSession` a `useCapture` hook, which answers `{ voice, camera, problem }`. It runs only once someone has answered.

The parts, and who owns them:

| Part | Owner | Says or does |
| --- | --- | --- |
| Lease, credentials, stage ledger | the station (`server/application`, `portable/stageLedger.mjs`) | Who is in the call, what is open, where it is, who leads and how it shows |
| Session (`browser/session`) | Calling | One end's connection, microphone, camera, messages and voice, whatever the call looks like |
| Stage (`browser/stage`) | Calling | Keeps the open item running, and moves it between the places that can show it |
| Shell, console, host (`browser/shell`, `console`, `host`) | Calling | The full call, the caller's page, and the way for an app to take a call |
| Stage providers | the app that owns the material | How an item is picked, drawn and moved |
| Join of the two | `frontend/src/composition` | `stageProviders.js`, and which page takes calls |

Calling imports no app. Both ends speak through the station, and each message is checked there against the sender's credential:

| Message | From | Carries |
| --- | --- | --- |
| `stage.change` | either end | One request: open or close an item, move its place, hand over the lead, or change how it shows |
| `stage.now` | the station | The whole numbered stage, after every accepted change and to an end that comes back |
| `report` | the called end | Answered, camera and microphone, the app and its places, how the call shows, levels |
| `level.set` | the caller | Another level for one source that the report named |

There are two varieties. A call either has **the screen to itself** (`visit`: the station loads the page, rings there and
puts the old content back) or comes to **a page that stays open** (`page-visit`, `lesson`). On such a page it shows as the
full call over it, or inside the app when that has room, and it can change between the two while it lasts.

### Add a stage provider

1. In the app that owns the material, write one object in its `browser/stage.mjs`, in the shape that
   [`providers.mjs`](../../../__capabilities/calling/portable/providers.mjs) describes. Load `View` and `Picker` lazily.
2. Decide what the place is: small, complete and checked by `readPlace`, because it comes from another device. Material
   with a server of its own puts only an id on the stage and follows it in `useLive`.
3. Draw with your own styles. The shell and the pages around the stage style only their own controls.
4. Add one line to [`stageProviders.js`](../../../frontend/src/composition/stageProviders.js), and the entry to
   `tools/scripts/owner-entry-policy.mjs`. The list's test checks it. Nothing in Calling or Instruct changes.

| Provider | Place on the stage | Who moves it |
| --- | --- | --- |
| `library.book` | `{ page }` | whoever leads |
| `library.video` | `{ playing, position, at }`, see [below](#a-video-watched-together) | whoever leads |
| `fitness.sets` | exercise, count and sets done | whoever leads |
| `instruct.timer` | the moment it ends, or what is left | whoever leads |
| `games.chess` | open; the [chess server](../gaming/live-chess.md#in-a-call) has the board | whoever's turn it is |
| `homeline.screen` | open; the picture has [its own connection](#a-shared-screen) | nobody |

### Let an app take a call

Wrap its page in [`PageCalls`](../../../__app_modules/learning/instruct/browser/visit/PageCalls.jsx) in composition, give
the device `visits:`, and call `useCallHost` with `<InCall>` where the caller belongs
([more](#an-app-that-takes-the-call-into-its-own-page)). An app that does neither still gets the full call over it.

### A teacher's call to a piano

1. Instruct reserves the piano (`POST /api/v1/instruct/calls`) and rings it (`/calls/ring`). Only Instruct can place this
   kind; `POST /api/v1/homeline/calls` refuses it.
2. The station lights the tablet's screen and repeats a `lesson-call` message on `homeline:<device>` every two seconds
   until the page joins, someone refuses or the time runs out.
3. The page joins through the same `join-active` route as a TV, naming `{ kind: 'lesson' }`. `rejoin: true` takes back
   only a call this device already answered, and `decline: true` refuses it.
4. The teacher's end is the ordinary [console](#the-callers-page) with the two keyboards as its content. At the piano the
   call is always inside the piano's page (`canShell: false`): the teacher's portrait or picture beside whatever is open,
   with a ring round it while they talk.
5. Notes, the pedal and each side's state travel on the call's data channel
   ([`messages.mjs`](../../../__app_modules/learning/piano/portable/lesson-call/messages.mjs)).

The piano sends back every note and pedal move it is given, usually within a tenth of a second and, when the Bluetooth
link stalls, several together seconds later. `guestNotes.js` recognises a returned note by its key and exact velocity for
ten seconds and drops it before a game, take, grade or recording reads it. When the line ends, held notes and the pedal
are released.

What the learner has open travels as data ([`view.mjs`](../../../__app_modules/learning/piano/portable/lesson-call/view.mjs)):
the MusicXML once, in parts, then the bars, hands and cursor each time they change. The teacher's page engraves them with
the learner's own components.

A video travels the same way: which one, whether it plays, where it is and how fast, at every change and every five
seconds. The teacher's page plays its own copy of the file, always muted (the learner's room has the sound), and jumps
when it is more than 0.75 seconds apart. It asks the station for the video's `info`, never `play`, so looking does not
count as watching. The teacher's play, pause and seek go to the learner's player, and the copy follows. A call that
starts while a video plays pauses it, and it stays paused after the call until somebody plays it.

The tablet's microphone is opened without echo cancellation, noise suppression or gain control. Asking for them puts
Android in phone-call sound, which moves the page's sound from the Bluetooth speaker to the tablet's own. Instead the
microphone is turned down while the teacher's voice is heard (`roomMicrophone.js`).

The teacher's own piano is in the room with the teacher's microphone, and the learner's piano already plays those keys, so
each note would be heard twice. The teacher's page knows when a key of a MIDI keyboard goes down and holds its microphone
back while those keys sound (`teacherMicrophone.js`). A sound louder than the keys explain is taken for talking and opens it
([`voiceOverKeys.mjs`](../../../__app_modules/learning/piano/portable/lesson-call/voiceOverKeys.mjs)). Talking at about the
level of the playing, or under it, is not told apart and is held back with it. With **Only lights their keys** the microphone stays open,
because then it is how the learner hears the playing. `piano-tutor.ended` counts both: `keysHeldBack`, `voiceOverKeys`.

#### What a lesson call records

| Event | Says |
|---|---|
| `lesson-call.speaker` | Whether the sound leaves by the Bluetooth speaker, Android's sound mode and the volume. A warning when it does not |
| `lesson-call.summary` | The learner's and the teacher's notes, how many came back, how many late and the slowest, how loud the teacher was there |
| `lesson-call.video-paused` | The call began and paused this video, and where |
| `lesson-call.video` | What the teacher asked of the video, and whether it was still open (`done`) |
| `piano-tutor.video-unavailable` | The teacher's page could not show its copy. The controls still work |
| `lesson-call.score-sent` | The piece sent to the teacher and its size |
| `call-shell.voice-blocked`, `call-console.voice-blocked` | The browser refused to play the other end's voice |
| `piano-tutor.ended` | Notes sent and heard, views received, how hard the teacher's keys strike there |
| `call-line.quality` | A warning when sound is lost, slow or not arriving, and a line when it is good again |
| `call-line.summary` | For the whole call at each end: seconds, worst loss, delay and jitter, whether sound was heard and sent |

`midi.out.note` carries `from: teacher` for a teacher's note.

### An instructor's visit to a screen

Only Instruct can place this kind. The screen joins at once but sends nothing until someone answers there: its camera
and microphone are not opened before that. The [station ledger](../../../__capabilities/calling/portable/stageLedger.mjs)
keeps the open item, place, leader and layout. It sends both ends a numbered copy after each accepted change.
Each end uses the [provider](../../../__capabilities/calling/portable/providers.mjs) to check and draw the item
and its place, such as a page, a count or the moment a timer ends.

### The shell

[`CallShell`](../../../__capabilities/calling/browser/shell/CallShell.jsx) draws a call that has a screen to itself.
Composition gives it the providers. It has three controls: mute, leave and one choice of layout.

| Shown | Choice | What it looks like |
| --- | --- | --- |
| Nothing open, or only the faces | **Side by side**, **One large** | Two equal pictures, or the whole of theirs with yours small in a corner |
| Something open | **Faces**, the material and faces, the material only | The faces beside the material (under it on an upright screen), or none. With the material alone the buttons go after five seconds and come back at a touch or a key |

The choice shows what the station accepted, never the press. The voice plays outside the layout, so none can stop it.
A person without a camera has their portrait, and a ring marks who is speaking. On a remote, OK answers, the arrows go
round the buttons, and Back pressed twice leaves. While this end leads material that turns with the arrows, left and
right go to the material and up and down reach the buttons. **Connecting** and **Reconnecting** show at the top, and the
material still moves during both.

With the material alone on the screen, the key that brings the buttons back presses none of them, and turning a page
leaves them away. Muting is kept for the call across a reload. A camera or microphone that did not open is named on the
screen. When the call ends from the other end, or the line is lost, the page says so for four seconds first.

A ring over a page that someone is using takes the keys only after a pause, and never from someone who is typing.

### An app that takes the call into its own page

A page that stays open is wrapped in [`OpenPageCalls`](../../../__capabilities/calling/browser/host/OpenPageCalls.jsx).
The app inside says what it can do, and draws the call itself:

- `useCallHost({ app, places: { main, compact }, canShell })`: `compact` is room for the caller, and for a small item such
  as a timer. `main` is room for any other item. `canShell: false` forbids the full call, as an emergency does.
- `<InCall>{call => …}</InCall>` draws only while the app shows a call, from the ring on. Inside it `useCall`,
  `useCallReport`, `useSpeaking` and `CallStage` are those of the call.
- `useCallCovers()` says that an answered call lies over the whole app, for an app with something that should wait.

The app and the call never mount each other again. The caller asks for the app or the full call. The page does what it
has room for and reports it: without an app, or without a place for what is open, it is the full call. Where the app
forbids the full call and has no place either, as beside a chess game, the caller's page says so and opens nothing. The voice, the
microphone and the camera belong to neither, so nothing stops when the call moves. What plays by itself on the page dips
while the caller speaks, and an instrument that someone plays there does not ([`useDuckWhile`](../../../__capabilities/audio-mix/browser/runtime/useDuckWhile.js)).

#### Fitness

[`FitnessCall.jsx`](../../../__app_modules/wellness/fitness/browser/call/FitnessCall.jsx) joins Fitness to a call. The
caller is a card among the riders: above the heart rates beside a video, under the menu on every other page, and in a
corner while a video, a game or a chart fills the screen. A ring, and anything that has to be read, is also in the corner,
because the place under the menu has no room for words. Only the best place on the page draws it. A tap on the picture shows **Mute**
and **Leave the call** for five seconds.

What the caller opens takes the video's area, beside the sidebar. The video pauses under it, and under a full call, and
goes on from the same second once nothing holds it, unless someone had paused it before. If the riders unlock it
meanwhile, it plays with sound after that; an emergency keeps it paused until it is over. A timer is small beside the caller's picture until the caller chooses the
timer only. Heart rates, locks and the emergency stop work as without a call. During an emergency `canShell` is false.

#### The other apps

- **Piano** takes a lesson into its header, beside the learner's work. See [above](#a-teachers-call-to-a-piano).
- **Chess on the tablet** puts the caller at the partner's place, and the board stays
  ([live chess](../gaming/live-chess.md#in-a-call)). While no game is on, the child's page gets the full call.
- **Instruct** only places calls. Its page is the caller's page.

### The caller's page

[`CallConsole`](../../../__capabilities/calling/browser/console/CallConsole.jsx) is the caller's end. It gets the
providers and, as children, whatever offers things to open (`open(item)`), such as Instruct's lineup. **Their screen**
holds the layout, the size of what is open and, while the screen can do both, **In Fitness** or **Full call**. Each shows
what the station or that screen answered.

### Levels at the other end

The called page reports a level for the caller's voice, which starts at full for every call, and one for each thing that
sounds there, by the name a person
knows, such as a shared screen. The caller may ask for another level. It is an adjustment that the page holds in memory
([`callAdjustments.js`](../../../__capabilities/audio-mix/browser/runtime/callAdjustments.js)): it is never saved, a
change made on the device itself ends it, and it is gone when the source stops or the call ends.

Pausing keeps the level. The caller's own page has the same control for what plays there, such as their copy of a video,
and it dips too while the called person talks.

### A video watched together

[`useWatchTogether.js`](../../../__app_modules/media/media-library/browser/visit/useWatchTogether.js) keeps two copies in
step. Each end plays its own through the shared Player, as an auxiliary one, so nobody's progress changes. Whoever leads
writes `{ playing, position, at }` on each press and every four seconds. The other end jumps when it is more than 0.75
seconds off, and learns how long a jump takes on its stream. A leader whose stream stalls says nothing until it moves again,
so nobody is pulled back meanwhile. The content filter works at each end: a skipped scene stays skipped, and a card holds
the picture. An auxiliary Player shows no opening scene. `at` is on the leader's clock. How far the two clocks are
apart is measured from the places that arrive, so a device with a wrong clock is in step after the first one. The video
stops just short of its end, because a Player that ends puts it away.

### A shared screen

A shared computer screen is one of the providers. It is a second connection with its own topic and credentials
([`AttachedShares.mjs`](../../../__capabilities/calling/server/application/AttachedShares.mjs)), one for each call, opened
with `POST /calls/:callId/share` and the call's own credential. It holds no device: it cannot wake, load, restore or
release a screen. It ends when it is stopped, when another item takes the stage, when either page leaves and when the call
ends. The share's id is also its item's opening. One that never reached the stage gives way to the next.

| Event | Says |
|---|---|
| `call-console.opened` | What the caller opened |
| `call-console.ended` | Things opened, moves made in them, both sound levels and whether anyone answered |
| `call-session.calling`, `call-session.failed`, `call-session.ended` | The caller placed a call, could not, or it ended, with the reason |
| `call-session.microphone-failed`, `call-session.camera-failed`, `call-session.media-failed` | A device did not open, at the caller's or the called end |
| `call-stage.provider-failed` | Something on the stage broke. The call went on without it |
| `watch-together.opened`, `watch-together.closed` | One end's copy of a video |
| `call-shell.ended` | The screen's end, with the reason it ended |
| `call-shell.voice-blocked` | The browser refused to play the voice |

## Calls from the Mac app

The app's own window opens `/call`. When the person already pressed a room in its panel, the app sets
`window.daysideCallTarget` to that device's id before the page loads, and the page rings it once the camera is ready.
There is no URL form, so a link cannot start a call.

## The phone surface

`/call` is a fixed phone UI: it occupies the viewport exactly, does not scroll,
and locks pinch-zoom while mounted (restored on unmount, so no other app
inherits it).

Every size is multiplied by `--u`, a scale the component sets from the layout
viewport width (`innerWidth / 410`, clamped to 1–3). This exists because a
browser in **"Desktop site" mode ignores `width=device-width`** — that is the
point of the mode, and no meta tag overrides it. It lays the page out at 980 CSS
px and zooms the result down to fit the glass: measured on a real phone at
980x1747, DPR 3, visual scale 0.37, which rendered a 52px button at roughly
three millimetres. Sizing in fractions of the viewport makes the physical result
the same either way, so the screen does not depend on a browser setting nobody
should have to know about. `--u` is 1 on a normal phone. `call.surface` reports
`layoutScale` and `desktopMode`. The caller's own camera is the surface — it takes every pixel the
controls do not — and the same two bands carry the lobby, the connecting state
and the live call, so nothing jumps between them.

In a live call the TV's picture joins above the self-view at exactly its own
shape: a landscape band across the top of a portrait phone, sized from the
remote video's `videoWidth`/`videoHeight` (`--remote-aspect`, 16:9 until the
first frame, capped at 55% of the height). The self-view keeps everything
else, so it stays the portrait picture it was in the lobby, only shorter. It
must never become a fixed-height strip: `object-fit: cover` fills a wide strip
by cropping a portrait face to a letterbox. Sideways (landscape, height ≤ 500px) the two pictures split the
free width evenly. `media.remote.dimensions` logs the far end's size whenever
it changes.

Colours come from the design-system tokens (`AppThemeProvider`, pack `home`);
the stylesheet defines no raw values. Green marks the one action that places a
call, red marks leaving or ending, and nothing else is coloured. Chrome icons
are inline SVG rather than unicode, so an unsupported codepoint in a kiosk
WebView cannot silently erase an affordance; the per-device icon is whatever
`icon:` in devices.yml declares.

A screen is never labelled with its id. `name` in devices.yml is the label; a
device missing one is humanised (`yellow-room-tablet` → "Yellow Room Tablet")
and reported in `devices.loaded`'s `unnamed`, which is the cue to enrich the
config rather than leave a slug on screen.

## Who can be called

A device is offered as a call target only if it declares `video_call: true` in
`devices.yml`. It is a declaration, never an inference: `content_control` is
what every kiosk panel in the house has, so deriving eligibility from it offers
screens that have no camera or microphone. Anything silent is not a call
target. `GET /api/v1/device` reports it as `capabilities.videoCall`, alongside
the `name`, `location` and `icon` a picker needs to name the device to a person
rather than showing its id.

The setup lease expires after 180 seconds. A confirmed hard recovery may extend
that setup window once. Participants send five-second heartbeats; an active
lease ends when either participant is stale for 20 seconds. Active calls
otherwise have no duration limit.

The API surface is:

- `POST /calls` — reserve a TV for a caller on the home network.
- `POST /calls/:callId/wake` — run one correlated wake/load dispatch with its
  deferred retry disabled.
- `POST /devices/:deviceId/join-active` — local TV bootstrap; the request's
  `X-Dayside-Device` must be `fleet:<deviceId>`. Refusals log
  `homeline.join.denied`.
- `POST /calls/:callId/resume` — same-caller refresh recovery and phone
  credential rotation.
- `POST /calls/:callId/recover` — one soft reload, or one explicitly confirmed
  hard recovery.
- `POST /calls/:callId/end` — idempotent teardown and prior-state restoration.

Routine teardown never forces device power. It restores known prior content
when possible, powers off only when this call turned on a previously off TV,
and leaves the TV on when prior state is unknown or cannot safely be restored.

## A shared screen

`/share/screen` (`browser/screen/ScreenShare.jsx`) shows a computer's tab, window or screen on a household screen. It is
the same lease, credentials and signalling as a call, one way, reserved with `kind: "screen"`:

- The computer takes the `phone` role and sends. The screen takes the `tv` role, never opens a camera or microphone, and
  shows the picture in the `screen-view` app (`browser/screen/ScreenView.jsx`).
- The screen is opened with `display=app:screen-view/<deviceId>`, which any page of the screen framework answers.
  `GET /api/v1/device` marks those devices with `capabilities.screen`, and only they are offered.
- The TV's volume is left alone: not held, and opening the view sets no default level (`keepVolume` in the load).
- The picture is sent at up to 1920×1080. A busy computer sends fewer pictures a second, never smaller ones, so text stays
  readable.
- The screen reports `media-verified` at its first picture, because a page that sits still sends almost nothing after it.
- One lease per screen still holds: a call and a shared screen cannot be on the same one. At the end the screen gets back
  what the lease recorded, by the rules above.
- A station restart does not interrupt the picture. The screen also hears the computer close the connection, without the
  station, and goes back to its page a few seconds later.
- The connection is rebuilt once when it fails, then the share ends and says so.

There is no relay, so both ends must be on the home network. Follow one share with
`_time:1h AND (_msg:"screen-share" OR _msg:"screen-view" OR _msg:"homeline")`; `kind` tells it from a call.
`tests/runtime/device/screen-share.runtime.test.mjs` runs both ends over a real connection.

## Phone state machine

`callMachine.js` is the pure visible-state reducer. `useCallController.js` owns
the active attempt, abort controller, timers, lease requests, signaling, media
verification, and bounded recovery. Late events with another `attemptId` are
ignored.

```text
booting -> idle -> reserving -> probing -> waking -> waiting_tv
                                        \-> negotiating -> verifying_media
                                                           |-> connected
                                                           |-> degraded
                                                           \-> recovery_prompt

connected/degraded -> reconnecting -> recovery_prompt
any active setup/call state -> ending -> ended
reservation conflict -> occupied -> idle
unrecoverable error -> failed -> idle
```

Every setup state is bounded by a clock. `waiting_tv` expires after 45 seconds
(75 after a cold wake) and `negotiating` after 20. Both expiries climb the same
ladder: the first spends the attempt's single automatic soft recovery (the TV
call page is reloaded and the handshake restarts), the second opens the
recovery prompt with a reason that names what the TV failed to do —
`tv_unavailable` when it never joined, `tv_no_answer` when it joined and never
answered an offer. The prompt's copy reflects that reason. An expiry is never
recorded as a caller decision; `user_cancelled` only ever means the caller hung up.

There is no one-device auto-start. The user must tap Call after media preview is
ready. Entering teardown aborts HTTP, clears timers, unsubscribes signaling,
closes the peer connection, and ends the server lease. Wake orchestration also
checks the lease cancellation token between device steps, so an ended attempt
cannot continue into preparation or content loading.

## TV volume and the caller's mute badge

The server holds the TV's volume around a call
(`server/application/CallVolumeHold.mjs`, wired into `CallLeaseService`). The
TV page does no volume work, so a page that dies mid-call cannot leave the TV
ducked. Only kinds with `holdsVolume` do this: a visit from Instruct
plays at the screen's everyday volume.

- **Hold.** When the lease goes `active` (both sides `media-verified`) the
  server reads the TV's level through the device fleet volume service (the one
  behind `GET /api/v1/device/:id/volume`, so caps and boost windows apply),
  keeps `{ deviceId, preCallVolume, callId }` and ducks to 5. Logged as
  `homeline.volume.held` `{ deviceId, callId, preCallVolume, duckLevel, source }`
  (`source`: `read`, `inherited` or `unknown`). A reconnect that re-verifies
  media in the same call keeps the first reading.
- **Restore.** On lease end (hang-up, `participant_stale`) or when the TV has
  sent no heartbeat for 60 s (`tv_heartbeat_lost`), it writes the pre-call level
  back (50 only when the pre-call read failed) and reads again to confirm within
  2, or within one step on a device with fewer steps. Logged as `homeline.volume.restored` `{ from, to, readLevel, confirmed,
  reason }`; a write or confirming read that fails logs
  `homeline.volume.restore_failed` `{ to, readLevel, reason, error }`. A
  pre-call level above the everyday cap (a boost that lapsed mid-call) comes
  back at the cap: the confirming read is checked against the applied level and
  the event carries `requested` and `capped: true`. On a lease end the volume
  is restored before the lease's own device restore, so it is never written to
  a TV the lease is powering off.
- **Order.** The restore waits for an in-flight duck, so a call that ends before
  the duck write lands still returns to the pre-call level; a call released
  before the duck never ducks at all.
- **One record per device.** A call that starts while the previous call's
  restore is in flight waits for it. If that restore did not land, or an older
  hold was never released, and the TV now reads about 5 (or cannot be read), the
  new call inherits the earlier pre-call level rather than taking 5, provided
  that hold is recent. A release names its call, so
  a late release of an old call never restores over a newer one.
- **Age limit.** A hold is recent for 10 minutes
  (`HOMELINE_VOLUME_HOLD_MAX_AGE_MS`) after its call was last known alive: the
  duck, then each TV heartbeat. An older hold is never put back. At boot, or
  when a new call finds it, the record is dropped with no volume write and
  logged as `homeline.volume.hold_expired` `{ deviceId, callId, ageMs,
  preCallVolume, during }` (`during`: `boot` or `new-call`), and the new call
  takes the TV's present level as its pre-call level. A record whose age is
  missing or unreadable counts as old (`ageMs: null`).
- **Failed restore.** A call that ends while the TV is off keeps its record.
  Nothing retries it on a timer; only a restart or a new call within the age
  limit uses it. The TV can therefore stay at 5 until someone turns it up.
- **Page reload.** TV heartbeats (every 5 s) keep the hold; a reloaded page that
  rejoins and resumes heartbeating within 60 s keeps the TV ducked while the call
  continues. The lease's own 20 s participant-stale rule still applies: a reload
  that outlasts it ends the call, and the call end restores the level. On the
  backstop path only: when the 60 s `tv_heartbeat_lost` restore has already
  fired and the TV page then comes back into the same call, the hold is not
  re-taken, so the TV stays at its full pre-call level for the rest of that call.
- **Backend restart.** Each ducked hold `{ deviceId, preCallVolume, callId,
  heldAt }` is also written to the household data file
  `homeline/volume-holds.yml` (`server/adapters/YamlCallVolumeHoldStore.mjs`)
  before the duck write, and removed when its restore is confirmed or it
  expires. While the TV heartbeats, `lastAliveAt` is added at most once a
  minute, so a long call that is live at the restart still counts as recent. No
  call survives a restart (leases live in memory), so a record still on disk at
  boot belongs to a call that is gone: the server restores a recent one at once with the
  same confirming read and logs, `reason: 'boot-leftover'` (boot count in
  `homeline.volume.leftovers`). A boot restore that does not land keeps the
  record, and a new call on that device follows the one-record rule above: it
  waits for the boot restore and inherits the leftover level instead of reading
  5. A store write that fails logs `homeline.volume.store_failed` and the call
  goes on with the in-memory hold.

`mute-state` carries `{ audioMuted, videoMuted, seq }`. `seq` is monotonic
(`Date.now()`-floored, so it also rises across a phone reload). The phone
re-sends its last state with a higher `seq` when the TV signals a remount (its
`waiting`), and when the phone's control socket reconnects (resume, recover).
The TV keeps the highest `seq` and ignores an older one; a message without
`seq` (older phone build) is applied as before (`call/muteSeq.js`).

## Signaling and recovery

Each signaling envelope carries `callId`, `attemptId`, `role`, `peerId`,
`revision`, `sequence`, `type`, and `payload`. The event bus accepts a call-topic
subscription only after `homeline-authorize`; wildcard subscribers never
receive call messages. Credentials are removed before relay. Socket reconnect
reauthorizes the exact subscription and starts a fresh handshake. Signaling is
ephemeral and never enters the generic WebSocket reconnect queue; a message
that finds the socket closed is dropped and recorded as `signaling.dropped`
(warn, with the type and sequence), so a lost offer or answer is visible in the
log store rather than inferred from silence.

The phone answers every fresh `waiting` from the TV with a fresh offer on the
current revision until an answer for that revision has been accepted. The TV
sends `waiting` once per (re)subscription, so this is self-throttling; the
server accepts a repeated offer at the same revision as long as its sequence
number rises. Once an answer is in, a stray `waiting` from a TV socket flap is
ignored so that it cannot tear down an ICE attempt that is about to succeed —
if that attempt fails, the recovery ladder below takes over on a new revision.
Each offer is logged as `signaling.offer` with whether the socket delivered it.

ICE candidates are scoped to a peer revision. After five seconds disconnected,
the phone performs one ICE restart with a ten-second deadline, then one full
peer rebuild on a new revision with a fifteen-second deadline. Exhaustion opens
the recovery prompt; it does not loop.

The server marks the lease `active` only after **both** peers have sent
`media-verified`; until then the call is inside its 180-second setup window,
and when that expires the lease is revoked and the TV restored to whatever it
was showing. Both sides therefore run the same media monitor and each reports
once per verified result per peer revision. If either report is missing, the
call is cut at three minutes.

An SDP answer is negotiation progress, not success. The media monitor requires
live inbound tracks plus increasing inbound RTP bytes, and increasing rendered
frames for video. After eight seconds both kinds yield `connected`, one kind
yields a persistent audio-only or video-only `degraded` state, and neither kind
opens recovery choices. WebSocket loss alone does not end healthy P2P media.

Hard recovery is never automatic. It requires the confirmation/countdown UI
and is server-capped at one attempt per lease. Preparation or reload failure is
reported as a failed HTTP response.

## Correlation and field triage

Operational events use the shared fields where applicable:

```text
callId attemptId dispatchId deviceId callerId phonePeerId tvPeerId state
previousState reason peerRevision recoveryRung elapsedMs outcome
```

Credentials, SDP bodies, ICE candidate bodies, and media/device secrets must
not be logged.

Start every investigation with the `callId`:

```text
_time:2h AND callId:"{callId}"
```

Useful narrower queries:

```text
_time:2h AND callId:"{callId}" AND _msg:"homeline.lease"
_time:2h AND callId:"{callId}" AND _msg:"homeline.recovery"
_time:2h AND callId:"{callId}" AND _msg:"homeline.signaling.rejected"
_time:2h AND callId:"{callId}" AND (outcome:"failed" OR level:"error")
_time:2h AND deviceId:"{deviceId}" AND _msg:"homeline.lease.conflict"
```

When a call never reached a lease at all, the lobby offered the wrong thing or
the caller was off the network. Neither has a `callId`, so start from the event:

```text
_time:24h AND _msg:"homeline.call.denied"        # cause: off_network or no_permission
_time:24h AND _msg:"devices.loaded"              # offered / withheld / unnamed
_time:24h AND _msg:"call.surface"                # viewport, DPR, zoom, orientation
_time:24h AND _msg:"media.remote.dimensions"     # the TV picture's size, per change
_time:24h AND _msg:"connection-state"            # peer connection, warn on failed
```

`devices.loaded` names the devices offered and the near misses withheld, so a
wrong lobby is answerable without reading config; `unnamed` lists any device
shown under its raw id because `devices.yml` declares no `name`. `call.surface`
records the screen the caller actually used — a report about an unusable layout
can be checked against the viewport it happened on.

When the phone reaches `waiting_tv` and stays there, the TV woke but never
joined. The TV must publish its fleet name and hold the camera permission:

```text
_time:24h AND _msg:"homeline.join.denied"        # declared: what the TV sent
_time:24h AND _msg:"lease.join.failed"           # the TV's own view of the same
_time:24h AND _msg:"webcam.access-error-final"   # TV getUserMedia refused
```

- `homeline.join.denied` with `declared: browser:…` means the screen is not
  publishing its fleet name (see [Call authority](#call-authority)).
- `webcam.access-error-final` on the TV means the kiosk WebView was refused
  the camera: check the app's `webview.allowCamera` setting and the
  Android-level CAMERA grant for the kiosk app's package. The microphone
  reaches the call through the app's native mic bridge (`mic-bridge`; see
  `__docs/reference/integrations/audio-bridge.md`).

When the phone reaches `negotiating` and leaves it with `tv_no_answer`, the TV
joined and sent `waiting` but never answered an offer. If the server holds no
`homeline.signaling.offer` for the call at all, the phone never sent one:
look for `pc-reset` on the phone right after `pc-created`, which means
something closed the peer connection while the offer was still being built
(Chrome never settles `createOffer` on a closed connection, so nothing else
will say so). Read the attempt from
both ends:

```text
_time:1h AND _msg:"call.negotiate.timeout"      # connectionState at expiry
_time:1h AND _msg:"signaling.dropped"           # the socket ate a message
_time:1h AND _msg:"signaling.offer"             # delivered:false = never left the phone
_time:1h AND context.component:useWebRTCPeer    # the TV's pc-created, or its absence
```

- No `pc-created` on the TV means the offer never reached it, or it never ran
  the handler: check `signaling.dropped` on the phone and
  `homeline.signaling.rejected` on the server.
- `pc-created` on the TV with no answer on the phone means the answer was the
  message lost; the next `waiting` re-offers.

For a wake failure, follow the lease's `dispatchId` into `wake-and-load.*`
events. For a blank or partial call, compare `peerRevision`, signaling
milestones, and media-health changes. For teardown, require a `homeline.lease.ended`
or expiry event and inspect its restoration `outcome`; `left_on` is intentional
when a destructive restoration cannot be proven safe.

The phone and TV also each write a durable 14-day session trace under
`media/logs/homeline-phone/` and `media/logs/homeline-tv/`. Use those traces
when a browser disconnected before it could ship its final WebSocket log batch.
Rejected signaling records only the safe lease fields, revision, and rejection
code; it never records SDP, ICE candidate, or credential payloads.
