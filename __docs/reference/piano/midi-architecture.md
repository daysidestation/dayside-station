# Piano Kiosk — MIDI Architecture, Compromises & Resilience Risks

How MIDI flows to and from the piano kiosk: the transports, *why* they are what they are,
the compromises, and the risks. On the tablet one client, the Dayside Station Android app's
`midi-bridge` capability, owns the BLE link in both directions (§2).

> **Scope note.** Everything here is about the **kiosk** (the tablet bolted to the
> piano, running the Dayside Station Android app). A non-kiosk client (a dev laptop with its own MIDI keyboard, e.g. a device that
> enumerates as `Digital Keyboard`) takes the Web-MIDI fallback path and is *not* part of
> the kiosk topology — its events share the backend logs via the proxy, which has caused
> misreads. Discriminate clients by User-Agent (SM-T590 / X11), never by the shared proxy IP.

---

## 1. Physical topology (as observed)

There is **one physical path** between the browser and the piano, and it runs through the
**JamCorder** — a networked DIN↔BLE MIDI relay (`midi-relay-01`, BLE MAC `aa:bb:cc:00:10:01`,
HTTP at `http://<jamcorder-ip>`). The piano connects to the JamCorder over **USB**; the
JamCorder bridges that to **BLE-MIDI** (and to its 5-pin DIN). Verified from the
JamCorder's own message counters (`GET /api/device-state/get` → `midiMsgCounts`):

```
  piano ──USB──▶ JamCorder ──BLE(midi-relay-01)──▶ tablet
        ◀─USB──           ◀─BLE──────────
  usb.in  = piano→JamCorder (notes played)     → routed to ble.out (to tablet) + uart.out
  ble.in  = tablet→JamCorder (voice/notes OUT) → routed to usb.out (to piano) + uart.out
```

Routing on the JamCorder is config (`/api/midi-io/settings/get`): `dinToBle`, `bleToDin`,
`usbToBle`, `bleToUsb`, etc. — all currently `true`. There is **no `bleToBle`** route (this
matters for OUT confirmation — see §5).

The tablet is the single BLE **radio**. On it, one client opens `midi-relay-01`: the
DaysideStation Android app's `midi-bridge` capability, through Android `MidiManager`. It
reads notes and writes output. The page reaches it through `window.dayside.piano`
(`subscribe` for notes and status frames, `send` for bytes). The browser must not open the
device over Web MIDI as well: that second client is what §4 warns about.

---

## 2. The two directions and their transports

Both directions go through the one client on the tablet:

| Direction | Path | Owner | Frontend surface |
|-----------|------|-------|------------------|
| **IN** (notes played → UI) | piano → USB → JamCorder → BLE → **`midi-bridge` reads** → `window.dayside.piano.subscribe` → page | the app | `usePianoBridgeNotes` → `feedNote()` → note store |
| **OUT** (voice/effects/notes → piano) | page → `window.dayside.piano.send` → **`midi-bridge` writes** → BLE → JamCorder → USB → piano | the app | `bridgeMidiOut.js` (`bridgeSendMidiAt`), used by `useWebMidiBLE`'s senders |

The app verifies OUT with the piano's own echo of a probe note (`outVerified` in every
status frame, `GET /loopback`). Off the tablet (no page bridge, a laptop with a MIDI
keyboard) the page falls back to Web MIDI for both directions.

### 2.1 Studio playback and recording run on the app's clock

A recorded take plays and records in the app, not in the page. The page uses
`window.dayside.piano.seq(method, arg)` (`pianoTransport.js`):

| Method | Argument | What the app does |
|--------|----------|-------------------|
| `seq.load` | `{id, part, parts, rows}` | Takes a take in parts of up to 2,000 rows (`[t, status, d1, d2?]`, channel messages only); the last part replaces the loaded take |
| `seq.play` | `{fromMs?, speed?}` | Plays from one anchor: each event is due at `anchor + (t - fromMs) / speed`, so errors never add up. Events due within 2 ms go in one write |
| `seq.pause` / `seq.stop` | | Note-offs for what it holds, sustain/sostenuto/soft back to 0 and expression to 127 |
| `seq.seek` | `{ms}` | Releases what it holds and restores pedal and expression at `ms`. Held notes are not re-sounded |
| `seq.speed` | `{speed}` | 0.25 to 4, keeping the position |
| `seq.status` | | The current `seq.state` |
| `rec.start` / `rec.stop` / `rec.status` | | Records every channel message with Android's event time; `rec.stop` answers `{rows, startEpochMs, durationMs, untimed}` |

The app reports on the page's note feed: `seq.state` (`state`, `posMs`, `anchorPosMs`,
`anchorEpochMs`, `speed`, `playing`, and `reason` when the app changed state on its own) on
every change and once a second while playing; `seq.ended` (`reason`: `end`, `stop`, `load`,
`release`, `link`, plus a `summary` of lateness, writes and dropped echoes); `rec.state`.

- **The page only draws.** `useStudioPlayback` follows the anchor
  (`pos = anchorPosMs + (Date.now() - anchorEpochMs) × speed`) and writes the take's notes
  into the note store at the times the app plays them. A slow frame draws late; the sound
  does not move. Playback notes never reach the note tap, so nothing records or grades them.
- **The page's lease.** Playback and recording belong to the page that started them. A
  navigation, reload or renderer rebuild stops both. The shim unsubscribing before it
  re-subscribes does not.
- **A failed write** pauses playback with `reason: 'link'`. Resuming is the page's call.
- **Echoes.** The piano repeats what it is sent. The app drops its echo of every note the
  sequencer plays (the note-on within 1.2 s and its note-off) before the note bus and the
  recorder see it, so recording during playback does not capture the playback. Notes the
  page schedules with `piano.send` are only timed, not dropped.
- **Take format.** A take saved with `v: 2` may hold `{t, type: 'cc', controller, value, ch}`
  events (the pedal); v1 takes are notes only and play the same way.
- **Without `piano.seq`** (outside the app, or an app build that lacks it) Studio
  plays the visual only and Record says to record on the piano.

### 2.2 Score and Composer playback use the same sequencer

Sheet music Listen and Composer playback run through `score/useScoreTransport.js`. With
`appClock: true` and the app's sequencer present, the transport loads the timeline's notes
as one take (`score:<n>`, channel 1) and plays it on the app's clock. The page keeps only
the visual plane: the cursor, the lit noteheads and grading still fire from its 100 ms
timer, anchored to the app's own anchor from `seq.state`. A frame that would move that
anchor by 250 ms or more is taken as stale and ignored.

- **Pre-roll.** Every take starts with 3 s of silence (`SEQ_PREROLL_MS`). A start planned
  on the audio clock is reached by starting that far inside the pre-roll, since the
  sequencer starts the moment it is told to. The count-in's go usually arrives a little
  after its planned beat; the app then starts that far into the music, so sound, cursor
  and grading keep one anchor (the notes in that gap are skipped, not played late). Seeks
  and resumes are sent in musical time plus the pre-roll.
- **Loops and swaps.** The focus-loop wrap is a seek. A new timeline while playing (tempo or
  part changes) is loaded and played on from the same position.
- **Stops.** Pause and stop release what the app holds, so the page's delayed second panic
  is skipped on the app clock: it could only cut keys a person is holding.
- **Fallback.** Outside the app, or when the app refuses the load or the play, the
  transport schedules on the page as before (400 ms lookahead with wall timestamps).
  `transport.clock` says which ran.
- **Telemetry.** `score.playback.stats` carries `clock` (`app` or `page`). An app run adds
  `score.playback.app` (Composer: `composer.transport.app`) with the app's own lateness
  (`late_p50`, `late_p95`, `late_max`), writes and dropped echoes.

### 2.3 Sequencer features (app 49 and later)

`seq.status` lists `features: ["keep", "open", "queue", "trim"]`. An older app answers
without the list, and the page (`hasTransportFeatures` in `pianoTransport.js`) keeps that
caller on the page clock.

| Command | Contract |
|---|---|
| `seq.pause {keep}` / `seq.stop {keep}` | `keep`: MIDI pitches the app leaves sounding (any channel). They are forgotten by the app; the page sends their note-offs. Without `keep`, everything is released. |
| `seq.load {…, open: true}` | An open take does not end at its last row. It keeps its anchor and waits for rows; its position runs past `durationMs`. May be empty. `stop` closes it. |
| `seq.queue {id, rows, end?}` | Appends `[t, status, d1, d2]` rows to the loaded take while it plays, sorted into what has not fired, on the same anchor. `id` must be the loaded take. Rows already due fire at once; the reply counts them in `late`. `end: true` closes an open take, which then ends after its last row. An open take drops rows long fired once 20 000 have gone. |
| `seq.trim {fromMs}` | Drops every unfired row at or after `fromMs` and adds, at `fromMs` (or now if later), note-offs for what would still sound there and resting values for chased controllers left away from rest. Reply: `removed`, `closed`. The anchor is kept. |

**Exercise demonstrations** (`modes/Exercises/useRunDemonstration.js`) run on the app clock
when the app has `keep`: `useScoreTransport` with `appClockRequires: ['keep']`. A key that
ends the coach's Listen sends `seq.stop {keep: [the child's pitches]}`: the app releases
every other demonstration note, and the kept pitches get their note-off from the page when
the child's key comes up (`releaseKept`) or on unmount. No panic on the app clock, since
the app's stop already released its notes. The app drops the piano's echoes of its own
notes, so the run never grades them. Telemetry: `exercise.demonstration.app`. Without
`keep` the lookahead path runs unchanged.

**The Producer** plans on its frame loop: bars, bar-boundary swaps, jumps, loop
wraps, metronome and count-in. Every event carries its due instant (its
origin plus `e.t`, not the frame that noticed it) through `router.noteOnAt/noteOffAt`. The
onboard tier hands timed notes to `producer/appClockOut.js`, which opens an empty open take
at the first note and queues each frame's notes in one `seq.queue` at due time plus
`APP_CLOCK_DELAY_MS` (120 ms). A frame up to that late does not move a note. The
onboard tier supports every channel or none, so the margin delays the whole mix alike;
the visuals lead the sound by it. Notes with no due time (pads, peeks) and program and
control changes still go straight out. Stop is still the router's panic: the onboard tier
ends the take (`seq.stop`) and then sends CC123. If the app refuses (no features, or
another mode loaded its own take), the tier sends directly until the next stop.
Telemetry: `producer.playback.app` on the take's `seq.ended`. The in-page synth tier
plays through Web Audio and stays on the page. `seq.trim` has no caller: the Producer
queues only notes already due, so a swap or a jump never has later rows to remove. It is
there for a planner that queues bars ahead.

---

## 3. Why the notes come through the app

Web MIDI in the tablet's WebView is not a dependable link:

- **BLE-MIDI connection flaps**: ~30 s dropouts logging `midi.access-granted` with no ports and
  `midi.no-input`, and ports left present but dead (`state:'disconnected'` yet still enumerated).
- **Reconnect races** between claimants on the one radio.
- **SysEx is refused**: `requestMIDIAccess({sysex:true})` → `NotAllowedError` (Chrome 151), so an
  effect-type change has no browser route at all.

Native `MidiManager` avoids all three: it runs outside the page's lifecycle and holds BLE
with wake locks. The `midi-bridge` and `synth` capabilities are described in the
[Android reference](../android/README.md).

Decisions that follow:

1. **Bridge first, Web MIDI as the fallback.** With `window.dayside.piano` present the page
   never arms a Web MIDI input (`PianoMidiContext` sets `acquireInput = bridge.unavailable`).
   A client with no page bridge reads Web MIDI directly.
2. **OUT goes through the bridge, SysEx included.** The page sends raw bytes with
   `window.dayside.piano.send(bytes, inMs)` (`bridgeMidiOut.js`), scheduled on the app's own
   clock; operators use `GET|POST /midi/send?hex=…&repeat=N`. `/status` reports
   `midiWrite:{open,lastError}`.
3. **Routing keys on reachability, not on the echo.** A bridge whose `outVerified` is false still
   carries every send. Falling back to Web MIDI there would open the second client of §4.
4. **`PianoMidiContext` drives Web MIDI's `connect()` off Web MIDI's own status.** The merged
   `status` reads `connected` as soon as the bridge is up, so keying on it would leave the
   output unbound off the tablet.

---

## 4. One BLE owner

Android keeps **one** `BluetoothGatt` for the JamCorder, shared by every app that opens it, and
allows one outstanding GATT operation at a time. When Chromium's Web MIDI and the bridge both held
the device, an acquisition racing a reconnect could stall an operation and block the queue behind
it: every write (all of OUT) was dropped while notifications (IN) kept flowing. Keys lit up and
voice changes vanished. Reconnects, a radio bounce and reboots of both ends did not clear it;
making Chromium let go did.

So on the tablet `useWebMidiBLE`'s `bridgeOwnsOut` skips `requestMIDIAccess()` and releases any
port taken during start-up (`relinquishWebMidi`; `useWebMidiBLE.bridgeOwnsOut.test.js`). Do not add
a second client. See the [piano kiosk MIDI runbook](../../runbooks/piano-kiosk-midi.md) §4 and §7.

Do not read the status board's `speaker.reconnects` as MIDI trouble: it counts the Bluetooth
**audio speaker** retrying. The MIDI link's count is `ble.reconnects`.

---

## 5. Health, and what each signal proves

- **`outVerified` is the only proof of delivery.** The app plays an inaudible note on a channel nobody
  uses and waits for the piano to echo it (`GET /loopback`). There is no `bleToBle` route on the
  JamCorder, so nothing short of the piano can answer.
- **`midiHealth`** in `PianoMidiContext` spans both directions:
  `{ in: 'bridge'|'webmidi'|'down', out: 'up'|'down', healthy }`. On the tablet `out` follows the
  app's `midiWriteOpen`; off it, the Web MIDI port's real `state`.
- **`state` describes the device; `connection` describes our handle** (Web MIDI only). A handle stuck
  at `connection:'pending'` swallows every send while `state` reads `connected`, so liveness is
  `isPortDelivering()` = connected and not pending.

Off the tablet a 2 s watchdog re-binds an output that is not delivering. After 3 failing ticks in a
row it re-acquires Web MIDI (`resetLink()`, logged as `midi.out-recover-reset` at warn), at most
once every 5 minutes: re-binding alone picks from the same dead ports, and unbounded recovery makes
the link flap. `holdInputForOutput` keeps the input port open without a handler when notes come from
the bridge but OUT is on Web MIDI, because on Android opening only the output port does not attach
Chrome to the write path.

---

## 6. Debugging playbook

`dd` below is `node tools/cli/dayside-device.cli.mjs piano`.

- **Start here: did the piano echo?** `dd post /loopback` probes now and waits for the
  echo; `dd get /loopback` is the rolling verdict. `dd post /doctor/check` checks every
  layer from the JamCorder to the page and names the first that fails. No single layer is
  trustworthy on its own: the browser can report a healthy link while nothing arrives.
- **Is OUT reaching the piano?** Watch the JamCorder counters across a send:
  `GET http://<jamcorder-ip>/api/device-state/get` (gzip; parse `midiMsgCounts`). Browser OUT ⇒
  `ble.in` ↑ **and** forwarded to piano ⇒ `usb.out` ↑ (they move in lockstep). The kiosk's
  output burst fires on every connect, so a tablet reload is a free OUT test.
- **Is IN flowing?** `usb.in` (piano→JamCorder) and `ble.out` (JamCorder→tablet) climb as you
  play. The bridge's side: `dd status` → `ble`.
- **Is BLE flapping?** The heartbeat's `bleReconnects` climbing over ~30s = active flapping.
  A high absolute count can just be accumulated churn from heavy reloads — check the *rate*.
- **Frontend breadcrumbs** (container logs): `midi.access-granted`, `midi.output-bound`
  (carries `state`), `midi.output+holdinput-bound`, `midi.out.voice/cc/…` (carry
  `via`, and off the tablet `conn`/`state`), `midi.webmidi-skipped`, `midi.webmidi-released`,
  `midi.statechange`. Discriminate the kiosk
  from dev clients by UA (SM-T590), not the proxy IP.
- **Is the link slow?** How often the two radios meet is settled at each connection, and it sets the delay until the
  next one: compare `loopRttMs` before and after a reconnect. The app asks for a short interval on every connection
  (`midi.fastLink`), and the heartbeat's `fastLink` says what was granted: `asked`, `intervalMs`, `latency`. Turn the
  setting off if the Bluetooth speaker, which shares the radio, starts to drop out.
- **Is playback on time?** `dd status` → `timing`: `outLate` (how late the app fired the
  page's scheduled notes, last minute), `echoRtt` (send to echo, the whole OUT and IN round
  trip), `seq` and `recorder`. The heartbeat carries `timing` too. Every play logs
  `piano.seq.summary` from the app (lateness percentiles, writes, coalesced events, echoes
  dropped) and `piano.seq.display` from the page (frame gaps while drawing).
- **Is input on time?** `piano.input.bridge-lag.minute` is every bridge note's delivery lag
  (receipt minus event time), summarised per minute: `n`, `p50`, `p95`, `p99`, `max`, `over250`.
- **Reload the kiosk** to pick up a new bundle: `dd load-start` (the start URL) or
  `dd reload`.
- **Never blank `midi.targetMac`** with no `midi.targetName` set: the bridge then has
  nothing to connect to. Keep `aa:bb:cc:00:10:01`.

---

## 7. Where the MIDI code lives

| Concern | Path |
|---------|------|
| Web MIDI hook (off-tablet fallback, `bridgeOwnsOut`, output health) | `__app_modules/learning/piano/browser/PianoKiosk/useWebMidiBLE.js` |
| Page bridge note consumer (IN) and status frames | `__app_modules/learning/piano/browser/PianoKiosk/usePianoBridgeNotes.js` |
| Page bridge sends (OUT) | `__app_modules/learning/piano/browser/PianoKiosk/bridgeMidiOut.js` |
| Page side of the app's sequencer and recorder | `__app_modules/learning/piano/browser/PianoKiosk/pianoTransport.js` · `modes/Studio/useStudioPlayback.js` · `modes/Studio/useStudioRecorder.js` |
| App sequencer, recorder, echo drop, timing stats | `__capabilities/midi-bridge/android/midi-bridge/payload/src/main/java/dev/daysidestation/dayside/cap/midibridge/{Sequencer,BridgeRecorder,EchoLedger,TimingStats}.java` |
| MIDI context: adaptive IN, auto-connect, `midiHealth` | `__app_modules/learning/piano/browser/PianoKiosk/PianoMidiContext.jsx` |
| MIDI monitor byte decoder | `__app_modules/learning/piano/browser/PianoKiosk/midiDecode.js` |
| Note store / history | `__app_modules/learning/piano/browser/PianoKiosk/noteStore.js` · `__app_modules/learning/piano/browser/noteHistory.js` |
| Native bridge (BLE reader and writer, synth) | `__capabilities/midi-bridge/android/midi-bridge/`, `__capabilities/synth/android/synth/` |
| JamCorder relay | devices.yml entry (`host`, `bluetooth.name`, `bluetooth.address`); the tablet's `midi.targetMac` / `midi.targetName` settings |
