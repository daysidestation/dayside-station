# Piano Kiosk — MIDI Architecture, Compromises & Resilience Risks

This document is the authoritative reasoning log for how MIDI flows to and from the
garage piano kiosk: the transports, *why* they are what they are, the compromises we
accepted, and the concrete risks to resilience. It supersedes the short "MIDI pipeline"
description in [README.md](./README.md) where they differ — the README describes an
earlier "Web MIDI both ways via a WIDI adapter" model. On the tablet today one client,
the DaysideStation Android app's `midi-bridge`, owns the BLE link in both directions
(§2). Sections 3 to 7 keep the reasoning that led there, much of it from the time the
bridge was a separate APK (`net.kckern.pianobridge`) under Fully Kiosk Browser.

> **Scope note.** Everything here is about the **kiosk** (the tablet bolted to the
> piano, running the DaysideStation Android app). A non-kiosk client (a dev laptop with its own MIDI keyboard, e.g. a device that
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
matters for OUT confirmation — see §6).

The tablet is the single BLE **radio**. On it, one client opens `midi-relay-01`: the
DaysideStation Android app's `midi-bridge` capability, through Android `MidiManager`. It
reads notes and writes output. The page reaches it through `window.dayside.piano`
(`subscribe` for notes and status frames, `send` for bytes). Until 2026-08-26 the browser
also opened the device over Web MIDI to write output; that second client is the root of
every risk in §5.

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
- **Without `piano.seq`** (outside the app, or an app build from before 2026-12-09) Studio
  plays the visual only and Record says to record on the piano. The app build and the
  frontend have to ship together.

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
### 2.3 Sequencer commands added in app 49

`seq.status` lists `features: ["keep", "open", "queue", "trim"]`. An older app answers
without the list, and the page (`hasTransportFeatures` in `pianoTransport.js`) keeps that
caller on the page clock.

| Command | Contract |
|---|---|
| `seq.pause {keep}` / `seq.stop {keep}` | `keep`: MIDI pitches the app leaves sounding (any channel). They are forgotten by the app; the page sends their note-offs. Without `keep`, as before. |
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

**The Producer** keeps planning on its frame loop: bars, bar-boundary swaps, jumps, loop
wraps, metronome and count-in are unchanged. Every event now carries its due instant (its
origin plus `e.t`, not the frame that noticed it) through `router.noteOnAt/noteOffAt`. The
onboard tier hands timed notes to `producer/appClockOut.js`, which opens an empty open take
at the first note and queues each frame's notes in one `seq.queue` at due time plus
`APP_CLOCK_DELAY_MS` (120 ms). A frame up to that late no longer moves a note. The
onboard tier supports every channel or none, so the margin delays the whole mix alike;
the visuals lead the sound by it. Notes with no due time (pads, peeks) and program and
control changes still go straight out. Stop is still the router's panic: the onboard tier
ends the take (`seq.stop`) and then sends CC123. If the app refuses (no features, or
another mode loaded its own take), the tier sends directly until the next stop.
Telemetry: `producer.playback.app` on the take's `seq.ended`. The in-page synth tier
plays through Web Audio and stays on the page. `seq.trim` is unused for now: the Producer
queues only notes already due, so a swap or a jump never has later rows to remove. It is
there for a planner that queues bars ahead.

---

## 3. Why the bridge exists (and what it's actually doing now)

The bridge was **not built to fix Web MIDI.** It started as a separate APK,
`net.kckern.pianobridge`, built as a **native multi-engine synth host** — sfizz (SFZ sampler,
Salamander Grand) and Dexed/FM, rendered through **Oboe** for low latency — to give the
piano *better sampled voices* than its onboard firmware, kept alive by a **foreground
service** so audio survives the WebView backgrounding. Reading BLE-MIDI natively via
`MidiManager` was intrinsic to being a synth.

It became our **MIDI-IN path** as a repurposing: since the APK already read BLE-MIDI
robustly, it was cheap to also **broadcast notes over WebSocket** to the browser, which
sidesteps the browser's Web MIDI reliability problems.

**Web MIDI's documented failure modes on this kiosk** (why native IN is worth it):
- **BLE-MIDI connection flaps** — ~30s dropouts logging `access-granted {0,0}` + `no-input`,
  and ports left **truthy-but-dead** (`state:'disconnected'` yet still enumerated).
- **Reconnect races** between claimants on the one radio.
- WebView lifecycle/throttling *can* stall Web MIDI JS callbacks — a contributor, though the
  screensaver work found the WebView itself **stays alive with the display off** (so
  "the screen slept and killed MIDI" is not the headline cause).

Native `MidiManager` dodges all of it: it runs outside the WebView lifecycle and holds BLE
with wake locks.

Since 2026-12-08 the reader, the writer and the synth are the `midi-bridge` and `synth`
capabilities of the DaysideStation Android app ([Android reference](../android/README.md)).

---

## 4. Key decisions & compromises

1. **Bridge-first IN, Web-MIDI fallback.** On the kiosk the app is the *sole* BLE-MIDI
   reader and the page consumes its note feed through `window.dayside.piano`; the page
   does **not** arm a Web MIDI input (`useWebMidiBLE({ acquireInput: false })`), because a
   second Web MIDI input would fight the app for the one BLE connection. A non-kiosk client
   (no page bridge) flips `acquireInput:true` and reads Web MIDI directly. *Wiring:
   `PianoMidiContext` sets `acquireInput = bridge.unavailable`.*

2. **Boot race.** Under the old APK, a WebView that came up before the APK's WebSocket
   server could fall back to Web MIDI and win the BLE race; an 8 s grace held the fallback
   off. With the bridge inside the app that hosts the page, `bridge.unavailable` is simply
   "no `window.dayside.piano`".

3. **OUT goes through the bridge, SysEx included.** The bridge opens a write port beside its
   read port. The page sends raw bytes with `window.dayside.piano.send(bytes, inMs)`
   (`bridgeMidiOut.js`), scheduled on the app's own clock; operators use
   `GET|POST /midi/send?hex=…&repeat=N`. `/status` reports `midiWrite:{open,lastError}`.
   Effect SysEx had **no browser route at all**: the kiosk WebView under Fully was denied Web
   MIDI SysEx (`requestMIDIAccess({sysex:true})` → `NotAllowedError`, Chrome 151).

4. **`connect()` must be auto-initialized** (Web MIDI path, off the tablet and before
   2026-08-26 on it). `PianoApp` only calls Web MIDI
   `connect()` when `status==='idle'`, but the bridge makes the context `status` read
   `'connected'` immediately — so `connect()` never fired and the **output port never bound**
   (the original "OUT dead" bug). `PianoMidiContext` now drives `connect()` off Web MIDI's
   *own* status so OUTPUT always initializes, independent of the note-IN path.

5. **Holding the input port open for OUT delivery** (Web MIDI path). On this Android/BLE stack, opening the
   *output* port alone did not attach Chrome to the write path (JamCorder `ble.in` stayed 0).
   `holdInputForOutput` opens the input port (no note handler — the bridge is still the note
   source) so OUTPUT traverses BLE. **This is a compromise, not free:** it means the browser
   opens a port on `midi-relay-01`, i.e. the browser becomes a *second claimant* on the
   bridge's device (§5.1). On the tablet `bridgeOwnsOut` now skips Web MIDI entirely. Verified working: `ble.in`/`usb.out` increment in lockstep on send.

---

## 5. Risks to resilience (ranked)

The danger is not "two transports" per se — it is **two clients claiming one BLE device**,
plus **independent, asymmetric failure**. §5.1 to §5.3 describe the two-client setup that
ran until 2026-08-26; §7 records how it ended.

### 5.1 Dual claimants on one BLE device → contention (biggest, but latent here)
The APK and the browser both opened `midi-relay-01` through the one radio (the APK read; the
browser opened the input via `holdInputForOutput` so OUTPUT attached — §4.5). That was a
dual-claimant setup, and the coupling is invisible until it flaps. **In practice on this
hardware the MIDI link has stayed stable** — `ble.reconnects` held at ~13 with
`connectedSeconds` in the thousands across heavy testing. (Do **not** confuse this with the
bridge status's `speaker.reconnects`, which runs into the thousands — that is the dormant
synth's **Bluetooth audio speaker** retrying, entirely unrelated to MIDI. An early
mis-read of that counter as "MIDI flapping" is what wrongly motivated a temporary revert of
`holdInputForOutput`.) So the contention risk is real and latent, not yet observed biting
the MIDI link — but it remains the reason the single-owner endgame (§7) is the right target.

### 5.2 Silent, asymmetric failure (the one that bit us)
IN and OUT are separate state machines with no shared health, so you can sit in a
half-working state: keys light up (IN via bridge) while voice changes silently vanish (OUT
to a stale port). A Web MIDI output port reports `state:'connected'` even when its BLE is
dead, so fire-and-forget writes go into the void with no error. **Mitigated this session —
see §6.**

### 5.3 Independent reconnect races on restart
On a tablet reload or **backend restart**, the bridge's BLE reconnect and the browser's Web MIDI
re-attach fire independently and race for the radio. (This is the same class as the Player
media-resilience thrash on backend restart — a redeploy is a backend restart.)

### 5.4 No delivery confirmation (open-loop OUT)
Over Web MIDI, OUT assumed it landed. The bridge closed this with an echo probe: the piano
echoes an inaudible note, and `outVerified` says whether it did (§6).

---

## 6. Hardenings implemented (2026-07-13)

Commit `c7fa91b86`. Both are additive and scoped to the browser surface.

1. **OUT liveness by real `port.state`, not truthiness.** `isPortConnected(port)` =
   `state !== 'disconnected'` (undefined state → connected, for old stacks/mocks).
   `bindOutput` now **prefers a connected output** (a flap can leave a stale disconnected
   port enumerated) and tracks `outputConnected` from real state; the output watchdog
   re-binds a *present-but-disconnected* port, not only a null one. **Scoped to OUTPUT only**
   — the analogous state-based change on INPUT was reverted (`a68f14028`) for breaking
   note-in binding; output liveness by state is the safe half.

2. **Unified `midiHealth` signal** in `PianoMidiContext`:
   `{ in: 'bridge'|'webmidi'|'down', out: 'up'|'down', healthy }`. One truth spanning both
   directions, so a silently-dead OUT surfaces (`healthy:false`) even while IN is up —
   directly closing §5.2.

3. **OUT auto-recover (2026-08-22).** Health is now judged with `isPortDelivering()`
   = `isPortConnected() && connection !== 'pending'`. `state` describes the DEVICE;
   `connection` describes OUR handle, and the outage lived in the gap between them.
   The watchdog re-binds on that stronger predicate, re-holds the input whenever the
   held port stops delivering (not only when the ref is null), and — the new rung —
   escalates to `resetLink()` after 3 consecutive failing ticks, rate-limited to once
   per 5 minutes. Re-binding alone could never fix it: `bindOutput` falls back to
   `outs[0]`, so when every enumerated port is dead it re-binds the same corpse
   forever. Emits `midi.out-recover-reset` at warn — query that to see how often the
   link actually needs rescuing. The cooldown is deliberate: unbounded recovery churn
   is what got `holdInputForOutput` reverted once (`fda53ea6b`).

**Rejected / deferred (with reasons):**
- **True OUT loopback confirmation from the browser** — infeasible over Web MIDI: there is
  no `bleToBle` route on the JamCorder, and the kiosk WebView was denied Web MIDI SysEx. The
  bridge later did it natively instead: the piano echoes a probe note, read as `outVerified`
  (`GET /loopback`). *(A JamCorder-side confirmation via its `ble.in` HTTP counter is
  conceivable but couples the frontend to the device's HTTP API and is not worth it.)*
- **Full reconnect serialization across both claimants** — made moot by removing the second
  claimant (§7).

---

## 7. Single BLE owner (done)

The durable fix for §5.1–§5.4 was **one claimant**: the bridge owns `midi-relay-01`
**full-duplex**, and the page sends OUT through the bridge. One GATT client, one reconnect
state machine, and the echo probe to confirm delivery. On the tablet `useWebMidiBLE`'s
`bridgeOwnsOut` skips `requestMIDIAccess()` and releases any ports taken during start-up
(2026-08-26, `useWebMidiBLE.bridgeOwnsOut.test.js`). See the
[piano kiosk MIDI runbook](../../runbooks/piano-kiosk-midi.md) §4 and §7.

---

## 8. Debugging playbook

`dd` below is `node tools/cli/dayside-device.cli.mjs piano`.

- **Start here: did the piano echo?** `dd post /loopback` probes now and waits for the
  echo; `dd get /loopback` is the rolling verdict. `dd post /doctor/check` checks every
  layer from the JamCorder to the page and names the first that fails. No single layer is
  trustworthy on its own: the browser reported a healthy link through the entire
  2026-08-22 outage.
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
  `conn`/`state`), `midi.statechange`, `bridge.open`/`bridge.closed`. Discriminate the kiosk
  from dev clients by UA (SM-T590), not the proxy IP.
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

## 9. Where the MIDI code lives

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
