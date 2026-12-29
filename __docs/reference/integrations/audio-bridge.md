# Native Audio Bridge

A small server on the Shield TV that hands its USB microphone to the call page, because the page's WebView cannot open it.

Two apps can serve it, on the same port and with the same protocol: the AudioBridge APK described here (`net.kckern.audiobridge`), and the `mic-bridge` capability of the DaysideStation Android app ([mic-bridge](../android/README.md#mic-bridge)), which also checks who connects and binds to loopback only. Only one of them may listen at a time. The browser side below is the same for both.

Echo cancellation, volume during a call and camera resolution are in [Audio Bridge AEC](./audio-bridge-aec.md).

---

## Context

USB audio capture from an Angetube Live Camera connected to the NVIDIA Shield TV produces zero audio through WebView. The root cause is an Android audio routing policy issue: WebView requests `AUDIO_SOURCE_CAMCORDER` for combined camera+mic capture, and the Shield's `audio_policy_configuration_nv.xml` routes CAMCORDER to `AUDIO_DEVICE_IN_BUILTIN_MIC` — a device that does not physically exist on the Shield TV. The USB microphone is only reachable via `AUDIO_SOURCE_MIC`, which WebView never selects when the camera is active.

AudioFlinger dumps confirm the USB mic produces signal (~-63 dBFS) when accessed through `AUDIO_SOURCE_MIC`. This is not fixable from JavaScript or WebView configuration. A native Android app is required to bridge the gap.

---

## Architecture Overview

The solution has two parts:

1. **Android side** — A minimal APK (`AudioBridge`) installed on the Shield TV. Runs a foreground service that captures audio via the native `AudioRecord` API with `AUDIO_SOURCE_MIC` and streams raw PCM over a local WebSocket.

2. **Frontend side** — A React hook that connects to the local WebSocket, receives PCM data, and synthesizes a standard `MediaStreamTrack` via the Web Audio API. This track is merged with the video-only `getUserMedia` stream to produce a complete `MediaStream` for WebRTC.

**Which source is used** — When the device's config names a bridge, `VideoCall.jsx` connects to it straight away and does not probe the browser's own microphones, so the WebView never opens an audio source that competes with it. `useAudioProbe` runs only when no bridge is configured, or when the bridge reports `unavailable`.

---

## Android App

### Components

**AudioBridgeService** (foreground service) — The core component. Runs a lightweight WebSocket server using the `Java-WebSocket` library (~100KB). When a client connects, it opens an `AudioRecord` instance with `AUDIO_SOURCE_MIC` at 48kHz / 16-bit / mono and reads in a loop, sending binary PCM frames as WebSocket messages. When the client disconnects, it stops recording and releases the `AudioRecord` instance. A persistent notification ("Audio Bridge running") keeps the service alive.

**BootReceiver** (BroadcastReceiver) — Listens for `BOOT_COMPLETED` and starts the service automatically.

**MainActivity** — Bare minimum activity. Starts the service and finishes immediately. No UI beyond the initial launch.

### WebSocket Protocol

The protocol is intentionally minimal:

1. Client connects to `ws://localhost:8765`
2. Server sends a single JSON text message describing the audio format:
   ```json
   {"sampleRate": 48000, "channels": 1, "format": "pcm_s16le"}
   ```
3. Server sends continuous binary messages of raw PCM data (~960 bytes per message = 10ms at 48kHz / 16-bit / mono)
4. Close the connection to stop capture. No control messages, no heartbeat.

One client at a time. A second client gets an `error` message and close code 1008; a missing microphone permission or a recorder that will not start gives an `error` message and close code 1011.

TCP keepalive handles dead connection detection. The format header on connect is the only protocol overhead beyond raw PCM.

### Permissions

- `RECORD_AUDIO` — microphone access
- `FOREGROUND_SERVICE` — keep the service alive
- `RECEIVE_BOOT_COMPLETED` — auto-start on boot
- `INTERNET` — required for localhost WebSocket
- `SYSTEM_ALERT_WINDOW` — the overlay anchor below
- `BLUETOOTH`, `BLUETOOTH_ADMIN`, `ACCESS_FINE_LOCATION` (Android 11), `BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT` (Android 12+) — the [gamepad control API](#gamepad-recovery-control-api)

### Build Configuration

- Standard Android Studio project, single module
- `minSdk 30` (Shield TV 2019 runs SDK 30)
- External dependencies: `org.java-websocket:Java-WebSocket` and `org.nanohttpd:nanohttpd` (the control API)
- Target: sideload via `adb install`

### Microphone on Android 11: overlay anchor (required)

A foreground service started from the background (boot, or while the kiosk app owns the screen) is denied the mic on Android 11 (`allowWhileInUsePermissionInFgs=false`, `AudioRecord init failed`). The system decides this when the start is *requested*, so `OverlayAnchor` shows a 1x1 transparent overlay window in the caller (`BootReceiver`, `MainActivity`) and the start follows 400 ms later. Verified on the Shield: boot start and launcher start both stream.

One-time grant after installing (survives reboots and `adb install -r`):

```bash
adb shell appops set net.kckern.audiobridge SYSTEM_ALERT_WINDOW allow
adb shell pm grant net.kckern.audiobridge android.permission.RECORD_AUDIO
adb shell pm grant net.kckern.audiobridge android.permission.ACCESS_FINE_LOCATION
```

Build: `JAVA_HOME=/opt/homebrew/opt/openjdk@17 ./gradlew assembleDebug` in `app/`. The APK is debug-signed; reinstalling over the live app needs the original debug keystore, otherwise Android refuses the update.

---

## Device Configuration

The bridge is configured per device in `household/hardware/devices.yml` under the `input` section:

```yaml
devices:
  livingroom-tv:
    type: shield-tv
    input:
      preferred_camera: "angetube|usb|c920"
      preferred_mic: "angetube|usb audio"
      audio_bridge:
        url: ws://localhost:8765
        gain: 2          # static gain on the microphone (default 2)
```

`aec` settings are in [Audio Bridge AEC](./audio-bridge-aec.md#configuration). There is no mode setting: a `mode:` key is ignored, and a configured bridge is always tried first.

Devices without `audio_bridge` in their config are completely unaffected. No WebSocket connection is attempted.

---

## Frontend Integration

### `useNativeAudioBridge(config)`

**Location:** `frontend/src/modules/Input/hooks/useNativeAudioBridge.js`

**Parameters:**
```javascript
useNativeAudioBridge({
  enabled: boolean,  // Whether to activate the bridge
  url: string,       // WebSocket URL from device config
  gain: number,      // static gain, default 2; multiplied by the screen's master volume
  aec: object,       // echo cancellation settings from device config
})
```

**Returns:** `{ stream: MediaStream|null, volume: number, status: string, feedReference: function }`. `feedReference(Float32Array)` takes the far end's audio for echo cancellation.

**Internal flow:**

1. When `enabled` is `true` and `url` is provided, opens a WebSocket to the configured URL
2. Parses the format header from the first text message
3. Creates an `AudioContext` at the reported sample rate
4. Registers an `AudioWorkletNode` that receives PCM chunks via `MessagePort`
5. Connects the worklet through a gain node and a limiter to `createMediaStreamDestination()` and exposes the resulting `.stream`
6. Computes RMS volume in the same worklet and posts it back to the main thread
7. On close or error: sets `status='disconnected'`, cleans up all resources

**Status values:**

| Status | Meaning |
|--------|---------|
| `idle` | Hook is disabled (`enabled=false` or no URL) |
| `connecting` | WebSocket connection in progress |
| `connected` | Receiving PCM data, stream is active |
| `disconnected` | Connection lost, will retry |
| `unavailable` | The server refused: it sent an `error` message, or closed with 1008 or 1011. No retry |

### Integration in VideoCall.jsx

`VideoCall` reads the device's config through `useDeviceConfig` and enables the bridge as soon as it is loaded and names one:

```javascript
const bridge = useNativeAudioBridge({
  enabled: configLoaded && !!audioBridgeConfig,
  url: audioBridgeConfig?.url,
  gain: audioBridgeConfig?.gain,
  aec: audioBridgeConfig?.aec,
});

// Probe the browser's microphones only with no bridge, or one that refused
const suppressProbe = !configLoaded || (hasBridge && bridge.status !== 'unavailable');
const probe = useAudioProbe(suppressProbe ? [] : audioDevices, { preferredDeviceId: selectedAudioDevice });
```

### Stream Merging for WebRTC

The video-only `getUserMedia` stream is merged with the bridge's synthetic audio track to produce a complete `MediaStream` for `useWebRTCPeer`:

```javascript
const mergedStream = useMemo(() => {
  if (!stream) return null;
  if (!bridgeActive || !bridge.stream) return stream;
  const ms = new MediaStream(stream.getVideoTracks());
  bridge.stream.getAudioTracks().forEach(t => ms.addTrack(t));
  return ms;
}, [stream, bridgeActive, bridge.stream]);

const peer = useWebRTCPeer(mergedStream);
```

### Volume Meter

The volume meter uses `bridge.volume` when the bridge is active, falling back to `probe.volume` otherwise. Both expose the same 0-1 RMS range, so the meter component needs no changes beyond selecting the source.

### Fallback Behavior

On devices without `audio_bridge` config (desktop, phone, other TVs), the hook stays `idle` and never opens a WebSocket. Standard `getUserMedia` audio is used unchanged.

---

## Error Handling

### Android

| Scenario | Behavior |
|----------|----------|
| `AudioRecord` fails to initialize | Log error, send error JSON to client, close connection |
| Client disconnects | Stop recording, release `AudioRecord`, wait for next connection |
| Service killed by OS | `START_STICKY` ensures restart; foreground notification prevents kill |

### Frontend

| Scenario | Behavior |
|----------|----------|
| WebSocket fails to connect (app not installed or not running) | `status='disconnected'`, retried as below for as long as the call page is open. The page does not fall back to the browser's own microphone |
| Server refuses (`error` message, close 1008 or 1011) | `status='unavailable'`, no retry; `VideoCall` then probes the browser's own microphones |
| Connection drops mid-stream | `status='disconnected'`, retry with exponential backoff (1s, 2s, 4s, max 10s) |
| PCM stops but connection stays open | No special handling; worklet outputs silence (zeros) |
| Hook disabled, unmounted or given a new URL | Its own socket is closed and that socket's (asynchronous) `close` event is ignored: no retry, and the replacement connection is left alone. A graph still being built when this happens is abandoned, never reported `connected` |

### Logging

- **Android:** `Log.i("AudioBridge", ...)` for lifecycle events and errors
- **Frontend:** `getLogger().child({ component: 'useNativeAudioBridge' })` following the project's structured logging framework

---

## Build & Deployment

### Build Requirements

| Component | Version | Install | Verify |
|-----------|---------|---------|--------|
| Java | OpenJDK 17+ | `brew install openjdk@17` | `/opt/homebrew/opt/openjdk@17/bin/java --version` |
| Android SDK | Platform 33 | Via Android Studio or `sdkmanager` | `ls ~/Library/Android/sdk/platforms/android-33` |
| Gradle | 7.5.1 (via wrapper) | Included in project (`gradlew`) | Automatic on first build |
| AGP | 7.4.2 | Declared in `build.gradle` | Automatic |

**Note:** Java may be installed but not on `PATH`. The Gradle wrapper finds it via `JAVA_HOME`. Homebrew installs to `/opt/homebrew/opt/openjdk@17` but does not symlink it to the system Java path. Android SDK path is configured in `local.properties` (`sdk.dir`).

### Quick Build & Deploy

```bash
# From repo root — build, install, and restart in one shot:
cd __platforms/android/audio-bridge/app \
  && JAVA_HOME=/opt/homebrew/opt/openjdk@17 ./gradlew assembleDebug \
  && adb -s $SHIELD_IP:5555 install -r app/build/outputs/apk/debug/app-debug.apk \
  && adb -s $SHIELD_IP:5555 shell am force-stop net.kckern.audiobridge \
  && adb -s $SHIELD_IP:5555 shell am start -n net.kckern.audiobridge/.MainActivity
```

### Build Step-by-Step

```bash
cd __platforms/android/audio-bridge/app

# Set JAVA_HOME (macOS Homebrew — java not on PATH is fine)
export JAVA_HOME=/opt/homebrew/opt/openjdk@17

# Build debug APK
./gradlew assembleDebug
```

Output: `app/build/outputs/apk/debug/app-debug.apk` (~214KB)

### Deploy to Shield TV

```bash
# Install APK (use -r to replace existing)
adb -s $SHIELD_IP:5555 install -r app/build/outputs/apk/debug/app-debug.apk

# Grant mic permission (required once after first install)
adb -s $SHIELD_IP:5555 shell pm grant net.kckern.audiobridge android.permission.RECORD_AUDIO

# Launch — MainActivity starts the foreground service and finishes
adb -s $SHIELD_IP:5555 shell am start -n net.kckern.audiobridge/.MainActivity

# Verify service is running
adb -s $SHIELD_IP:5555 shell dumpsys activity services net.kckern.audiobridge
```

**Note:** You cannot start the service directly via `am startservice` — Android requires foreground services to be started from a component with foreground privileges. Use `MainActivity` which starts the service and immediately finishes.

### ADB from the server

The container has `adb` too, with keys provisioned from a machine the Shield already trusts: see [ADB](./adb.md).

---

## Expected readings

Measured on the Shield with its USB camera microphone in a room at rest (2026-02-22), through `adb forward tcp:8765 tcp:8765` and a WebSocket client: RMS about -65 dBFS, peaks about -52 dBFS, over 80% of samples non-zero. AudioFlinger showed input device `AUDIO_DEVICE_IN_USB_DEVICE` with source `AUDIO_SOURCE_MIC`. All-zero samples mean the wrong device or a withheld microphone.

A working call logs `device-input-config` (`hasAudioBridge: true`), then `bridge-connecting`, `bridge-ws-open`, `bridge-format`, `bridge-connected`, and `bridge-volume` with a `maxLevel` above 0.

---

## Known Issues

### Android Recording Concurrency (Intermittent Silence)

Android's audio recording concurrency policy (API 29+) allows only one app to actively capture from a given audio source at a time. When multiple apps record from the same source, the system silences lower-priority apps based on:

**Priority order:** Foreground UI app > Foreground service > Background app

**Observed behavior:** When the kiosk's WebView calls `getUserMedia` (which opens `AUDIO_SOURCE_CAMCORDER`), AudioFlinger may re-evaluate active recording sessions. Our foreground service's `AUDIO_SOURCE_MIC` track gets silenced intermittently — `Sil` column shows `s` in AudioFlinger track dumps, and `bridge-volume` reports `maxLevel: 0`.

**Confirmed triggers:**
- WebView `getUserMedia` for camera (CAMCORDER source) — intermittent conflict during session setup
- Any other app holding the microphone. Before the DaysideStation Android app replaced
  it, Fully Kiosk Browser's motion detection and acoustic screen-on did this, and had to
  be switched off on the Shield.

The call page already avoids one cause: while a bridge is configured it does not probe the browser's microphones, and once the bridge is connected it asks `getUserMedia` for video only.

---

## Files

| File | Purpose |
|------|---------|
| `__platforms/android/audio-bridge/app/` | Android Studio project for the AudioBridge APK |
| `__capabilities/mic-bridge/android/` | The same stream inside the DaysideStation Android app |
| `frontend/src/modules/Input/hooks/useNativeAudioBridge.js` | WebSocket client, echo cancellation, PCM to `MediaStream` |
| `__app_modules/household/homeline/browser/VideoCall.jsx` | Reads the device config, enables the bridge, merges the streams, feeds the far-end reference |
| `frontend/src/modules/Input/hooks/useAudioProbe.js` | Tries the browser's own microphones |
| `frontend/src/modules/Input/hooks/useWebRTCPeer.js` | Sends the merged stream |
| `frontend/src/modules/Input/hooks/useMediaDevices.js` | Picks camera and microphone by the config's patterns |

## Gamepad recovery control API

The bridge exposes an independent JSON HTTP control plane on port 8766. Reading
Bluetooth state never starts microphone capture; the PCM WebSocket remains on 8765.
Configure the device's `bluetooth_bridge.url` to the bridge's HTTP origin for the
arcade server adapter. Keep that control port on the trusted device network.

`GET /bluetooth` returns adapter state, observed bonds/HID connections, controller
eligibility, pending pairing, capabilities and the last failure. JSON `POST` actions:
`/bluetooth/scan` (`durationMs`, 1000–30000, default 12000), `/bluetooth/scan/stop`,
`/bluetooth/pair`, `/bluetooth/unpair` (`address`), `/bluetooth/connect`,
`/bluetooth/disconnect` (`address`, `profile: input`), `/bluetooth/pairing`
(`address`, `accept`, optional `pin`). Mutations are asynchronous: HTTP 202 means
accepted, not connected. Poll state to observe completion. Invalid requests return
400, rejected operations 409, and GET mutations 405. Maximum body size is 8192 bytes.

Management is restricted to discovered/bonded devices with a joystick/gamepad
Bluetooth class; remotes and keyboards are read-only. Pairing replies require a
matching explicit request within 60 seconds. PINs are never logged. Android may
restrict confirmation/HID actions: the API reports those failures and never opens
Settings or invokes ADB as a runtime fallback.

**Discovery needs the service's `location` type (Android 11).** `startDiscovery()`
checks the fine-location app-op, whose UID mode is `foreground` for a while-in-use
grant; the bridge is never a foreground *app*, so it only passes when the running
foreground service declares `FOREGROUND_SERVICE_TYPE_LOCATION`
(`microphone|location`, manifest and `startForeground`). A microphone-only build
logs `BluetoothUtils: Permission denial: Need ACCESS_FINE_LOCATION permission to
get scan results` and every scan is refused. `appops set --uid … COARSE_LOCATION
allow` does not stick — the permission policy resets it. Reinstalling needs the
original signing key. Independently of
discovery, the Controllers screen re-pairs a forgotten pad BY ADDRESS (`createBond`
pages a known Classic device without discovery), and a refused scan keeps the
unpaired list, so that forgotten pad stays in it.

Initial installation must grant location permission on Android 11, or nearby-device
permissions on Android 12+, as well as the existing microphone permission. Android
11 discovery also requires Location services enabled. Service teardown stops scans,
cancels pending pairing and closes receivers/profile proxies. A running game or
microphone call must not be interrupted for bridge installation/restart.

Connection state is `null` while HID observation or permission is unavailable; it is
never inferred to be disconnected from a missing observer. Answering a pairing
prompt retains ownership and the 60-second deadline until a terminal bond event.
