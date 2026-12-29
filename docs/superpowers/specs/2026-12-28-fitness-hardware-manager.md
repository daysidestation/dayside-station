# Fitness Hardware Manager

Proposed specification · 28 December 2026

## Problem and outcome

A garage workout can display heart rates while half its receiver coverage is gone. A healthy WebSocket and a running service concealed two stale USB handles. Restarting the sensor bridge restored one radio. The second still failed USB identification. The person at the TV could see intermittent readings but had no way to tell which physical receiver had failed.

Fitness should answer three questions from the TV in under ten seconds.

1. What should be connected here, and what is actually usable?
2. Which physical device, port, service or signal path needs attention?
3. What has already been tried, and which safe checks can I run without interrupting the workout?

The Linux station owns discovery and hardware operations. Fitness presents the local station's evidence. A build without this capability continues to run Fitness unchanged.

## Experience

Use one registered identity, `hardware-manager`, with two presentations following the [application registry](2026-12-28-application-registry-design.md).

- **Widget** in Fitness settings and optionally a dashboard panel. Show a quiet summary while ready. Show the highest priority problem and counts during a fault. Select it to open the applet. No recurring toast, forced navigation or takeover of playback.
- **Applet** opens in a right drawer from the Fitness home settings and the player sidebar's Settings → Hardware. Provide the same entry without requiring a workout. In immersive playback, use the existing sidebar invocation. Return to the exact caller, focus and scroll position on Back. Back from detail returns to the list first. Preserve player, timers, audio, workout, HR collection, governance and emergency controls.
- **Inputs** support touch, arrows, Select and Back. A row has one focus stop. Use large text, labels and icons alongside color. Keep selected rows stable when USB addresses change. A new fault must never move focus onto an action.

Illustrative display using fictional installation labels

```text
Hardware                         Checked 4 s ago
ANT+ receivers                   Degraded · 1 of 2 scanning
  A · TV stand · blue label      Scanning · packets 1 s ago
  B · Bike wall · yellow label   USB identification failed ›
Display                          Ready · 1080p 60 Hz
Camera                           Present · idle
Microphone                       Ready · selected
TV serial control                Open · last reply 32 s ago
Keypads                          2 of 2 bound
All connected hardware           12 devices · 2 hubs          ›
                                 [Check again]          [Back]
```

Detail shows a human label, model, physical chain (machine → hub label → socket number), expected role, current evidence at each layer, last known good time, last change, next automatic retry and recent recovery results. Show the most specific supported explanation. For example, “USB identification timed out. The other receiver is still scanning.” If an identity is inferred from a previously mapped port, say “Last seen here”. If no label is known, show the hub path and nearby identified siblings. Never invent a physical location. A commissioned label or diagram must distinguish two visually identical receivers without unplugging one. Highlight the active row when a physical connect event occurs.

## Heart-rate cards

Use a shared receiver warning above the heart-rate cards and a local warning on the affected rider. These answer separate questions. The first describes station coverage. The second describes how recently that rider's signal arrived.

| Evidence | Placement and copy | Behavior |
| --- | --- | --- |
| Both scanners ready | No warning | Keep the normal roster layout. |
| One of two scanners ready | Amber broken antenna icon and **ANT+ · 1 of 2** above the cards | Select to open receiver details. Keep live readings visible, including the rider's zone. |
| No scanners ready | **ANT+ unavailable** in the same space | Show one shared fault. Suppress duplicate ANT+ loss messages on each card. Keep Bluetooth readings independent. |
| Previously active rider misses packets for the configured HR stale interval, default 5 seconds | Broken radio icon and **No signal · 8s** on that card | Replace stale BPM with a dash. Count elapsed seconds since the last packet. Other riders keep their readings. |
| Packets continue but the beat count freezes or a reading is invalid | **No reading** on the affected card | Do not label this a radio fault. A steady BPM with advancing beat counts is valid. |
| Station telemetry is stale or disconnected | **Receiver status unknown** or **Station offline** above the cards | Stop attributing new gaps to individual radios. Show observation age in detail. |

Derive the denominator from the compiled role count. Reserve the warning area so cards do not jump. Never obscure names, targets or timers. A text label and icon carry meaning independent of zone colors. No alarm, blocking modal or flashing. Clear an individual warning on the next accepted fresh reading and the shared warning after two consecutive healthy observations. Announce state changes once to assistive technology, without reading the seconds aloud every second. Avoid signal bars. A measured RSSI value belongs in details with its receiver and age. Keep governance and workout scoring unchanged.

## Build contract and identity

**The sole source of instance-specific hardware requirements is the private Linux build YAML at `$WORK/devices/<id>.yml`.** It selects the profiles and declares the expected inventory, role counts, minimum usable counts, model or serial selectors, physical ports, room labels, diagram references, optional devices, thresholds and permitted recovery operations for that machine. Changes require rebuilding that target. A different installation can use the same modules with a different topology and receiver count.

| Owner | Responsibility |
| --- | --- |
| Shared module.yml | Supported product IDs, role types, probes, actions and safe limits. The current union of module USB IDs describes compatibility only. |
| Device build YAML | All choices and bindings specific to one machine. The example below uses fictional labels and port chains. |
| Linux build | Validate the target against selected providers and compile a versioned hardware section into that target's selection.json. Keep private selectors local to the machine. |
| Station runtime | Compare observations to the compiled expectations. Persist last-seen evidence, attempts and cooldowns. Never infer or rewrite intended inventory from those observations. |
| Backend and Fitness | Further restrict access and project the sanitized result. Neither keeps a second inventory or grants an action absent from the build. |

Proposed extension to [the Linux build input](../../../__platforms/linux/README.md), compiled through [package.mjs](../../../__platforms/linux/package.mjs)

```yaml
schema: 1
id: gym
platform: linux
profiles: [screen-host/kiosk, screen-host/display-x11, hid-input/keypad, fitness/sensor-bridge]
hardware:
  version: 1
  hubs:
    - {id: left, chain: "2.1", label: "TV stand"}
    - {id: right, chain: "2.2", label: "Bike wall"}
  roles:
    - id: ant
      provider: fitness/sensor-bridge
      kind: ant-receiver
      required: 2
      minimumUsable: 1
      recovery: {actions: [rescan, attach], cooldownSeconds: 300}
      slots:
        - {id: ant-a, usbId: "0fcf:1008", hub: left, port: 2, label: "Blue label"}
        - {id: ant-b, usbId: "0fcf:1009", hub: right, port: 3, label: "Yellow label"}
    - {id: camera, kind: video-input, required: 1, minimumUsable: 1}
    - {id: microphone, kind: audio-input, required: 1, minimumUsable: 1}
    - {id: display, kind: display-output, required: 1, minimumUsable: 1}
    - {id: tv-control, kind: serial, required: 1, minimumUsable: 1}
```

Reject duplicate slot IDs, conflicting physical assignments, unresolved hubs, unsupported operations, missing or ambiguous providers, impossible counts and invalid selectors. Omitted actions allow observation only. A missing expectation list on an older release means inventory only. Never reduce the expected count on a degraded boot. In the garage build, one of two independently scanning receivers is sufficient to continue a workout but always indicates degradation.

Keep credentials and pairing keys out of the YAML, artifacts and API. This proposal extends the current Linux packaging rule for hardware selectors only. Machine-specific selectors belong in the private target build and its restricted output. Do not duplicate them in /etc/dayside, a database, the app or a shared module. Existing operating-system settings and secret provisioning remain independent. Commissioning can suggest a YAML change for review. It cannot silently adopt a missing or substituted device.

ANT+ receivers are interchangeable. Any supported stick in any port fills an expected receiver row, one stick per row. Its serial, model and declared port only decide which row it fills first, and a spare never takes the label of the stick it replaces. A moved receiver is not a fault, and its row shows where it is now. When identical sticks cannot be told apart, the row says “ANT+ receiver”. If a receiver is missing and a port reports a USB error, mark that port, and leave the receiver's row at “not plugged in”: nothing says which stick is in the port. (Changed 2026-12-29: receivers were tied to one port, so moving a stick made the station ignore it.)

Bind everything else by serial, or by product when no other row expects the same one, in any port. Use the validated controller and hub port chain only to tell identical devices apart, or for a row that names nothing but a port. A USB bus address, tty number or camera index is transient. Repeated serials and ambiguous matches must be visible. A moved device is shown where it is now. Never assign one receiver to two slots. Group composite devices by physical parent, allowing a webcam and its microphone to supply distinct functions. An unexpected occupant disarms repair at that location. Preserve the missing expected row and show the new device separately.

## Linux evidence

A packaged collector observes changes through udev and reconciles every 10 seconds. It reads bounded, typed findings from the services that own devices. Publish snapshots atomically under /run/dayside-health using a dedicated hardware subdirectory separate from existing summary files. The Electron process reads sanitized output as the device account. Keep privileged probes and repair inside narrowly scoped native services. No new LAN listener.

| Surface | Evidence required | What distinguishes a fault |
| --- | --- | --- |
| All USB ports, hubs and devices | Controller, parent chain, USB 2/3 peer mapping, model, driver, attach state and last enumeration error | Physically disconnected, connected but unidentifiable, occupied by another device, or controller unavailable |
| ANT+ | Expected slot, current node, bridge's matching live descriptor, scanner startup result and last packet per receiver | Deleted handle, unopened device, scan failure or lost redundancy even with a healthy socket |
| Heart rate and cadence | Per-receiver packet counts before deduplication, gap lengths, last usable sample, frozen counter and rejected-value counts | Separate packet loss, repeated stale data, missing reading and display timeout |
| Webcam and capture devices | V4L2 capabilities, selected source, permission, current owner and last frame time when active | A device file alone cannot prove frames are arriving |
| Microphones and speakers | ALSA and PipeWire device, active route, mute, availability and stream progress | Distinguish mute, wrong input, idle, busy and stalled |
| Displays and TV | DRM connector, active X11 or Sway output, actual and expected mode, refresh, link and independent TV power evidence | A running kiosk does not prove the panel is displaying it |
| Serial adapters | Stable USB binding, port ownership, configured TV mapping and last successful protocol response | Separate enumeration, open handle and confirmed communication |
| Input and other hardware | Keypads, remotes, gamepads, Bluetooth adapters, fingerprint reader, storage, network and unclassified peripherals | Report service binding, missing runtime dependencies, crash loops and unsupported tests. Never expose fingerprints, keystrokes, file contents or network secrets |

Include all detected peripherals in the topology even when no corresponding module is installed. Label unsupported evidence “Unknown”. A probe must not open an exclusive serial stream, capture audio or video, initiate pairing or claim a live sensor. Read existing owner evidence. Sample rate and signal information must respect recording isolation. For ANT+ log measured RSSI per receiver and anonymous source only when the driver supplies a fresh valid value. Show dBm only for a verified unit. Use “Signal strength unavailable” otherwise. Never substitute BLE measurements, infer dBm from missing packets or diagnose the wearer's health. Retain aggregate one-minute buckets for 24 hours with a 20-minute view aligned to recovery events. No raw biometrics or recordings in the hardware history.

## State and freshness

Each slot also carries `condition`, the one field a screen turns into words: `missing` (not plugged in), `unidentified` (its port has something it cannot identify, said only of a row that names nothing but a port), `fault` (plugged in but not working), `ok` (working, or nothing to report) and `unknown` (cannot be checked now). An unused camera, TV control, Bluetooth adapter or fingerprint reader is `ok`. Take the words from `condition`, not from a role's `state`, which stays `unknown` for those.

Every connected device and hub has a `key` that is the same in any port. A serial leaves the machine only as a short hash. Hubs carry `ports`, the number of sockets, and each socket is a `port` row. A socket that has something it cannot identify now carries `condition: unidentified`, and no other socket has a condition. An error from before the missing device last worked does not count. A slot's `portId` is the topology id where its device is now, and `lastPortId` is where it last worked. Match on these, because labels can be renamed. A USB 3 hub is listed twice, and its fast half names the other in `sameHubAs`.

A slot carries independent presence, binding, functional evidence and freshness. Count a radio as usable only after a matching live handle and successful scanner start. An idle transmitter is normal. Keep missing, unknown, faulted and idle distinct. Compute each role against its own minimum. A failed role never blocks unrelated functions.

| Evidence | Summary | Allowed response |
| --- | --- | --- |
| 2 of 2 scanning, no straps broadcasting | Ready · idle | Observe |
| 1 of 2 scanning | Degraded · reduced coverage | Preserve the healthy radio and investigate the other slot |
| 0 of 2 scanning with current evidence | Unavailable | Attempt bounded recovery and show reason |
| Report absent, unsupported or stale | Unknown · last checked time | Recheck only, never report green |
| Recovery running | Show prior state with progress | Deduplicate requests and verify before declaring success |

Mark a local probe stale after 30 seconds without an observation. Mark remote delivery stale after 60 seconds without a report. Use server receipt time plus sample age to handle clock skew. Sequence by boot ID and increasing revision. Reject late results from earlier boots. Persist the last good timestamp and bounded incident history across collector restarts. Keep the last snapshot visible with its age during transport loss. A lost device authorization instead closes the view and displays only the standard spinning sun.

## APIs and delivery

Extend [the outbound station reporter](../../../__platforms/linux/terminal/reporter.mjs) and [machine reader](../../../__platforms/linux/terminal/machine.mjs). The primary screen reports machine hardware once for the host through existing `POST /api/v1/device/station/report`. Negotiate an optional `hardware.v1` capability and validate the new report field on both ends. Preserve older reporters and readers. Associate additional screens only through backend-owned host membership. Use the paired station identity, never a query-selected device ID.

Proposed same-origin API operations, subject to the repository's [API contract process](../../../__docs/runbooks/api-contract-playbook.md)

| Operation | Contract |
| --- | --- |
| GET /api/v1/device/station/hardware | Redacted snapshot of the caller's host. Include revision, age, counts, slots, topology, reasons and permitted actions. Support ETag and private no-store responses. |
| GET /api/v1/device/station/hardware/history?slot=ant-b&minutes=20 | Bounded history for a local slot, 1–1440 minutes. Return gaps in evidence explicitly. |
| POST /api/v1/device/station/hardware/check | Coalesce a read-only rescan. Accept an optional declared slot and current revision. Return 202 with an operation ID. |
| POST /api/v1/device/station/hardware/recover | Request the local policy's predefined recovery for an eligible slot. Disabled by default. Accept only slot, expected revision and idempotency key. |
| GET /api/v1/device/station/hardware/operations/{id} | Caller-bound progress, refusal reason, verification result and new revision. Expire after ten minutes. |

Example excerpt from the proposed snapshot

```json
{
  "schema": "hardware.v1", "revision": "boot7.184", "ageMs": 4100,
  "roles": [{"id":"ant","expected":2,"usable":1,"state":"degraded"}],
  "slots": [
    {"id":"ant-a","presence":"present","binding":"open","function":"scanning","actions":["check"]},
    {"id":"ant-b","presence":"unidentified","binding":"closed","function":"unknown",
     "reason":"usb_descriptor_timeout","location":"Bike wall · port 3","actions":["check"]}
  ]
}
```

Render cached data immediately. Reuse the station command queue to wake a pending long poll for a check and send the new observation with its result. Coalesce simultaneous views across the host. Subscribe to authorized snapshot changes while open and unsubscribe on close. Return an explicit pending state after 5 seconds. Time out interactive requests after 30 seconds without claiming a hardware failure. Never replay a timed-out repair automatically. Reject invalid input, unauthorized callers, stale revisions, unknown slots, unavailable services and excess requests with 400, 401/403, 409, 404, 503 and 429 respectively. Never redirect to sign-in.

## Control and recovery boundaries

- Public access is read-only plus **Check again**. A request requires both the target build’s declared operation and an independent backend grant for that role. No public trust, account, enrollment, pairing, credential, unrestricted power or shell controls. An untrusted browser gets no inventory. Validate scope at both enqueue and execution.
- The station chooses the operation. Never accept command strings, file paths, USB addresses, service names or arbitrary destinations from the browser. Use short-lived IDs, one in-flight action per host, audited decisions and a ten-second minimum between rescans. Recheck identity, topology, active use and permissions immediately before acting.
- Share one recovery coordinator with automatic healing. For an enumerated receiver without a live handle, prefer attaching just that receiver. If only a bridge restart is available, defer it during a workout with a working peer. Preserve intentional stops, private recording and unrelated services. Suppress repeated attempts for at least five minutes. Only permit a targeted power retry when the hub advertises individual switching and the physical socket, parent and companion port have been verified. Persist the intended restoration before disabling a port. After interruption, re-enable only the same verified port on the same hub instance. Never cycle a shared hub, mounted storage, the active display or an ambiguous socket through Fitness. On a shared-power hub show “Automatic port reset unavailable” with the recovery reason.
- Distinguish requested, running, deferred, verified, failed and unknown outcomes. For a returning radio verify recognition, live ownership and scanner readiness. Where a transmitter is active, show whether packets reached each receiver. On exhausted recovery show the affected physical label, last error and remote support reference. Keep one-radio service degraded until both are verified.

## Delivery and acceptance

1. Compile expectations and fixture-test identity reconciliation, composite devices, duplicate serials and stable physical labels. Install the collector in the Linux package. Check mixed versions, absent modules and rollback to the prior release.
2. Register the report extension, scoped APIs and command handlers. Add the read-only Widget and Applet using [FitnessApp](../../../__app_modules/wellness/fitness/browser/FitnessApp.jsx), [FitnessPanels](../../../__app_modules/wellness/fitness/browser/FitnessScreenProvider.jsx) and [player sidebar](../../../__app_modules/wellness/fitness/browser/player/FitnessSidebar.jsx). Verify keypad navigation and a 1080p TV at viewing distance.
3. Add policy-controlled requests only after testing denial, replay, cooldown, active use, device substitution and concurrent recovery. Roll out to a test host before a live gym.

Release tests must demonstrate all of the following.

- Boot with one of two expected receivers absent. The first report says 1 of 2 even without prior history. Identify the missing socket from the compiled build YAML. Build a second fixture with one expected receiver and verify the same observation yields Ready without a code change.
- Replay two deleted USB handles, one new address and one descriptor timeout. Show the active socket independently of transport health. Recover the new address once. Keep the other fault visible. A successful command alone never clears it.
- Reconnect the missing stick under a different device number. Restore 2 of 2 only when both scanners are ready. Swap in an unrelated device and verify no reset is sent.
- Hold a steady BPM with an advancing beat count, then simulate frozen counts, radio silence and unavailable RSSI. The UI distinguishes all four. No hardware reset follows from a quiet strap.
- Lose a camera stream, mute a microphone, remove a serial adapter, change a display mode and fail the keypad dependency. Each row identifies the affected layer without interrupting other functions.
- Disconnect the station, replay stale reports, revoke access and try a cross-host request. Preserve age where authorized and never display a login or grant remote access.
- Open and dismiss the Hardware drawer during active playback. Restore input focus and verify unchanged player position, session identity, timers and sensor collection.
