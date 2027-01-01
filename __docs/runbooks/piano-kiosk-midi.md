# Runbook — piano kiosk MIDI (the one-way outage)

**Symptom that brings you here:** keys light up on the kiosk screen, but the piano
makes no sound from voice changes, the on-screen keyboard, or score playback.
MIDI is one-way: IN works, OUT is dead.

Recurred 2026-08-22, 2026-08-23, 2026-08-26. Each time the diagnosis stalled
because **every layer reports success**. Read §2 before trusting any signal.

Since 2026-12-08 the tablet's MIDI link, synth and speaker are capabilities of the
DaysideStation Android app (`midi-bridge`, `synth`, `audio-guard`; routes in
`__docs/reference/android/README.md`). Before that they were a separate APK
(`net.kckern.pianobridge`) beside Fully Kiosk Browser, and the history below
(§4 to §7) was written against that APK. In the commands, `dd` is
`node tools/cli/dayside-device.cli.mjs piano`.

---

## 0. The only question that matters

> Did the **piano** echo our probe?

The bridge sends an inaudible probe note (C#-1, velocity 1) once per heartbeat and
waits for the MDG-400 to echo it. The piano is the only witness downstream of every
component that can lie.

```bash
dd get /loopback     # the rolling verdict
dd post /loopback    # probe now and wait for the echo
```

`outVerified: true` → OUT works, right now. `outVerified: false` with
`lastEchoAgoMs: -1` → it has **never** worked this process lifetime.

⚠️ **`ble.in` is cumulative.** Before 2026-08-26 the old e2e CLI thresholded that
lifetime counter at zero, so a counter frozen 19 hours earlier still printed
`VERDICT: healthy (both directions)` — during the exact outage it was written to
catch. Any signal that cannot go false while the fault is present is not a health
check. Use the echo.

---

## 1. Triage ladder — stop at the first false

| # | Check | Command | Healthy |
|---|---|---|---|
| 1 | Piano powered + on USB | `curl -s --compressed http://{jamcorder}/api/device-state/get \| grep -o '"usbState".\{0,200\}'` | `MG-300 Grand Piano`, `isOutTaskRunning: true` |
| 2 | JamCorder routing | `curl -s http://{jamcorder}/api/midi-io/settings/get` | `bleToDin: true`, `bleToUsb: true`, `filtering: false` |
| 3 | Tablet↔JamCorder BLE up | `dd status` | `ble.state: CONNECTED` |
| 4 | **The piano echoes** | `dd post /loopback` | `echoed: true` |
| 5 | Every layer, as the piano doctor sees it | `dd post /doctor/check` | no failed layer |
| 6 | The JamCorder's view of the tablet | `curl -s http://{jamcorder}/api/bluetooth/state/get` | one client, `subscriptions` lists `Ble Midi` |
| 7 | Is it the tablet or the JamCorder? | connect a second BLE central (§4b) | a laptop gets an echo: the fault is on the tablet |

Checks 1–3 were green during every outage so far. They are necessary, never
sufficient. One more tell sits in check 1: the piano is listed on USB and the
JamCorder's `midiMsgCounts` show `usb.out` rising while `usb.in` stays at 0. That is a
silent piano (§7e), and only the piano's power cures it.

`dd` needs the household `dayside-android` credential. On a laptop, run it through
`__platforms/android/tools/private-from-infisical.sh` (set
`DAYSIDE_SKIP_KEYSTORE=1` when you only need the CLI), for example
`DAYSIDE_SKIP_KEYSTORE=1 tools/private-from-infisical.sh node ../../tools/cli/dayside-device.cli.mjs piano post /loopback`
from `__platforms/android`. The backend container does not ship the CLI.

---

## 2. What each layer can actually prove

| Signal | Proves | Does NOT prove |
|---|---|---|
| `dd status` → `ble.state: CONNECTED` | A GATT link exists | That writes traverse it |
| `midiWrite.open: true` | Android handed us a port object | That the port reaches the air |
| `dumpsys midi` → `mInputPortOpen=[true]` | The framework thinks a writer exists | Anything about delivery |
| Web MIDI `port.state: connected` | The browser's opinion of its own link | Delivery (wrong for hours on 08-22) |
| Bridge `/midi/send` → `200 {"ok":true}` | The app accepted the bytes | Delivery — it is fire-and-forget |
| `ble.in` **cumulative** | Something arrived once | That anything arrives now |
| `ble.in` **delta** | Bytes crossed the BLE hop | That the piano acted on them |
| **loopback `outVerified`** | **The piano's CPU received it** | That it was audible (volume, local control) |

**Rule:** never derive a link's health from the subsystem that owns it.

---

## 3. The asymmetry is the sharpest clue

IN working while OUT is dead is not noise. All three flows share ONE characteristic
on ONE GATT connection and differ only in ATT mechanism:

| Flow | ATT mechanism | 2026-08-26 |
|---|---|---|
| IN (piano → screen) | Notification — the JamCorder's transmit | **works** |
| Subscribe | Write **Request** — acked, retried, flow-controlled | **works** |
| MIDI OUT | Write **Command** — no ack, no error path | **dead** |

What that rules out with no further testing:

- **Not a stale/wrong handle.** Notifications route by handle against the same cache
  the CCCD write used. A shifted cache breaks IN too.
- **Not a security/bond mismatch.** Subscribing *is* a write. If writes were rejected
  for insufficient authentication there would be no subscription — and there is one.
- **It is Write-Command-specific**, i.e. the tablet's BLE *transmit* path: the one
  mechanism with no acknowledgement and no error path back to the app.

---

## 4. Root cause (2026-08-26) — two GATT clients, one queue

Android exposes **one `BluetoothGatt`** for `midi-relay-01`, shared by the bridge (then the
piano-bridge APK) and Chromium's Web MIDI, and it permits **one outstanding GATT operation at a time**.

When the kiosk page re-acquires Web MIDI while the BLE link is rebuilding, its
operation stalls and blocks the queue behind it. Every ATT Write Command — all MIDI
OUT — is silently discarded. Notifications keep flowing because inbound data never
touches that queue. Hence one-way.

**The tell: MTU pinned at 23.** Android requests a larger MTU on every fresh BLE MIDI
connection. A pinned 23 means that request never completed — the queue is stuck.
Check it with `curl -s http://{jamcorder}/api/bluetooth/state/get`.

This is why the failure survived everything: reconnects, a radio bounce, a JamCorder
reboot, a WebView restart, and a **full tablet reboot** — because the kiosk page
re-creates the wedge within seconds of every boot.

### The cure

Quiesce the browser, *then* rebuild the link. Order was the whole trick. On
2026-08-26, under Fully and the old APK, the page was parked on `about:blank`, the
APK's `/reset` bounced the link (`{"fixed":true,"recoveredAt":"L2",
"linkVerdict":"VERIFIED"}`, where the identical call had failed three times with the
page live), and the kiosk was reloaded. OUT survived the reload.

Fix 1 in §7 removed the second GATT client, so the page no longer needs quiescing.
The Dayside Station app has no `/reset`: `dd post /doctor/fix` checks every layer and fixes
the one that failed, and never touches Bluetooth while the piano is off USB.

---

## 4a. Phantom connection: `CONNECTED` with no client (2026-11-18)

**Tell:** `/status` says `ble.state: CONNECTED`, the loopback never echoes, and the
JamCorder's `/api/bluetooth/state/get` shows `"clients": []`. MIDI is dead in **both**
directions. `ble.in` and `ble.out` stay flat while `usb.in` climbs.

On older payloads `CONNECTED` only meant `openBluetoothDevice` returned a device object, so
the bridge could reach it with no link and stop retrying. Later reopens returned in about
10 ms with no GATT connection. What started the 2026-11-18 episode is unknown: it followed
79 minutes with the piano plug off, but the JamCorder is not on that plug.

**Cure: reboot the tablet** when nobody is using it (`dd reboot`; the Dayside Station app is
device owner). The link came back about a minute later on 2026-11-18. If a reboot does
not bring it back and the JamCorder lists the tablet with `"subscriptions": []`, it is
§4b, not this.

**These did not work:** the §4 sequence (including the old APK's `/reset`, which still
answered `fixed:true`), `/forget` + `/connect`, and a JamCorder reboot. The likely mechanism is a stale
device held by Android's MIDI service, which is not proven.

**The bridge now tells the truth.** Since payload `p37a-gatt-link` of the old APK,
carried into the app, `ble.state` reaches
`CONNECTED` only when Android reports a GATT connection, and `/status` adds
`ble.gattConnected`. An open with no link after 30 s, or a link missing for two 5 s checks,
goes to `FAILED` and retries, backing off to one attempt a minute.

`ZOMBIE` with `data.speaker:false` is normally just the piano being off. Do not count those
hours as an outage. `/scan` returned 0 devices even with MIDI healthy, so do not use it as
evidence.

---

## 4b. Stale GATT service cache: connected, never subscribed (2026-12-11/12)

**Tell:** the JamCorder lists the tablet as a client with `"mtu": 23` and
`"subscriptions": []`. The doctor says `ble-stale-cache`: the router lists at least one
Bluetooth client and none has a MIDI subscription (`jamcorder` in `GET /doctor` reads
`clients: 1`, `subscribed: 0`, `mtu: 23`). Without a router address the doctor cannot
tell this from §4a and says `ble-zombie`. The
tablet's `/status` says `ble.state: CONNECTED` and `gattConnected: true`. The
JamCorder's own web page shows Bluetooth "Not Connected" with no peers. MIDI is dead
in both directions.

In logcat (needs `READ_LOGS`, below), Android's MIDI service connects and finishes
service discovery in about 2 ms:

```
BluetoothMidiDevice: Attempting to start service discovery:true
bt_stack: [ERROR:bta_gattc_cache.cc] No server cache available
BluetoothGatt: onSearchComplete() = Device=… Status=0
```

A discovery that completes that fast read a cached service table, not the JamCorder.
The table did not hold the MIDI service, so the MIDI service never found its
characteristic and never subscribed. The cache survives reboots and Bluetooth
off/on.

**What started it.** 2026-12-11 17:08 and 17:11 local, during sequencer playback, the
JamCorder dropped off the network twice (doctor: `jamcorder-unreachable`). The link
came back `ZOMBIE` and stayed that way for 25 hours. The last `VERIFIED` beat was
2026-12-12T01:10:34Z. Shell 49, installed two days earlier, had run that link
healthily for more than a day, so the install was not the trigger.

**Prove which side is broken.** Connect a second BLE central to the JamCorder and
send the probe. On 2026-12-12 a laptop with Python `bleak` connected at MTU 512,
subscribed to `7772e5db-3868-4112-a1a9-f2669d106bf3`, wrote `80 80 90 01 01`, and got
the piano's echo back at once. The JamCorder, its routing and the piano were fine; the
fault was the tablet's. This takes two minutes and ends the "is it the hardware"
argument. Do not factory-reset the JamCorder: it was never the problem.

**Cure, in this order.** `dd post /doctor/fix` does steps 1 and 3 for a `ble-stale-cache`
(it starts at L1b, then L2 and L3) and `dd post /doctor/fix from=L4 confirm=1` does the
last resort. By hand:

1. Refresh the tablet's cached service table (the doctor's L1b):
   `dd post /midi/gatt refresh=1`. It opens a GATT client of the bridge's own, calls
   the hidden `BluetoothGatt.refresh()`, rediscovers, and answers the service list
   with `hasMidiService`. Then `dd post /forget` and `dd post /connect`.
2. Check the JamCorder now lists `"Ble Midi"` under `subscriptions`.
3. If the subscription is there but `ble.in` on the JamCorder stays at 0 after
   `dd post /midi/send hex=900101`, Android's MIDI writer is wedged: see §4c. The
   `WriteHold` fix in the payload stops the page's connect burst from causing it, so
   a `/forget` + `/connect` should now clear it. If the tablet's bond reads `none` in
   `dd get /bluetooth` and logcat shows `Encryption failed (5)`, re-pair with
   `dd post /doctor/fix from=L3` as well. The doctor calls this verdict `ble-unbonded`
   (a subscribed client, no echo, and no bond) and starts its fix at L3.
4. `dd post /loopback` until it echoes.

On 2026-12-12 the cure also needed `pm clear com.android.bluetooth` over USB ADB,
which wipes every Bluetooth pairing and the stack's caches. The doctor's L4 does the
same without ADB (below). It removes the speaker's pairing too: L4 pairs the piano
again and does not pair the speaker, and its fix result says `speakerNeedsPairing: true`
when the speaker's bond is gone. Pair the speaker again from the panel or with
`dd post /bluetooth/pair '{"address":"<speaker>","confirm":true}'` and then
`dd post /bluetooth/connect '{"address":"<speaker>","profile":"audio"}'`. Try steps 1–4
first. `pm clear` itself needs the shell user, which the app cannot become (below).

**These did not work on the stale cache:** two tablet reboots, four Bluetooth off/on
cycles, `/forget` + `/connect`, an L3 re-pair, parking the page, connecting with the
speaker disconnected, and the backend ladder's JamCorder resets (about 20 of them over
the day). Parking the page does help once the cache is fresh (§4c).

**Concurrent repairs make it worse.** During the outage the backend ladder, the
tablet doctor and a person at the CLI all acted on the same link: JamCorder resets
every few minutes, a tablet reboot nobody at the CLI asked for (17:29), and Bluetooth
toggles at 17:53 from the app. Each one tore down a link that was trying to settle.
Before working by hand, look at `docker logs dayside-station | grep piano.link` and
`dd get /doctor` to see what else is running.

**What the app may do without ADB.** The app is device owner, but `/debug/exec`
runs as the app's own Linux user (`untrusted_app`), not ADB's `shell` user. It cannot
run `pm clear`, `dumpsys` (before the grant), or `setprop`. Android 10 cannot keep
network ADB across a reboot (`persist.adb.tcp.port` is refused to the shell user too).
On 2026-12-12, over a one-time USB session, the piano app was granted:

| Permission | Lets the app |
|---|---|
| `DUMP` | run `dumpsys bluetooth_manager`, `dumpsys midi` through `/debug/exec` |
| `READ_LOGS` | read every process's logcat through `/debug/logcat`, including the Bluetooth stack and the MIDI service |
| `WRITE_SECURE_SETTINGS` | change secure settings (Bluetooth HCI snoop log, ADB toggles) |
| `PACKAGE_USAGE_STATS`, `BATTERY_STATS`, `CHANGE_CONFIGURATION` | usage, battery and configuration reads and changes |

`debug.execEnabled` is on for the piano. Grants persist across reboots and app updates
signed with the same key; a reinstall from scratch loses them and needs USB again.
Permissions the shell can grant must also be declared in the app's manifest
(`capabilities/debug-tools/shell/src/main/AndroidManifest.xml`).

**Clearing the Bluetooth stack's data** is the doctor's L4: `dd post /doctor/fix from=L4 confirm=1`.
The app is device owner, and a device owner can call
`DevicePolicyManager.clearApplicationUserData` (Android 9 or later) on
`com.android.bluetooth`. L4 clears it, waits for the adapter to come back (turning it on
if it does not), pairs the piano again and connects. It needs `confirm=1` because the
speaker loses its pairing too. An app that is not device owner fails the rung with
`not device owner`.

---

## 4c. The connect burst wedges Android's MIDI writer (2026-12-12)

**Tell:** after the §4b cache refresh, the JamCorder lists the tablet with `Ble Midi`
under `subscriptions` and IN works, but the JamCorder's `ble.in` stays at 0 and the
loopback never echoes. A Write Command from the app's own GATT client reaches the piano:
`dd post /midi/gatt write=8080900101` moved `ble.in` and the piano echoed. So the radio
works and Android's MIDI service is the part that stopped writing.

**Mechanism.** Android 10's `BluetoothMidiDevice` sends each packet with
`writeCharacteristic` and waits for `onCharacteristicWrite` before the next one. While its
characteristic read or CCCD write is in flight, `writeCharacteristic` returns false and no
callback ever comes, so its encoder waits for ever. The kiosk page sends its
local-control, bank and voice burst about a second after every connect (`midi.out.*` in
`dd get /debug/logcat`), so it lost that race on every reconnect.

**Evidence, 2026-12-12.** With the page live, `/forget` then `/connect` gave no echo.
With the page parked on another URL, the same cycle echoed (462 ms). With `WriteHold`
deployed, three `/forget` + `/connect` cycles with the Studio page live all echoed (56 to
1146 ms), and the log said `released 11 writes held while the link settled` each time.

**Fixed in the payload:** `WriteHold` keeps OUT back for 3 s after the write port opens,
then sends what it held in order. `/doctor/fix` L1 (drop and reconnect) can cure this
again, because the reconnect no longer re-creates the race.

---

## 5. Reading the history

### Short hardware smoke test

With a recorder running, send a few notes by hand through the bridge's raw write
route and check that the piano sounds them:

```bash
dd post /midi/send hex=903C40     # C4 note on, channel 1
dd post /midi/send hex=803C00     # C4 note off
dd post /panic                    # all notes off
```

Voice selection always sends Bank Select MSB and LSB before Program Change,
including explicit zeroes for the 128 GM voices. Bank Select is sticky MIDI
channel state: omitting bank 0 after selecting an Asian-folk/variation voice can
make the next low-numbered GM Program Change select an unrelated variation. The
hardware sweep likewise reasserts bank 0 for every sampled program so its results
cannot inherit state from an earlier session.

Every Program Change goes out this way, not just the Sound sheet's. The Producer's
onboard-GM tier and the GM probe both target channel 0 — the same channel the
Sound sheet selects on — so a bare Program Change from either would have been
served out of whatever bank was last picked there.

### Reverb / chorus: the effect is chosen by the SLOT PATH

The kiosk drives effect type with GM2 Global Parameter Control:

```
F0 7F 7F 04 05 <sl=01> <pl=01> <vl=01> <slot path 01 ss> <param 00> <type> F7
      reverb: … 01 01 01 | 01 01 | 00 | tt        chorus: … | 01 02 | 00 | tt
```

`ss` picks the block (01 reverb, 02 chorus); the byte after the slot path is the
parameter id, and Type is 00 for **both**. From the 2026-06-30 audit until
2026-09-06 the chorus message was built with the reverb slot path and 02 in the
PARAMETER byte, so every chorus write landed on the reverb block.

That produced a symptom that pointed at the wrong control entirely: **the reverb
type row looked completely dead while the chorus type row appeared to work.** A
tap on either row replanned the whole preset (voice + reverb + chorus), so a
correct reverb-type message was always followed ~4 ms later by the mis-addressed
chorus message overwriting it — while changing the *chorus* type was what actually
moved the reverb algorithm. Paired `piano.device.effect` events 4 ms apart in the
log store are the fingerprint:

```bash
curl -s {env.log_store_url}/select/logsql/query \
  -d 'query="piano.device.effect" AND _time:1h' -d 'limit=20'
```

An effect tap now sends that one effect only.

### …but this piano ignores effect type entirely

Fixing the addressing did not make the type pickers work, because **the MDG-400
has one fixed reverb algorithm and one fixed chorus algorithm.** Only the send
level (CC91 / CC93) is addressable, and it does work.

Established by a controlled A/B on the instrument, 2026-09-06: send level pinned
at CC91=127, voice reset to Acoustic Grand, staccato notes so the tail was
exposed, Small Room vs Plate alternated A/B/A/B through three transports —

1. GM2 Global Parameter Control, as the app shipped it
2. the same, after **GM2 System On** (`F0 7E 7F 09 03 F7`)
3. the **Roland GS** reverb macro at `40 01 30`, after a GS Reset

All twelve notes decayed identically. The device profile now carries
`typeAddressable: false`, which hides both type rows and stops the type message.

**The claim that "sysex works; cc is ignored by this unit" is wrong about type,
and it came from a confounded experiment.** Every candidate in
`effectProbe/candidates.js` compares a dry arm at level 0 against a wet arm
carrying a type message *and* level 127:

```js
dry: [GM2_SYSTEM_ON, PIANO,                   cc(91, 0)  ],
wet: [GM2_SYSTEM_ON, PIANO, gm2ReverbType(4), cc(91, 127)],
```

That measures the level CC and can say nothing about type. **Any future effect
probe must hold level constant and vary only the algorithm** — a tail/decay
metric cannot otherwise tell a type change from a level change.

GM2 numbering, kept for a device that does honour type: reverb 0 Small Room,
1 Medium Room, 2 Large Room, 3 Medium Hall, 4 Large Hall, 8 Plate (5–7 do not
exist); chorus 0–3 Chorus 1–4, 4 FB Chorus, 5 Flanger.

The app's heartbeat carries the verdict, once a minute.

> The tablet's lines carry `context.app: dayside-piano` since the 2026-12-08 cutover
> (the Dayside Station app replaced piano-bridge). Rows before that are under `piano-bridge`.

```bash
# When did OUT last work?
curl -s https://logs.{env.domain}/select/logsql/query \
  -d 'query=context.app:dayside-piano AND "data.linkVerdict":VERIFIED AND _time:7d | sort by (_time desc) | limit 1'

# Chronic or new?
curl -s https://logs.{env.domain}/select/logsql/query \
  -d 'query=context.app:dayside-piano AND _time:7d | stats by ("data.linkVerdict") count() as n'
```

Fields: `data.linkVerdict` (`VERIFIED`/`ZOMBIE`/`DOWN`), `data.outVerified`,
`data.loopMisses`, `data.loopRttMs`, `data.bleUptimeS`, `data.bleReconnects`.

**`ZOMBIE` = BLE says CONNECTED and the piano never echoed.** That is the outage,
named, in every heartbeat. Nothing alerts on it.

### Two LogsQL traps that cost real time

- **`-d 'limit=N'` truncates BEFORE the `| sort by (_time)` pipe** — you get an
  arbitrary N rows and then sort them, not the newest N. Put the limit inside the
  pipe: `| sort by (_time desc) | limit 120`.
- Quote dotted field names in `by (...)`: `by ("data.linkVerdict")`.

---

## 6. Confirmed history

| Date | Root cause | Cured by |
|---|---|---|
| 2026-08-22 | Web MIDI output handle went zombie; watchdog guarded on conditions that were false | `resetLink()` auto-escalation |
| 2026-08-23 | Same, one layer down — sends moved to the bridge path | `forceResetLink` (L2 radio bounce) |
| 2026-08-26 | **Chromium's Web MIDI wedging the shared Android GATT queue** | quiesce browser → L2 → reload (§4) |
| 2026-11-18 | **Phantom `CONNECTED` with no JamCorder client** (§4a), trigger unknown | Tablet reboot |
| 2026-12-11 | **Stale GATT service cache on the tablet** (§4b), after two JamCorder network drops | `pm clear com.android.bluetooth` (USB), `/midi/gatt refresh=1`, L3 re-pair |
| 2026-12-12 | **The page's connect burst wedging Android's MIDI writer** (§4c), after the §4b cache refresh | `WriteHold` in the payload |
| 2026-12-12 | **A silent piano**: after the JamCorder was power-cycled the piano listed on USB and took writes but sent nothing (`usb.in` 0) | Piano plug off 12 s, then on (§7e) |
| 2026-12-31 | **A hung MIDI box**: answers ping, web page and Bluetooth dead for 18 hours; why it hung is not known | Box unplugged for 10 s (§7e) |
| 2027-01-01 | **A frozen tablet**, hidden behind the hung box: the link's thread stuck in Android's MIDI service since 20:30 the evening before | Tablet restart (§7e) |

**2026-08-26 timeline.** Last `VERIFIED` beat `2026-08-25T17:49:28Z` (RTT 38ms);
`ZOMBIE` from `17:51:30` **on the same unbroken GATT connection** (`bleUptimeS` kept
climbing, `bleReconnects` unchanged) — the link never dropped, writes just stopped
landing. 1,148 probes / 0 echoes over 19h.

**Ruled out by test, in order** — every one of these returned `ble.in` delta 0:
`/connect` ×104 · `/reset` with the page live · JamCorder reboot · a kiosk app restart ·
**full tablet reboot** · removing `speakerMac` to stop a 3,781-reconnect A2DP loop.
Ruled out by logic: stale GATT handle cache, and bond/security permission (§3).

The A2DP theory was the strongest fit and still died: BR/EDR paging starving BLE TX
would explain a Write-Command-only failure exactly, but stopping the loop
(`reconnects: 0`) changed nothing.

---

## 7. Fixed in code (2026-08-26)

1. **The browser no longer touches Web MIDI when the bridge owns OUT.**
   `useWebMidiBLE` skips `requestMIDIAccess()` entirely in bridge mode and
   *relinquishes* any ports grabbed during the boot race (`bridgeOwnsOut` /
   `relinquishWebMidi`). This removes the second GATT client — the root cause, not
   another recovery rung — and makes §4's manual quiesce unnecessary.
   Covered by `useWebMidiBLE.bridgeOwnsOut.test.js`.
2. **The escalation ladder re-arms on continued failure.** `episodeEscalated` was a
   one-shot boolean cleared only by an echo, so with no echo the strong rung fired
   once per process lifetime and degraded permanently to `connectNow()` every 10 min
   — 104 useless kicks over 19 hours. Now exponential backoff (0, 30m, 1h, 2h, 4h
   cap) that never abandons the rung. `Loopback.escalationBackoffMs()`.
3. **`bridgeOutUp()` reads the body it already fetched.** `outVerified` is surfaced
   as `bridgeOutVerified()` and logged (`bridge-out.unverified`). It deliberately
   does **not** gate routing: falling back to Web MIDI on an unverified link would
   re-create the second GATT client at the worst possible moment.
4. **The health check uses the loopback echo** (`/loopback`), not a lifetime counter
   thresholded at zero.

## 7a. The bridge process itself dies (2026-09-30)

**Symptom:** the kiosk banner says "Piano connection lost. Piano did not reconnect in
time." On 2026-09-30 the old APK's port refused connections while Fully answered. The JamCorder's
`/api/bluetooth/state/get` shows `"clients": []`.

This is not the one-way outage. Nothing held the BLE link, because the bridge process
was gone.

**What happened.** The bridge last started 2026-09-27 05:00 local and stopped that
evening. The last heartbeat was 2026-09-28T00:09Z, and it showed a healthy link. The
crash log holds no `CRASH` entry, so no Java exception killed it. It stayed dead for
two days. When the tablet rebooted on 2026-09-30, it still did not come back. A
process Android merely killed comes back through `START_STICKY` and the boot
receiver. Staying down through a reboot means the app was **force-stopped**, which
cancels its alarms and blocks its broadcasts until something launches it explicitly.
The battery-optimization allowlist held Fully but not the bridge, and Samsung's
sleeping-apps feature force-stops apps outside it. That is the likely killer. The
sandbox cannot read app-ops or the Samsung sleeping list, so it is not proven.

Meanwhile the backend's MIDI-wake WebSocket logged 7,950
`piano-midi-wake.ws.reconnect` warnings, and nothing read them.

**Recover by hand.** On the Dayside Station app the bridge is part of the kiosk app, so a
dead bridge means a dead or stopped payload:

```bash
dd lifeline status          # is the shell up, and which payload is active?
dd lifeline restart         # restart the payload in place
dd status                   # ble.state CONNECTED; then dd post /loopback
```

A force-stopped app has no lifeline either. Start it with ADB:
`adb -s {tablet}:5555 shell am broadcast -n <package>/dev.daysidestation.dayside.shell.BootReceiver -a dev.daysidestation.dayside.KEEPALIVE`
(see "When a kiosk is dark or unreachable" in `__docs/reference/android/README.md`).

**What restarts it without a person:**

| Layer | Where | Covers |
|---|---|---|
| Bridge supervisor | DS backend, prod container only (`PianoBridgeSupervisorService`, config `piano.bridge_supervisor`) | A payload that stopped answering: `POST /restart` on the app's lifeline after two failed 30 s checks (backoff 1, 2, 5, 10, 30 min). Pushes if still down after 5 min, and pushes "back" when it recovers. See `__docs/reference/integrations/adb.md`, "The piano bridge" |
| Keep-alive alarm | `ShellKeepAlive` in the app's shell | Kills, every 5 min, and an uncaught exception a few seconds later. Not force-stop |
| Battery exemption | `/status` → `batteryOptExempt` | Whether Samsung's sleeping apps can force-stop the app |

**Reading the supervisor:**

```bash
curl -s {env.log_store_url}/select/logsql/query \
  -d 'query=_msg:"piano-bridge.supervisor" AND _time:24h | stats by (_msg) count() as n'
```

Events: `started`, `healthy` (every 10 min), `check-failed`, `down` (error),
`relaunch`, `recovered`, `one-way-suspected`, `one-way` (error), `alert-sent`,
`alert-unsent` (error: no `notify_service`), `not-started` (error: bad config). A
gap in `healthy` means the supervisor itself is not running.

---

## 7b. Speaker self-healing (2026-10-23)

**Symptom:** the piano plays, the screen works, but videos, karaoke and the synth are
silent. The kiosk's audio goes out the piano's Bluetooth A2DP sink ("J2-USB
Bluetooth" is the name the piano's **built-in** Bluetooth speaker module advertises;
there is no separate dongle), and the audio guard mutes the tablet's own
speaker by design. A dropped sink means silence. `bridge.heartbeat data.speaker:false`
while `data.linkVerdict:VERIFIED` is the signature.

**Why the bridge's own retry can't fix it.** In logcat the stack pages the piano's module, then
`bt_sdp: SDP - Rcvd conn cnf with error: 0x4` → `A2DP service discovery failed`: the
module refuses the L2CAP channel. `A2dpConnector`'s 20 s `connect()` returns `true` every
time and never lands (29 attempts on 2026-10-23). A tablet Bluetooth off/on revived it
once; a piano power-on always does.

**The ladder** (DS backend, `PianoBridgeSupervisorService` + `PianoSpeakerRecoveryPolicy`).
It opens when the speaker is down with the piano on for two 30 s checks, and runs
silently whether or not anyone is at the piano:

| Rung | Action | Checked after |
|---|---|---|
| 1 | A2DP disconnect → connect (`POST /speaker/reconnect`) | 15 s |
| 2 | tablet Bluetooth off → 5 s → on (`POST /speaker/bt-cycle`) | 75 s |
| 3 | the same with 15 s off | 90 s |
| 4 | piano plug off 10 s → on (HA `switch.turn_off/turn_on`) | 60 s |
| 5 | piano plug off 30 s → on | 90 s |

The piano powers itself on when its plug comes back (14.9 W three seconds after
`turn_on`), so a plug cycle is a full unattended reboot of the piano and its Bluetooth module — the only way to reset it. The BT
windows are long because the one BT-cycle recovery on record took 55 s from Bluetooth-on
to A2DP up; a shorter window judges a working cycle failed and the next rung tears it
down. Before each plug rung the supervisor pins the tablet screen to its current state
(`ScreenOverrideService`, for off-time + check window). That stops the power-sync
authority from blanking the screen at 15 s of "piano off" or pulsing it at the power
edge. A person's own screen override is never replaced. Limits:

- At most 2 plug cycles per rolling hour.
- No plug cycle while piano power reads `unknown`.
- The counter only resets after 10 healthy minutes, so a flapping speaker keeps climbing.
  Switching the piano off resets it too, since that reboots the module: the next power-on
  starts at rung 1, never at a plug cycle.
- If all five fail: one push ("Piano speaker won't reconnect"; the text says so when the
  plug rungs were skipped, and why). The kiosk banner reads "Speaker needs help — a
  grown-up has been told" only once HA actually accepted that push. Until then it reads
  "— please tell a grown-up", and the push is retried every 30 s. The ladder retries from
  rung 1 an hour later.
- If the plug can't be turned back on: an immediate "Piano is unpowered" push.

**Config** (`household/piano/config.yml`, top level):

```yaml
speaker_recovery:
  enabled: true
  plug_entity: switch.<piano plug>
  max_plug_cycles_per_hour: 2
  healthy_reset_ms: 600000
  give_up_backoff_ms: 3600000
```

**Reading it:**

```bash
curl -s {env.log_store_url}/select/logsql/query -d 'query="piano.speaker" AND _time:24h'   # dropped / attempt / recovered {rung} / gave-up
curl -s {env.log_store_url}/select/logsql/query -d 'query="bridge.a2dp" OR "bridge.bt-cycle" AND _time:24h'
dd get /speaker   # speaker.connected, reconnects, guard.clampsPerMin
```

`piano.speaker.recovered {rung}` says which rung worked.

**The repair lease.** Before each rung the supervisor takes the tablet's repair lease as
`backend-speaker` (`POST /doctor/lease`), with a time-to-live of the rung's duration plus
its check window. It passes `lease=backend-speaker` on the tablet calls the rung makes and
releases the lease when the check window ends, or when the ladder recovers, ends or gives
up. See §7e for the lease itself and for how the link ladder uses it.

- **Held by someone else (`409 busy`).** The rung does not run and does not count as an
  attempt. The episode keeps its place and asks again next tick, and
  `piano.speaker.deferred` carries `reason: "lease"` and the `holder`.
- **A person is repairing.** When the lease is pre-empted by `doctor-person`, or `/doctor`
  shows a `doctor-person` lease, the ladder takes no action until 2 minutes after that
  lease ends (`piano.speaker.deferred`, `reason: "person"`). Alerts still go out.
- **No lease endpoint.** A tablet whose `/doctor/lease` answers 404 is treated as having
  no lease, and the ladder acts as it did before leases.

**Repair on request.** The panel's speaker card runs the same ladder:

```bash
curl -s -X POST https://{env.domain}/api/v1/piano/speaker/repair \
  -H 'content-type: application/json' -d '{"deviceId":"<tablet id>"}'
curl -s 'https://{env.domain}/api/v1/piano/speaker/repair?deviceId=<tablet id>'
```

`POST` opens a speaker episode at once, with no two-check debounce, and runs the ladder
from rung 1. It answers `202 {"ok":true,"episode":{…}}`, and the first rung runs in the
background. If an episode is already running, or the tablet's lease is held by another
owner, it answers `409 {"ok":false,"code":"busy","episode":{…}}` with the running state.
A `deviceId` that is not a plain id is `400 invalid_device`, one the supervisor does not
watch is `404 unknown_device`, and a backend with no supervisor (a dev container, or
`speaker_recovery` off) is `503 unavailable`.

`GET` answers `{"ok":true,"phase":"ok|recovering|gave-up","rung":<n>,"action":<name|null>,
"steps":[{"rung","action","startedAt","ok","error"}],"lastResult":<…|null>}`. `steps` lists
the rungs of the current ladder run, with `ok: null` while a rung runs. `lastResult` says
how the last episode ended: `{"ok","outcome":"recovered|gave-up|ended","rung",…}`. The plug
rungs (4 and 5) keep their hourly cap and need the piano on, exactly as above.

**Prevention (payload p33):**
- **A2DP only.** The module also offers the Headset (HFP) profile and Android connected it.
  A microphone open (voice feedback) reshuffles call audio onto an HFP link, and the
  speaker dropped seconds after three recordings on 2026-10-23. `HeadsetGuard` turns the
  speaker's HFP priority off and drops any HFP link. If Android refuses the priority write
  three times, it falls back to dropping HFP whenever it reappears, at most 10 times an hour
  (`bridge.a2dp.hfp-capped` when the cap is hit). The headset handle is re-requested every
  sweep, because the ladder's own Bluetooth cycle kills it. `GET /speaker` shows the
  last observation: `hfpConnected` (want `false`), `hfpPriorityOff` (`null` = unreadable),
  `hfpPriorityRefused`, `hfpDisconnects`, `hfpCapped`, `hfpProxyReady`. The log store gets
  `bridge.a2dp.hfp-disabled` only when something actually changed.
- **The Bluetooth panel's Connect leaves a working link alone.** It used to rebuild every
  connector, A2DP and BLE-MIDI both, even for the device already connected (the 18:04
  drop). `ConnectPlan` now makes the same device a no-op, or a nudge if it is down. Only a
  different device reloads.

**Readiness and the weekly summary (backend):**
- Every 24 h, and hourly while anything is broken, the supervisor checks that the bridge
  has the repair endpoints, that the HA plug is answering, and that a push target exists.
  One sighting is only `not-ready-suspected`, because HA restarting reads as an unavailable
  plug. A second sighting 10 minutes later is `piano.speaker.not-ready` (warn) and a push
  ("self-repair is broken: …"). The once-a-day budget is checked against `alert-sent` in the
  log store, so a redeploy does not re-alert. A quiet "working again" card follows the fix.
  With no push target configured, the problem is logged once a day at warn instead.
- Sunday from 18:00 household time, it reads the week back from the log store
  (`context.module:piano-bridge-supervisor`) and pushes drops and what fixed them, only if
  there were any. `piano.speaker.weekly-summary` is logged either way; finding it in the
  store is also what stops a Sunday redeploy from sending it twice.
- Re-pairing by hand: the module is discoverable only for a few seconds after the piano
  boots. Switch the piano on, then press Pair the speaker on the kiosk's Piano & speaker panel straight away.

**Measured on a live wedge (2026-10-23, piano idle, 484 failed reconnects):**
- An A2DP disconnect→connect (rung 1's action) changed nothing in 30 s.
- A tablet Bluetooth off/on (rung 2's action) changed nothing in 45 s. The Bluetooth
  process restarted (new PID) and the fresh stack still got `SDP conn cnf error 0x4`, so
  the wedge lives in the piano's module.
- A plug cycle (10 s off) brought the piano back to 17 W at +5 s and the speaker connected
  at +10 s. BLE-MIDI never dropped, because the JamCorder has its own power.

Expect most real recoveries to report rung 4.

---

## 7c. Lesson video stalls — is it the tablet's Wi-Fi? (2026-10-28)

**Symptom:** a lesson video buffers over and over while the server, Plex and the LAN
look healthy. On 2026-10-28, delivery to the tablet fell to 0.01–1.2 Mbps against a
2.4 Mbps file for seven minutes. The tablet's link could not be checked because
nothing recorded it.

The app samples the link every 10 s (`WifiLink` in the app's core, `GET /wifi`). Line up the stall window against it:

```bash
curl -s {env.log_store_url}/select/logsql/query -d 'query=context.app:dayside-piano
  AND _msg:="bridge.wifi" AND _time:1h | sort by (_time desc) | limit 400'
curl -s {env.log_store_url}/select/logsql/query -d 'query=context.app:dayside-piano
  AND _msg:="bridge.wifi.roam" AND _time:24h'
```

How to read it:

- **`data.rssi` and `data.linkSpeedMbps` stay healthy while `data.rxKbps` falls below
  the video's bitrate:** the radio link is fine, so look upstream or at airtime
  contention on the channel.
- **`data.degraded:true` (level `warn`) during the stall:** a weak signal
  (`rssi <= -75`) or a low PHY rate (`< 20` Mbps) on the tablet's side.
- **A `bridge.wifi.roam` row, or a change of `data.band`, inside the window:** a roam.
  A move from 5 GHz to 2.4 GHz also puts the video on the band that Bluetooth A2DP
  (the piano speaker) shares.
- **No `bridge.wifi` rows for the window:** check whether rows with a matching
  `_time` arrived later. Samples taken while offline are queued and sent with their
  original timestamps, so a late batch of `data.connected:false` rows means the
  tablet really lost its association.

Two blind spots:

- **Where `data.bssid` comes from.** Android 10 redacts the BSSID unless Location
  *services* are on; holding the permission is not enough. Location services stay off
  on purpose, because their scans load the link being diagnosed. The old APK fell
  back to Fully Kiosk's BSSID; the Dayside Station app has no such fallback, so when Android
  redacts the BSSID `data.bssid` is null, roams cannot be seen and a missing
  `bridge.wifi.roam` row proves nothing. `data.bssidSource` is `wifimanager` when a
  BSSID was read and null when it was redacted. `data.band` and `data.freqMhz` still
  change on a roam between bands.
- **Do not lean on `navigator.connection` in the WebView.** Its `downlink`/`rtt` are
  coarse and capped, so they cannot show a collapse like this one. Use `rxKbps` here.

On a stall the kiosk Player asks the app for a fresh sample through the piano page
tool `wifi` (`bridgeWifiProbe.js`) and logs it together with recent ones. From a
shell, run `dd get /wifi fresh=1`.

---

## 7d. A played note wakes the screen through a manual off hold

A grown-up turning the tablet's screen off for a while (`DeviceScreenControlService`,
"screen off for N minutes") holds it two ways: the backend's screen override, which
the screen authority enforces on each reconcile tick, and a deadline relayed to the
device's own note wake, so a key press in the meantime does not light the panel.

The deadline reaches the app's `screen-power` note wake as
`power.wakeSuppressUntilSec` (epoch seconds), through `POST /settings` for that one key
on the control port, with the token header.

Waking the panel on purpose clears the hold (the app gets `0`). A hold lasts at most
24 hours. A hold left behind by a backend restart or a failed relay is re-synced by
the bridge supervisor on its next reachable check (`piano-wake-hold.resynced`). Check
it with `dd settings get power.wakeSuppressUntilSec`
and in the log store with `piano-midi-wake.suppress-relayed` /
`suppress-relay-failed`.

## 7e. The one-way link repairs itself (2026-12-09)

**Before this:** the supervisor noticed a one-way link and only pushed. The tablet's
doctor ran its own Bluetooth rungs (L1 reconnect, L2 radio bounce, L3 re-pair), then
read the piano as off USB and stopped. On 2026-12-09 OUT stayed dead for about an hour.
A Jamcorder reboot and two piano power cycles did not cure it. What did: park the
page, turn the tablet's Bluetooth off and on, then `POST /connect`.

**The ladder** (DS backend, `PianoBridgeSupervisorService` with `PianoLinkRecoveryPolicy`).
It opens after two 30 s checks with no echo while the piano is on. Each check takes a
fresh `POST /loopback`, so a stale `outVerified` on `/status` cannot open or close it.

| Rung | Action | How | Checked after |
|---|---|---|---|
| 1 | `linkCycle` | tablet `POST /bluetooth/power` off, 4 s, on, 8 s, `POST /connect` | 45 s |
| 2 | `adapterReset` | whatever resets the MIDI adapter (see below) | 90 s |
| 3 | `adapterPower` | the MIDI adapter's own smart plug off 10 s, then on. Only for an adapter that has stopped answering, and only when it has a plug | 90 s |
| 4 | `instrumentPower` | the piano plug off 10 s, then on (HA). This also re-enumerates the piano on the adapter's USB port | 90 s |

- **Adapter-agnostic reset.** The supervisor asks the adapter to reset and does not know
  how. `createMidiAdapterControl` reads the adapter's entry in `hardware/devices.yml`
  (`midi-recorder` by default) and picks an `IMidiAdapterControl` by `manufacturer`.
  A Jamcorder reboots over `POST /api/system/reboot`, then waits until its API answers.
  An adapter with no reset is skipped (`rung-skipped`, reason `adapter-cannot-reset`).
  To add a type, implement `IMidiAdapterControl` and add a case to the factory.
- **Why rung 4 follows rung 2.** After a Jamcorder reboot the piano stayed silent on
  USB (`usb.in` 0) until the piano itself was power-cycled.
- **Disruptive rungs wait for an idle piano.** Rungs 2 to 4 wait while keys are
  arriving (the doctor's `bytesInSinceLast`) or a Studio take is playing, for as long as
  that lasts. The count leaves out the doctor's own echo probe (note 1, which no key
  plays) and the piano's echo of the control and program changes the tablet wrote (the
  page's setup on every load: the same bytes back within 90 s, one echo per send; most
  come back in 150 ms, but the last of a burst can wait in the link for the next probe),
  so an empty room reads 0, also right after a reload, and a disruptive rung runs
  without waiting. A pedal, a sound or a volume that differs from what was sent counts. The
  probe's echo still counts as the piano answering when the doctor looks for evidence
  to close an incident. With OUT dead the piano still sounds from its own keys; a reboot and a power
  cut under a child in a lesson cost more (2026-12-09). `max_busy_wait_ms` sets a cap if
  one is ever wanted. An unreadable activity counts as busy.
- **The tablet doctor goes first.** While `/doctor` reports `fixing`, the supervisor does
  nothing: two radio bounces at once fight.
- **The doctor's ladder has five rungs.** `L1` drop the MIDI device and connect again;
  `L1b` refresh the GATT cache (`/midi/gatt?refresh=1`), then forget and connect; `L2`
  bounce the tablet's Bluetooth radio; `L3` forget the Jamcorder and pair again; `L4`
  clear the Bluetooth stack's data (`DevicePolicyManager.clearApplicationUserData` on
  `com.android.bluetooth`), wait for the adapter, pair the Jamcorder and connect. The
  verdict picks the first rung: `ble-stale-cache` (linked, the Jamcorder lists a client,
  none subscribed) starts at L1b; `ble-unbonded` (a subscribed client, no echo, no bond)
  starts at L3; `ble-down` and `ble-zombie` start at L1.
- **The doctor re-pairs only for a person** (shell 45). Automatic fixes stop at L2. A
  person's fix (`POST /doctor/fix`, or Fix on the panel) runs from the verdict's first
  rung through L3. L4 runs only when named (`from=L4`) and confirmed (`confirm=1`), and
  it reports `speakerNeedsPairing` when the speaker's pairing went with the rest. For
  `ble-unbonded` an automatic run does nothing and says `needs-a-person`. Unattended,
  Android's pairing consent is never answered on the kiosk, so every automatic L3 left
  the Jamcorder unpaired (five times on 2026-12-09).
- **One repair lease per tablet.** The doctor's automatic fix (`doctor-auto`), a person's
  fix (`doctor-person`), and the supervisor's link and speaker rungs (`backend-link`,
  `backend-speaker`) each take the lease before they touch the radio.
  `POST /doctor/lease?owner=&ttlMs=&rung=` takes or extends it and
  `POST /doctor/lease/release?owner=` gives it up; `GET /doctor` shows it as `lease`. While
  another owner holds it, `POST /connect`, `/forget`, `/midi/gatt` with `refresh=1` or
  `write=`, and `POST /bluetooth/power`, `/pair`, `/unpair`, `/connect`, `/disconnect`
  answer `409 {"code":"busy","lease":{…}}`. A caller acts under its own lease with
  `lease=<owner>`, or overrides with `force=1`; both appear in the log as
  `piano.link.lease` (`taken`, `extended`, `refused`, `preempted`, `released`, `expired`,
  `forced`). A person pre-empts any owner, which tells an automatic owner to back off. With
  no lease held every route works as before.
- **The supervisor under the lease.** Before each rung (`linkCycle`, `adapterReset`, `adapterPower`, `instrumentPower`) the
  supervisor takes `backend-link` with a time-to-live of the rung's duration plus its check
  window and `rung=<action>`. On the guarded tablet calls it makes (`/bluetooth/power`,
  `/connect`) it passes `lease=backend-link`, and it releases the lease when the check
  window ends, or when the ladder recovers, ends or gives up.
  - **`409 busy`** (another owner holds it): the rung does not run and does not count as an
    attempt, so the ladder keeps its place. `piano.link.deferred` carries `reason: "lease"`
    and the `holder`, and the next tick asks again.
  - **A person pre-empts.** `doctor-person` pre-empts any other owner. If it takes the lease
    mid-rung, the tablet answers the rung's next call `409`; if `/doctor` shows a
    `doctor-person` lease, or a take is refused because of one, the supervisor takes no
    action on either ladder until 2 minutes after that lease ends
    (`piano.link.deferred`, `reason: "person"`, logged once per back-off). The rung that was
    cut short is not counted either. A silent piano (§7e) is the one exception: the back-off
    does not hold back its power cycle, because the tablet cannot cut the piano's power.
  - **404 on `/doctor/lease`** (an older payload) means no lease: the rung runs as before.
  - Without `link_recovery` or `speaker_recovery` the supervisor makes no lease calls.
- **Only approved devices, each in its role** (shell 48). `bluetooth.allowedMacs` in the
  device file is `midi=<Jamcorder>,audio=<speaker>`. The panel refuses to pair, connect or
  accept a pairing with anything else, and refuses a connect in the other role
  (`not_allowed`); unpair and disconnect stay open. A bare MAC may take any role; empty
  allows any device. Added after people at the panel pointed the MIDI link at a gamepad,
  then at the speaker. To add a device, change the setting over the control API
  (`POST /settings`) and in the device file.
- **Pairing works on the locked kiosk** (shell 47). Owner-mode lock task refused to start
  Settings' pairing dialog and hid the notification fallback, so every pairing that needed
  consent (the speaker, the doctor's Jamcorder re-pair) was cancelled unanswered. A pairing
  the tablet starts now gets lockdown's timed exemption for
  `com.android.settings/.bluetooth.BluetoothPairingDialog`, revoked when the pairing ends.
  Verified 2026-12-10 00:28Z: speaker unpaired, re-paired locked in 4 s, kiosk back in 2.3 s.
- **A wrong or switched-off target is put back first** (2026-12-10). While the link is
  down, every tick reads the tablet's `/settings`: if `midi.targetMac`, `midi.targetName`
  or `midi.enabled` differ from the device file's values, the supervisor writes those
  back, reconnects, and judges the link 45 s later. If it is still dead the ladder runs
  from rung 1. This runs even after a give-up, and restarts the ladder at once
  (`piano.link.config-restored`, with the old and new values). An intentional change of
  instrument goes in the device file; a change made only on the tablet is undone the
  next time the link is down.
- **Verified live** 2026-12-09 22:12Z, after one of the Jamcorder's own timed reboots:
  `one-way`, rung 1 `linkCycle`, then `recovered` 26 s later, with nobody involved.
- **One ladder at a time.** The speaker ladder (§7b) and this one share the tablet's
  radio and the piano plug. When either runs a radio or plug action, the other neither
  acts nor judges until that action's check window ends. In the first live outage
  (2026-12-09 21:17Z) rung 1 restored the echo in 60 s. Twelve seconds later a speaker
  radio cycle broke it again.
- **A plug cycle survives a restart.** The cycle is written to
  `piano/plug-cycle.json` in the runtime cache before power goes off, and cleared once
  it is back on. At boot the supervisor turns back on any plug left in that file
  (`piano.plug.resumed`). On 2026-12-09 a deploy landed inside the 10 s off window and
  left the piano unpowered.
- **Limits.** At most 2 adapter resets, 2 adapter power cycles and 2 piano power cycles per rolling hour. Our own power
  cycle reads as "piano off" and does not end the episode. A piano switched off by a
  person does end it, quietly. After a give-up the ladder starts again 20 minutes later.
- **Who is told.** Nobody, if a rung fixes it. When the ladder runs out, one `one-way`
  push says the automatic repairs did not bring it back. A recovery after that push
  sends the "back" card. A server restart during an outage does not repeat the card: the
  supervisor first looks in the log store for one already sent. Without `link_recovery`, the old rule holds: a push after
  `one_way_alert_after_ms`.

### The hung MIDI box (2026-12-31)

**Tells.** The Jamcorder answers ping, its web page does not load, and a Bluetooth scan does
not find it. The doctor's verdict is `jamcorder-unreachable` and `/doctor` shows
`jamcorder.box: "hung"` (`off-network` when ping fails too). It once stayed like this for 18
hours. Its reboot request goes to the web server that has stopped, and the box has its own
power supply, so neither a reset nor the piano's plug reaches it.

**Cure.** Unplug the box's power, wait 10 seconds, plug it back in.

**What the repair does.**

- The backend runs one `linkCycle`, waits 3 minutes in case the box is only restarting, and then
  cuts the box's own plug (`adapterPower`) when `adapter_plug_entity` is set. Without a plug it
  sends one card that says to unplug the box. It never cuts the piano's power for this.
- When the box answers again the ladder starts over at once.
- Fix on the panel still tries the tablet's Bluetooth (L1 to L2) once per incident, since a dead
  web page does not prove a dead Bluetooth link. After that the panel shows the manual step and
  no Fix button. "Wait a minute" shows only for the first 3 minutes.

### The frozen tablet (2027-01-01)

**Tells.** `ble.state` stays `IDLE` with no `lastError` and no `reconnects`; `POST /connect`
answers `ok` and nothing follows. `ble.stuckMs` on `/status` keeps rising. The verdict is
`tablet-stuck`.

**Cause.** The thread that runs the link never returns from its first call into Android's own
MIDI service. That is inferred: jobs queued on the thread did not run, the adapter had been read
and the first connect had not begun, and the registration with that service is the call between
the two. Why the service hangs is not known. The link was last seen working while the box was hung and the tablet had retried about
500 times. Reconnecting, the Bluetooth radio, and six app installs did not clear it, because
the service belongs to Android and not to the app.

**Cure.** Restart the tablet (`POST /device/reboot`). On 2027-01-01 the link was back 7 s after
the app started. Allow 6 minutes: that restart, and one the evening before, each ran as three
boots about 2 minutes apart before the tablet stayed up. The cause of the extra boots is not
known (§8).

**What the repair does.** The doctor restarts the tablet by itself when the piano page is hidden and
the tablet has been up for at least 30 minutes, so it cannot loop. Otherwise the panel offers Fix,
which restarts it. The step (`tablet-restart`) is never logged as fixed; the check after the restart
says whether it worked. The backend runs no rung for it, and after 10 minutes sends one card that
says to restart the tablet.

### The silent piano (2026-12-12)

**Tells.** After the JamCorder is power-cycled or rebooted, the piano can stay listed
on its USB port, with both USB tasks running and `usb` among the active inputs, and still
send nothing. In `midiMsgCounts` the tablet's writes arrive (`ble.in` and `usb.out` climb
together) and `usb.in` stays at 0. The echo probe times out, and the tablet sees no keys.
Bluetooth is healthy, so nothing on the tablet or in the JamCorder's Bluetooth settings
changes it.

**Cure.** Cut the piano's power at the plug for 12 seconds, then switch it on. The echo
returns at once (`usb.in` climbs, round trip 31 to 59 ms). A JamCorder reboot makes it
worse, not better: the reboot is what silences the piano.

**What the repair does.**

- **The tablet doctor names it.** When the echo fails with the JamCorder up and the piano
  listed on USB, the doctor reads `usb.out` and `usb.in` before the probe and again about
  1.5 s after it. If `usb.out` rose and `usb.in` did not, the verdict is `piano-silent`.
  It is checked before `ble-stale-cache`, `ble-unbonded` and `ble-zombie`, and only when
  both reads are valid. `/doctor` shows `usbIn` and `usbOut` in its `jamcorder` block.
- **No Bluetooth rung runs for it.** An automatic run does nothing. A person's Fix
  answers `needs-a-person` with "The piano stopped answering. Restarting the piano."
  The panel shows that line with no Fix button.
- **The backend jumps to the plug.** The supervisor reads the doctor's verdict. For
  `piano-silent` with the piano on, the ladder skips `linkCycle` and `adapterReset` (logged
  as `rung-skipped`, reason `piano-silent`) and runs `instrumentPower`. `piano.link.attempt`
  carries `reason: "piano-silent"`. It never runs `adapterReset` for a silent piano. The
  usual limits apply: at most 2 power cycles an hour, and the wait for an idle piano
  (keys arriving, or a take playing). A silent piano sends no keys, so the doctor's
  `bytesInSinceLast` reads 0 and the wait ends at once unless a take is playing.
- **A person's back-off does not hold it back.** The back-off still blocks the Bluetooth
  rungs, but not the power cycle for a silent piano, because the tablet cannot cut the
  piano's power. A person's repair that is still running (its lease held) is waited out.
  The back-off lasts until 2 minutes after the person's lease ends, since a person's run
  is finished when its lease is released.

**Config** (`household/piano/config.yml`, top level). The plug and the screen hold are
shared with `speaker_recovery`.

```yaml
link_recovery:
  enabled: true
  adapter_device: midi-recorder      # hardware/devices.yml key; manufacturer picks the reset
  # plug_entity: switch.<piano plug> # defaults to speaker_recovery.plug_entity
  # adapter_plug_entity: switch.<box plug> # the MIDI box's own plug; never the piano's
  max_adapter_resets_per_hour: 2
  max_power_cycles_per_hour: 2
  # max_busy_wait_ms: unset = disruptive rungs never run while someone plays
```

**Reading it:**

```bash
curl -s {env.log_store_url}/select/logsql/query \
  -d 'query=_msg:"piano.link" AND _time:24h | sort by (_time)'
```

Events: `recovery-configured` (at boot, with the adapter's kind and whether it can
reset), `one-way` (warn, the episode opened), `attempt`, `attempt-ran` (`accepted`: the command was
taken), `attempt-result` (`ok`: the piano answered afterwards), `waiting` (debug), `rung-skipped`,
`deferred` (`reason`: `busy` for an idle piano, `lease` with the `holder`, or `person`), `recovered` (with the rung that did it), `ended`
(the piano was switched off), `gave-up` (error), `instrument-unpowered` (error) and
`adapter-unpowered` (error).

---

## 7f. The Piano & speaker panel

The maintenance drawer's "Piano & speaker" entry (hint "Check and fix the piano link and
sound"; the primary entry while the piano is down) opens the panel that replaced both the
old "Repair connection" tile and the Bluetooth pairing tool. The drawer's own status line
stays. The panel is `PianoLinkPanel.jsx`; its states and words come from
`pianoLinkState.js`.

**Two cards, each judged by the signal that cannot lie.**

| Card | Working | Not working |
|---|---|---|
| Piano link | The piano echoed the tablet's probe within 60 s ("The piano hears the tablet", with the round trip) | No echo on the last two probes, or the doctor's verdict is not `ok`. The card adds the verdict in words |
| Speaker | The audio guard reports the sink connected and routed ("Sound is playing through the piano") | The sink is down with the piano on ("No sound from the piano speaker") |

A card reads "Checking…" until it has a reading, "The piano is off" (no Fix) when the
doctor reads the piano off its USB, and shows the repair steps while a repair owns the link.
`needs-a-person` shows the doctor's advice word for word. When another owner holds the
repair lease, the card names it with the seconds left ("The backend is resetting the
piano's Bluetooth box… (40 s)"), hides Fix, and leaves the lease alone.

**Fix.** The piano card's Fix calls the page tool `fixDoctor(null, false)`: the doctor picks
the first rung from its verdict and runs through L3, and the card lists each rung as it runs
("Reconnecting… ✓ didn't help"). If that run ends unfixed, the card offers "Try the deep
fix". It asks "This will reconnect the speaker too. Continue?" and then calls
`fixDoctor("L4", true)`; no parent code is needed. The speaker card's Fix posts
`/api/v1/piano/speaker/repair` for the tablet, then reads the same route every 2 s while
the phase is `recovering` and lists the ladder's steps (§7b). When the tablet reports the
speaker unpaired, or an L4 run says it needs pairing, the card shows "Pair the speaker",
which sends the bluetooth pair command for the approved audio device.

**Test.** The piano card's Test calls `probe()` and reads `loopback()` for the echo. The
speaker card's Test plays a short tone through the page's own audio output, which is the
speaker's path, and asks "Did you hear a beep?".

**Advanced.** A collapsed row at the foot opens the raw readings (`ble.state`,
`gattConnected`, the piano box's clients, subscriptions and MTU, the bond, the last error)
above the previous Bluetooth device list and its Pair, Forget, Connect and pairing-reply
controls, unchanged.

**Older tablets.** A tablet payload without the new page tools still works: the panel
reads what it has, hides the deep fix unless the doctor reports a `lease`, and says "This
tablet can't test the piano link yet" when `probe()` is missing. A backend without the
speaker repair route hides the speaker's Fix.

**Log events.** `piano.maintenance.*` stays. The panel adds `piano.link.panel.fix`
(`phase`: `start`, `step`, `result`), `piano.link.panel.test`, `piano.link.panel.pair-speaker`
and `piano.link.panel.advanced`.

---

## 7g. The kiosk window vanishes while the app lives on (2026-12-14)

The kiosk Activity can be destroyed with the app process still running: the bridge,
MIDI and heartbeat carry on, while `/console/status` reads `ready:false`,
`reason:"no kiosk activity"`, `rendererAlive:false` with `rendererLosses:0`. Every
played note then woke a display that dropped straight back off, because the
keep-screen-on flag went with the window.

**It repairs itself now.** The app starts the window again after 5 s, at the page it
was on, and never clears storage (see the kiosk reference, "A destroyed kiosk
Activity is started again"). Look for `kiosk.activity.lost` →
`kiosk.activity.relaunched` → `kiosk.activity.recovered`, then `frontend-start`.
The line before the loss, `kiosk.lifecycle` with `event:"destroyed"`, carries the
cause candidates: `finishing`, `changingConfig`, `ramFreeMb`, and any `trim` lines
just before it.

**Drill it, never with adb.** The tablet has no USB debugging, by design. Run
`ops:scripts/piano-kiosk-idle.sh`; only on exit 0, send
`POST /api/v1/admin/household/devices/<piano device>/console/actions/drill-kiosk-loss`.
The backend asks the same idle rule first (a game on screen: `409
DRILL_REFUSED_GAME_ON_SCREEN`; a child active: `409 DRILL_REFUSED_CHILD_ACTIVE`;
log store unreadable: `503 DRILL_IDLE_UNKNOWN`), and the tablet refuses on its own
when it was touched or played in the last 5 min (`child_active`), or its payload has been up
less than 5 min (`just_started`). Expect
`kiosk.drill.started` → `kiosk.activity.lost` → `relaunched` → `recovered` (each
with the `drillId`), then `frontend-start` from the SM-T590, and `/console/status`
back at `ready:true`.

**Drill a piano power-on, too.** The doctor's power-on path (piano off USB, then back,
booting) is proven without waiting for someone at the switch: run
`ops:scripts/piano-kiosk-idle.sh`; only on exit 0, send
`POST /api/v1/admin/household/devices/<piano device>/console/actions/drill-piano-power`.
The server cuts the piano's plug for 90 s and restores it (see the device console
reference for its refusals). Expect `piano.drill.power.started` → a
`piano.doctor.incident.opened` with `piano-off-usb` → `piano.doctor.manual`
`"piano on usb again"` → `piano.doctor.incident.closed` with
`resolvedBy:"manual: piano power"`, and no other `incident.opened` or
`piano.maintenance.opened` in the two minutes after it; `/console/status` stays
`ready:true` and locked.

**The backend backs it up.** When the MIDI wake reads the kiosk window as missing
(the adapter's `kioskWindow`) on two wakes in a row (an unknown read in between
starts the count again) it logs `piano-midi-wake.kiosk-missing` (warn, once per episode),
asks the console's foreground action once (`piano-midi-wake.kiosk-foreground`),
and stops poking the screen for 60 s; it asks again if the window is still gone
after that. `piano-midi-wake.kiosk-recovered` ends the episode. A status read that
fails never counts as missing.

**By hand:** the console's **Foreground** action now wakes the display and starts the
window when it is gone (200 with `attached:true`; `screenOn:false` when the display
could not be woken). `restart-app` is no longer needed for this.

## 8. Still open

- **One restart request, three boots** (seen 2026-12-31 and 2027-01-01, not on 2026-12-28). The
  second and third boot each begin 20 to 30 s after the app starts, before Android reports that it has
  finished booting, and the app did not ask for them. The system log does not survive the boot: to find
  the cause, read `/debug/logcat` in the first 20 s after the app starts.

- ~~**Nothing alerts.**~~ Closed 2026-09-30 by the backend bridge supervisor (§7a). It
  pushes when the piano is on and the echo has been missing for 10 minutes.
- ~~**Nothing repairs a one-way link from outside the tablet.**~~ Closed 2026-12-09 (§7e).
- **Chromium leaks MIDI device connections.** Observed 9 listeners / 6 device
  connections to a one-device list, same device listed twice; a kiosk app restart
  under Fully did not free them (same PID). Fix 7.1 avoids creating them on the kiosk, but the
  leak itself remains for any page that does use Web MIDI.
- **Heartbeats ship lossily** (seen on the old APK) — `data.beatFailures.logStore: 271`,
  `IOException: unexpected end of stream`. Gaps are the shipper, not the device.
- **The A2DP speaker reconnect loop** (3,781 reconnects, attempt every ~3s) is real
  and unexplained. Not this bug, but worth its own look.
- **L4 is untested on a tablet.** The rung needs the app to be device owner and Android 9
  or later. Check `speakerNeedsPairing` in its result, and pair the speaker again.
- **The lease covers the routes, not every caller.** The doctor's own Bluetooth rungs and
  the page's `bluetoothCommand` do not go through the guarded HTTP routes, and the lease
  is lost when the app restarts.

---

## 9. Reference

- Tablet (kiosk): `<tablet-ip>` — the Dayside Station app's control port and lifeline (ports from the device file)
- JamCorder (`midi-relay-01`): web `<jamcorder-ip>` (**DHCP — it drifts**), BLE `aa:bb:cc:00:10:01`
- Piano: Roland MDG-400 / `MG-300 Grand Piano` on JamCorder USB
- Path IN:  piano →USB→ JamCorder →BLE→ the app's `midi-bridge` →`window.dayside.piano`→ page
- Path OUT: page →`window.dayside.piano`→ `midi-bridge` →BLE→ JamCorder →USB/DIN→ piano
- Prior investigation: `ops:docs/_wip/bugs/2026-08-22-piano-midi-one-way-outage.md`


## Page health on the Dayside Station app

The tablet runs the DaysideStation Android app since 2026-12-08. It has no render
watchdog and no automatic low-FPS recovery: the old piano APK's `/kiosk` watchdog
(liveness and responsiveness verdicts, FPS thresholds, decision IDs, the restart
prompt) went with that APK. A slow or dark page is diagnosed and recovered by hand:

| Need | Command (`dd` = `node tools/cli/dayside-device.cli.mjs piano`, see the [fleet CLI](../reference/android/README.md)) | Route |
|---|---|---|
| What the kiosk is showing, and whether its window is up | `dd kiosk` | `GET /kiosk/status` |
| Reload the page | `dd reload` | `POST /kiosk/reload` |
| A wedged WebView renderer | `dd renderer-reset` | `POST /kiosk/renderer/reset` |
| Restart the app's payload | `dd restart` | `POST /kiosk/restart` |

The answers and failure codes of each route are in
[the kiosk reference](../reference/android/kiosk.md). The backend's piano supervisor
watches the MIDI bridge, not the page; see section 7a.

## Repeated video controls and responsiveness

The video player admits skips through the existing 700 ms burst governor (at
most 60 seconds forward per burst), then sends them through one seek in flight
plus one latest target. Restart and scrub requests share that queue. A matching
`seeked` event releases the latest target; after five seconds without completion,
the queue discards pending work. Relative controls also check that deadline
before reading the queued target, so a delayed timer cannot retain an expired
cursor. Leaving the player or changing its content or
media element clears the queue. Backward seeking and sequential lesson limits
continue to apply. The queue does not grant watched credit.

A bounded queue reduces repeated browser work. It does not establish the cause
of a historical sustained slowdown. Diagnose presentation separately from native
liveness and preserve the existing bridge/ownership release gates.

Run the isolated fixture profile from the repository root (requires the existing
Playwright/Chromium tooling and `ffmpeg` on PATH):

```bash
BASE_URL=http://127.0.0.1:1 npx playwright test \
  --config tests/_infrastructure/config/playwright.config.mjs \
  tests/live/flow/piano/incident-responsiveness.runtime.test.mjs --workers=1
```

The explicit `BASE_URL` suppresses the shared test configuration's household
server startup. The test starts its own ephemeral loopback fixture server,
bundles the real piano video component/controller with mocked context and player
boundaries, and generates a 120-second 320×180, 30 fps VP8 WebM using ffmpeg's
`testsrc2` source. Its mock player seeks an actual video element. Play-log replies
carry no credit; every other request is rejected, including cross-origin traffic.
It never opens household media or writes learner history.

The attached `piano-fixture-profile.json` records three local sequences: frame
interval percentiles, long tasks, React commits, seek dispatches, media
mount/disposal counts, named media handler cleanup, and MIDI subscriptions. CSS
is omitted, so the fixture makes no layout or full-kiosk rendering claim. To
compare a committed revision, set `PIANO_PROFILE_ONLY=1` and
`PIANO_PROFILE_BASELINE_REF=<commit>`; the harness reads that revision of
`PianoVideoPlayer.jsx` without changing the checkout.

Desktop fixture success does not satisfy device acceptance. After deployment is
authorized, capture 20 complete sequences and a 30-minute on-device MIDI/video
soak with frame distributions, handler/media-instance counts, native CPU and
thermal evidence, browser/build identity and native responsiveness/liveness
edges. If sustained slowdown still reproduces, keep the repair unaccepted and
prepare a measured WebView/runtime or hardware remediation candidate.
