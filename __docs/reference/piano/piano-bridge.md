# Piano bridge: synth and audio guard

The piano tablet's MIDI link, its native synth and its speaker guard used to be a
separate APK, `net.kckern.pianobridge`, beside Fully Kiosk Browser. Since
2026-12-08 they are capabilities of the DaysideStation Android app: `synth`
(sfizz through Oboe, `libpianobridge.so`), `midi-bridge` (the BLE-MIDI link and the
piano doctor) and `audio-guard` (the A2DP speaker and the route guard). Their
routes, WebSocket frames and settings are in
[the Android reference](../android/README.md) under "Capabilities"; the page
reaches them through `window.dayside.piano` only. The MIDI path end to end is
[MIDI architecture](midi-architecture.md), and the field procedures are
[the piano kiosk MIDI runbook](../../runbooks/piano-kiosk-midi.md).

This page keeps the design of the audio guard, which moved into the app with its
code.

---

## Audio guard (fail-closed speaker mute)

> First shipped 2026-07-09 in the old piano-bridge APK and verified on the live
> SM-T590; the measurements below are from that hardware. `AudioGuardPolicy`,
> `AudioRouteGuard` and `HeadsetGuard` moved into the `audio-guard` capability
> unchanged (`_extensions/dayside-android/tools/port-map.tsv`).

### Invariant

The tablet must **never** emit audio from its own built-in speaker. All audio goes
out the piano's A2DP sink only — MAC `AA:BB:CC:00:10:02`, "J2-USB Bluetooth". The
guard is **fail-closed**: on any doubt about the route, audio is suppressed rather
than risk playing out the tablet.

### Four layers (defense in depth)

0. **`AudioGuardPolicy`** — a pure, side-effect-free decision core (JVM-testable).
   `routeOk = a2dpConnected && a2dpOutputPresent`, and it **initializes to false**.
   All state transitions and the idempotent-clamp guard live here.
1. **`VoiceHost::gateOpen_`** — a native atomic render gate. When closed, `render()`
   emits silence. Fail-closed default (starts closed).
2. **Persistent `STREAM_MUSIC` volume clamp** on the built-in speaker's per-device
   index. This is the primary mechanism (see below).
3. **`AudioRouteGuard.reconcile()`** — an idempotent reconciler driven by four
   triggers: the A2DP connect/disconnect broadcast, an `AudioDeviceCallback`,
   `A2dpConnector`'s 20 s sweep, and `VOLUME_CHANGED_ACTION`. Any trigger recomputes
   the policy and applies gate + clamp; running it repeatedly is a no-op.

### Why the volume clamp is the primary mechanism, not the render gate

The render gate only silences the **native** synth. It cannot touch the **Chromium
WebView** audio path — `MusicPlayer.jsx`, game SFX, and the Producer's `gmSynth` all
play through the browser, which the APK has no handle on. The per-device
`STREAM_MUSIC` volume clamp is the ONLY lever that reaches WebView audio. And because
Oboe's default `usage=media` maps to `STREAM_MUSIC`, zeroing the speaker's
`STREAM_MUSIC` index silences the native synth too. So the clamp covers both paths;
the render gate is defense-in-depth for the native path only.

### Clamp once, NEVER restore

`AudioService` persists the per-device volume index to the settings DB, so a single
`setStreamVolume(STREAM_MUSIC, 0, 0)` while the speaker is the active route pins the
built-in speaker to 0 **permanently** — across reconnects, process death, and
reboots. There is deliberately **no un-clamp code path**. If someone finds the tablet
silent with the piano disconnected, that is the guard working as designed.
`POST /audio-guard/override?ms=…` reopens the **synth gate only** for debugging; it
never raises the volume.

### Why the clamp can't be pre-applied at startup

`setStreamVolume(STREAM_MUSIC, 0, 0)` writes the index of the **currently active**
output device. While A2DP is connected, that active device is the *piano* — so a
naive pre-clamp would silence the piano, not the speaker. The clamp must therefore be
spent during a window where the built-in speaker is the active route. Hence the
one-time exposure window and `POST /audio-guard/bootstrap`, which spends it
deliberately: **disconnect A2DP → speaker becomes active → clamp → reconnect A2DP.**

### API 29 limitation: the active route is unqueryable

There is no public API on API 29 to ask which output route is active
(`getDevicesForAttributes` is `@SystemApi` until API 31). So the policy **infers**:
the built-in speaker is the active route iff neither an A2DP nor a wired output is
connected. `AndroidAudioOps.wiredOutputPresent()` is deliberately **over-inclusive**
— it counts USB device/accessory/headset, analog and digital line, aux, HDMI, and
dock — because under-reporting a wired output would make the policy think the speaker
is active and zero the **wrong** device's index. Over-inclusion only ever declines to
clamp; under-inclusion could clamp the piano.

### `onErrorAfterClose` must never reopen the stream

Oboe's `onErrorAfterClose` fires on the A2DP drop itself, racing the Java-side gate
close on another thread. Oboe detects the HAL disconnect **faster** than the
Bluetooth broadcast reaches the reconciler, so a gate-conditional reopen here would
observe a still-open gate, reopen onto the only remaining route (the built-in
speaker), and emit synth audio out the tablet. The handler therefore just `stop()`s
and returns — **no reopen, conditional or otherwise.** Recovery is the reconciler's
job, and it is gated on `isStreamRunning()` **AND** on kiosk intent (`engineDesired`)
so an idle kiosk never holds the audio HAL open just to keep a stream alive.

### Measured on hardware, 2026-07-09

From the `Diag` ring (monotonic ms since boot) during `POST /audio-guard/bootstrap`:

```
77584336  A2DP disconnect(AA:BB:CC:00:10:02) -> true
77584970  clamped built-in speaker STREAM_MUSIC to 0 (reason=no_a2dp_output)   +634 ms
77584970  route GATED reason=no_a2dp_output
77585032  A2DP "speaker disconnected — reconnecting (#1)"                      +696 ms
77586889  connect(AA:BB:CC:00:10:02) -> true
77587636  speaker connected
77588102  route OK reason=ok
```

- The **`AudioDeviceCallback` fires ~634 ms after the disconnect and LEADS the A2DP
  broadcast by ~62 ms** — it is the fast trigger. This bounds the one-time exposure
  window only (not steady-state latency).
- Full outage (disconnect → route OK again): **~3.8 s**.
- The bootstrap endpoint's own `reconcile()` ran ~1.9 s after the clamp and did
  **not** re-clamp (`clamps` stayed 1) — the policy's idempotent `speakerIndex > 0`
  guard, exercised on real hardware.
- Per-device indices after the clamp: `volume_music_speaker=0`,
  `volume_music_bt_a2dp=15`, `volume_music_headset=8`. The clamp hit only the speaker.
- `dumpsys audio` after: `2 (speaker): 0\0`, `80 (bt_a2dp): 15\150`,
  `Devices: bt_a2dp`.
- Zero `UnsatisfiedLinkError` — both `nativeSetOutputGate` and `nativeIsStreamRunning`
  bind at runtime.
- **`A2dpConnector.connect()` works against a BONDED device.** Its historical
  `reconnects: 5153` were all failures against an UNBONDED MAC (`bondState: none`),
  which the code reported in `lastError` ("speaker not bonded"). `GET /speaker`
  carries it.

### Reboot survival: INFERRED, NOT VERIFIED

The clamp lives in the `Settings.System` DB — the same store `AudioService` reads at
boot — so it is **expected** to persist across reboots. **This was not tested**: no
reboot was performed after the clamp. Treat it as inferred until confirmed. One-line
check after a reboot:

```bash
adb -s {tablet}:5555 shell settings get system volume_music_speaker   # want 0
```

### Config-clobber safety net (observed, reassuring)

During a 2026-07 deploy of the old APK the on-device config was clobbered down to a
single key, leaving `speakerMac` empty. With no `speakerMac` the guard correctly
**refused to clamp**: an A2DP output device was present → `speakerIsRoute` was false →
route gated but no wrongful volume write. The fail-closed policy held under a config
it never anticipated.

### A fighting volume writer (2026-10-23)

The reconciler's idempotence assumes nothing else writes `STREAM_MUSIC`. Under Fully
Kiosk Browser, its `volumeLevels` setting re-asserted the music stream to 15 every
time the guard clamped the built-in speaker to 0: while A2DP was down that became a
loop of ~25 clamps a second. The guard still performs **every** clamp, but logs at
most one line a minute (with the count) and reports `clampsPerMin` in
`GET /speaker`'s `guard` block. A non-zero `clampsPerMin` while A2DP is up, or a
large one while it is down, means a writer is fighting the guard again.

### The other direction: A2DP volume floor (payload p36, 2026-11-13)

The guard used to stop at "route OK". With Fully's `volumeLevels` emptied (above),
nothing raised the **A2DP device's own** `STREAM_MUSIC` index, and AudioService
persists that index across reconnects and reboots. So once anything lowered it, the
piano sat at **0/15** while `/speaker` said `connected`, the guard said `routeOk`, and
the kiosk's Media Volume said max (2026-10-28, again 2026-11-13). The writer was never
identified: `dumpsys audio`'s volume history does not survive a reboot.

`AudioGuardPolicy` now also decides `raiseA2dpVolume`: A2DP connected **and** present,
no wired output, index below max, and A2DP continuously confirmed for
`A2DP_SETTLE_MS` (3 s). Below that window it returns `recheckInMs` and the guard's host
posts the follow-up reconcile itself, since a steady route fires no further edges.
`VOLUME_CHANGED_ACTION` already triggers reconcile, so a volume-down on A2DP is put back.

The raise targets **max**: the speaker is an external receiver whose loudness lives on
its amp, and the kiosk's Media Volume is a software level on the media element above
it. `AndroidAudioOps.raiseA2dpMusicVolume()` re-senses A2DP right before the write and
again right after. If A2DP vanished across the write, the raise may have landed on the
built-in speaker, so it clamps the active device straight back to 0. The speaker index
itself is never raised.

`GET /speaker` → `guard` now carries `musicIndex`/`musicMax` (the **active** route's
index: with `routeOk` that is the piano's), `a2dpRaises`, `lastA2dpRaiseFrom`.
`POST /audio-guard/volume-check` runs the guard synchronously and returns the same plus
`raised`. The kiosk calls it on mount and on every Media Volume press
(`browser/PianoKiosk/bridgeAudioVolume.js`); the Volume sheet warns when A2DP is the
route and the index is still below max afterwards.
The guard reads the active index back after each attempted raise. A surviving A2DP
route alone does not prove Android applied the volume write; ignored or capped
writes keep their observed low index in the response and do not count as a raise.

Under Fully, its `disableVolumeButtons` lock reverted every media volume change it
did not make, and after an A2DP drop it "reverted" the piano to 0/15, the most likely
origin of the connected-but-mute state. A `/speaker` `a2dpRaises` count that keeps
climbing means some writer is fighting the floor again.

### Who reconnects the speaker

`A2dpConnector` keeps the sink connected with a 20 s `connect()` sweep. That cannot
clear a wedge where the sink accepts the page but refuses L2CAP (`bt_sdp: SDP - Rcvd
conn cnf with error: 0x4` → `A2DP service discovery failed`): every retry returns
`true` and fails the same way. Escalation belongs to the DS backend's speaker ladder
(`PianoBridgeSupervisorService` + `PianoSpeakerRecoveryPolicy`), which drives
`POST /speaker/reconnect` and `POST /speaker/bt-cycle` here and, beyond them, the
piano's smart plug. See `__docs/runbooks/piano-kiosk-midi.md` §7b.
