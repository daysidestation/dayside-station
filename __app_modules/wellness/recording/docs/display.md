# Recording a take

The recording module reserves chosen fitness sensors, one controller and one screen for a filmed take. Readings from the selected sensors go to that take only. Every other sensor keeps feeding home. Until an operator reserves a take and acquires its sources, home fitness runs as it always has.

The runtime accepts simulated equipment only (`mode: 'synthetic'`). A station has no recording routes until its config asks for them. Real hardware also needs the [rehearsal checks](../../../../__docs/runbooks/recording-mode-rehearsal.md).

## Turning it on

Add a `recording` block to `system/config/system.yml`, or to `system-local.{ENV}.yml` so that only one machine uses it. Restart the station afterwards.

```yaml
recording:
  mode: synthetic
  root: /srv/recording-control   # private directory, prepared as described below
  participantId: popeye          # the one household member being filmed
  instanceId: studio
  screenId: studio-screen
  displayPort: 3190
  displayHost: 127.0.0.1         # optional; this is the default
  displayAddress: http://screen.example:3190/   # optional; what to open on the screen
```

`root` must be outside the application folder. In the Docker image that folder is `/usr/src/app`, which includes the mounted data and media, so give `root` its own volume. Keep it off synced storage. `displayPort` must be free and different from the station's own ports. The display listens on this machine only until `displayHost` names another address. A screen on the network needs `0.0.0.0` or the machine's address, and a container also needs the port published. Set `displayAddress` when the screen reaches the display by another name or port than the station itself, for example through a proxy. It is only shown to the operator. Browsers open names ending in `.dev` over HTTPS only, so such a station needs one.

Without the block the station creates nothing, touches no file and answers these addresses as it does any unknown one. A block that cannot be used logs `recording.config.invalid` with the reason. A failure to start, such as a port already in use, logs `recording.start.failed`. The rest of the station runs normally in both cases. A working start logs `recording.started` once the station itself is listening. Stopping the station closes the display, the sample socket and the directory's ownership.

| Address | Who may use it |
|---|---|
| `GET /api/v1/admin/recording/overview` | Signed-in administrator, permission `admin.recording.read` |
| `GET /api/v1/admin/recording/status` | Signed-in administrator, permission `admin.recording.read` |
| `POST /api/v1/admin/recording/` + `presentation`, `takes`, `acquire`, `display/bind`, `start`, `renew`, `end`, `handback`, `generation` | Signed-in administrator, permission `admin.recording.write` |
| `POST /api/v1/recording/control` | The assigned controller, with its token for the current take |
| `http://<station>:<displayPort>/` | The assigned screen, with its one-use access code of eight characters |

The two permissions apply where [scoped access](../../../../__docs/reference/iam/permission-matrix.md) is enabled, and no role holds them by default. Every station also checks the stored account on each request. The administrator role the house network can hold without a sign-in is not enough. The routes are declared in [`api.contract.yml`](../api.contract.yml).

The display has its own listener because a different port is a different browser origin. No page or script of the station can read it, and nothing else is served there. The contract tooling captures the station's main server only, so the display's requests are described here and tested in `server/composition-station.test.mjs` instead of being declared in the contract.

## Preparing the directory

Use one absolute directory owned by the service account with mode `0700`. The `instanceId` it is prepared with must match the config. Run this once from the application folder, as the service account:

```sh
node --input-type=module - /srv/recording-control studio <<'EOF'
import { provisionRecordingRuntime } from './__app_modules/wellness/recording/server/composition-runtime.mjs';
const [root, instanceId] = process.argv.slice(2);
provisionRecordingRuntime({ mode: 'synthetic', root }, { instanceId });
EOF
```

Publish the equipment, programs and topology the same way with `publishRecordingRuntimeInputs`. The screen in the equipment file must name the current generation, which `POST /generation` returns. Restarting the station is not needed after publishing.

`server/composition-runtime.mjs` provides:

| Function | Purpose |
|---|---|
| `provisionRecordingRuntime(recording, { instanceId })` | Prepare the directory once. It never resets an existing one. |
| `publishRecordingRuntimeInputs(recording, files)` | Publish the equipment, program and receiver topology files. |
| `createRecordingRuntime({ recording, saveWorkout })` | The operations below. Without `saveWorkout` no reading outlives the live display. |
| `listenRecordingRuntime({ recording, runtime, instanceId })` | Take ownership, interrupt unfinished takes, accept samples and expire leases. |

`recording` is `{ mode: 'synthetic', root }`. `createRecordingRuntime` also needs `participantId`: the one household member being filmed. A take for anyone else is refused. The input files are JSON with `version: 1`:

- **Equipment** lists `rooms`. Each has `id`, `healthy`, `controller` (`id`, `paired`, optional `bootId`), `screen` (`id`, `confirmed`, `instanceId`, `generation`), `sources` (`id`, `kind` of `heart-rate` or `cadence`, `receiverIds`), `receiverIds` and `activeHomeWorkoutIds`. Confirm the screen again after each new generation.
- **Programs** lists `programs` with `id`, `title`, `durationSeconds` and `approved`.
- **Topology** maps each collector's receivers to aliases and each source to its physical sensors.

A collector joins with `FITNESS_RECORDING_ROOT` and `FITNESS_RECORDING_COLLECTOR` in its environment. Without them the fitness controller loads none of this.

`server/composition-station.mjs` builds all of this from the config block. A caller the station admits but recording refuses gets the same 404 on every operator route. Use a disposable browser profile for the screen: browsers share cookies between ports of one host, and a clean profile has none to send.

## Running a take from Admin

In the demo household, **Admin → Director** has a Recording section wherever recording is set up. It leads through the steps below in order: choose, take the equipment, open the filming screen, film, end, hand back. Where recording is not set up, or the access rules refuse the account `admin.recording.read`, the section is not there. The buttons need `admin.recording.control` as well.

- The page reads `GET /overview`: the person, rooms, programs and screen address, what stands in the way, and the take in progress. It names no code, token, sensor number or registration.
- The station holds the take, so a reload or a second tab shows the same step. The access code and the controller token stay in the memory of the page that asked for them. Before the start, any page can ask for new ones, which ends the old ones. After the start the station gives no new ones: a page without the token can end the take but cannot play or pause.
- Any open Director page renews the take every 30 seconds. With none open for two minutes, the take is interrupted.
- The page never starts a new generation. Each take has its own name, so the screen stays confirmed for the next one.

## Running a take

Operator paths below are relative to `/api/v1/admin/recording`, and `POST /control` is `/api/v1/recording/control`.

1. Start the selected receivers. Send operator `POST /presentation` with `generation`, `takeId` and `programId`, check the program, then `POST /takes` with the selection and `presentationConfirmation: { affirmed: true, reportDigest }`. An edited program or another take needs a new review. Then send `POST /acquire` with `generation` and `takeId`. Each selected receiver must be ready and able to return its source before the runtime reserves the take or fences ordinary delivery. An unavailable return path produces `recording_handback_input_unavailable` and identifies the affected receivers. Wait for the grant to report `armed`.
2. Send operator `POST /display/bind` with exactly `generation`, `takeId`, `screenId` and `controllerId` from the grant. This returns a one-use `displayToken` and a separate `controllerToken`. Binding again while armed revokes both previous capabilities.
3. Enter the display token on the selected screen. The page stays neutral while armed. Then send operator `POST /start` with exactly `generation` and `takeId`. A successful start requires a live attachment from the selected screen and the current reviewed program.
4. Send simulated controller input to `POST /control` using the controller token as a bearer. The JSON fields are `instanceId`, `generation`, `takeId`, `screenId`, `controllerId`, `sequence` and `action`. Increment the positive integer sequence on each action. The permitted actions are `play`, `pause` and `restart`. Restart resets elapsed time and preserves play or pause. The controller starts with a fresh sequence after an armed rebind.

The display checks the current source-to-receiver mapping and the original receiver registrations before starting, reading or applying playback control. A missing assignment, disconnected receiver or replacement registration revokes the display and controller capabilities.

The browser holds its display session in memory. It clears workout details and readings when the private connection or grant becomes invalid. Closing the page revokes the binding when possible, and its heartbeat expires after four seconds without a successful read. The grant keeps its source and equipment fences until explicit handback. The display router serves only the player and its session requests.

## Live readings

For an acquired synthetic take, the configured collector intercepts selected ANT+ and BLE samples before home fitness broadcast and telemetry. The collector uses the private `samples.sock` Unix socket in the existing recording control root. Only the same operating-system user can reach that socket. Unrelated sources still use the ordinary fitness broadcast.

The collector uses the BLE helper's capture time and waits for the selected ANT+ beat or revolution count to advance. The private receiver compares progression for each take source across collectors, including counter wrap, before updating the display. A BLE disconnect invalidates that connection's receiver registration. Reconnecting makes a new registration and cannot resume the existing take.

The sample receiver checks the current acquisition, receiver registrations, workspace, generation, lease and confirmed display attachment before admitting a reading. Duplicate, out-of-order and stale samples are discarded. The live display reads the most recent heart-rate and cadence values from memory. Each value expires after four seconds. A lost display clears its current readings and the grant keeps its home receiver fence until deliberate handback.

## Interrupted takes

Lease expiry, a failed acquisition, a lost display or assigned receiver, and changes to the selected equipment can interrupt the take. A synthetic controller inventory can supply a distinct `controller.bootId` on each boot. When supplied, the grant pins it and a changed or withdrawn identifier invalidates the prior controller capability. Report pairing loss, ambiguous equipment and source removal in the trusted inventory. A silent ANT transmitter can leave the receiver registration open. Its reading expires independently while the take relies on the reported assignment, registration and lease signals.

On restart, the runtime marks its unfinished grants interrupted before reopening the sample socket, including grants whose leases still have time left. A missed display heartbeat or lost connection clears the screen on its next denied read or within its four-second local watchdog. The interrupted grant keeps its generation, selection and receiver fence while rejecting queued recording samples, display and controller capabilities, and renewals. The workspace take stays claimed, so a new generation and a new take are refused until explicit operator handback. The grant ledger contains only control metadata. Display readings live in memory for the current take and are cleared when the display closes.

The packaged collector includes Python 3 for its per-collector startup lock. A recording-enabled collector launched from a bare checkout needs `python3` on its executable path. A configured collector can reopen its endpoint after an abrupt exit. Startup confirms that the same owned socket still has no listener before reclaiming its entry. The replacement collector registers anew. Unrelated inputs can resume and the previous take's selected inputs stay fenced until handback.

An operator can renew an armed grant while the display is still waiting to attach. Once attached, renewal also requires a current display heartbeat. The take interrupts if renewal reaches the heartbeat deadline before the watchdog runs.

## Ending a take and returning inputs

Send operator `POST /end` with `generation`, `takeId`, `grantId` and `reason`. The screen returns to neutral. The selected inputs stay isolated and the workspace refuses a new generation or take. An interrupted take already has this protection. `GET /status` returns the current take and its receivers.

Send operator `POST /handback` with `generation`, `grantId`, the complete `receivers` list and `operatorConfirmed: true`. It answers `restored: true` only after every selected receiver confirms its current registration is quiet and cancels pending private sample writes. `quietReceivers` names the receivers that confirmed. When one is missing, restore its connection and send the same handback again. `verificationRequired: true` means home delivery may already have resumed and storage has yet to confirm it. Send the same handback again: it confirms the release and clears the remaining workspace claim using the same receipt. Repeating a finished handback returns the same receipt.

A successful return starts a fresh home input session for the selected physical sources. The collector rejects BLE measurements captured at or before that boundary. A returned ANT source requires a separate, cancellable subscription scoped to the source. The receiver admits only observations from the new subscription. The stock shared ANT scanner exposes no such subscription. The runtime rejects a new take that selects it before reserving the workspace or fencing the source. If an active take loses the required subscription capability, handback names the receiver in `acquisitionUnavailableReceivers` and stays pending. Unrelated scanner inputs continue through their ordinary routes. Subsequent fitness sessions use the ordinary home path and receive only fresh inputs.

`POST /generation` starts the next generation once nothing holds the workspace.

### Opt-in exact ANT receiver

The stock wildcard scanner continues to serve ordinary input. For renewable recording inputs, start the recording-enabled fitness controller with `FITNESS_RECORDING_ANT_MODE=exact` and its usual private recording root and collector. Add a same-UID owner-only file named `exact-ant-<collector>.json` in that root. This inventory uses `version` 1 and a `sticks` array. Each entry contains a numeric `deviceIndex` and a `sources` array of numeric `deviceId` and exact `profile` pairs. The supported profiles are `HR` and `CAD`. List each physical source once and include other sensors that should stay in service on the same receiver.

The trusted receiver topology uses a separate `ant:device:<deviceId>` receiver key per inventory source. Match that alias and source kind in the recording equipment selection. The exact inventory must account for every ANT receiver key on the collector. Each stick needs one reported hardware channel per listed source plus a spare. A missing or ambiguous assignment, a profile mismatch, or insufficient capacity makes the affected selection unavailable before reservation.

The opt-in path uses the checked channel interface from `incyclist-ant-plus@0.3.5`. It reserves a different slot for a source return, waits for closure and unassignment of the previous slot, and admits observations only after the new exact channel acknowledges opening. A slot with an unconfirmed close or unassignment stays reserved. The return can be retried after confirmation arrives. No other subscription needs to close for that return. Hardware capacity, timing and acknowledgements require the separately authorized physical rehearsal.

## The workout a take leaves behind

In the demo household, a take that ends normally becomes one finished Fitness workout for `participantId`. It has the program's title and the take's heart rate, cadence, zones, rings and length. The session list, the week, the recap and the ring earnings then read it like any other ride.

**Only the demo.** The station checks for the file `demo-seed.marker` in its data folder, with the exact text the [demo template](../../../../__docs/configuration/demo/README.md) puts there. The demo's own generator refuses to run without the same file. There is no setting to turn this on. Without the marker a take is filmed as described above, no reading is kept, and nothing is saved. The marker is read when the station starts and again just before saving. The person must also be a member of the household.

**During the take** the station keeps at most one heart rate and one cadence value for each second, in memory, for up to four hours. A longer take gives a four-hour workout. These readings are dropped when the take ends or is interrupted, when another take starts, and when the station stops or loses its directory. They are never written to the take's files or the logs.

**Ending.** `POST /end` saves the workout before it answers, and its answer is the same as before. The workout runs from `start` to `end`: pausing or restarting playback does not change it. Sending `end` again, or handing back, saves nothing more. An interrupted take saves nothing, and ending it afterwards does not change that. The same is true if the lease or the screen's heartbeat has run out by the time `end` arrives.

**Too short to count.** Fitness does not keep a ride under a minute long, or one with less than a minute of heart rate. Neither does this.

**What is saved** goes through the same save as the Fitness app. It names the person and the program, and holds no sensor, take, grant or receiver identifier. Cadence is stored under the person because a bike's own series is named after its sensor.

| Log event | Meaning |
|---|---|
| `recording.workout.saved` | The workout is in Fitness. |
| `recording.workout.skipped` | Nothing was saved. `reason` is `too-short`, `too-little-heart-rate`, `unknown-person`, `no-zones`, `forbidden` (the household's `session_write_whitelist` does not list `Dayside recording`) or `not-demo`. |
| `recording.workout.failed` | Fitness could not save it. The take has still ended and the readings are gone, so film it again. |
