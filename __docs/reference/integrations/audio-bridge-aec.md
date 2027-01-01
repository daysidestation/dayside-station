# Audio Bridge AEC (Acoustic Echo Cancellation)

Software echo cancellation for the native audio bridge on Shield TV. During video calls, the TV speakers play the remote caller's voice, the USB microphone picks it up, and the bridge streams it back — creating audible echo for the remote caller. AEC removes this echo through three complementary strategies.

**Depends on:** [Native Audio Bridge](./audio-bridge.md), WebRTC calling

---

## How It Fits

```
Remote caller audio ──► WebRTC ──► peer.remoteStream
                                       │
                        ┌───────────────┤
                        │               ▼
                        │         <video> element
                        │         (TV speakers, ducked to 5%)
                        ▼
               ref-tap (AudioWorklet)
               (taps remote audio)
                        │
                        ▼ feedReference()
USB Mic ──► AudioBridge APK ──► WebSocket ──► Main Thread AEC
                                                     │
                                              ┌──────┴──────┐
                                              │  Speex AEC   │
                                              │  (WASM)      │
                                              │  + preproc   │
                                              │  + AGC       │
                                              │  + gate      │
                                              │              │
                                              │  mic input ──┤
                                              │  ref input ──┤
                                              │  clean out ──┤
                                              └──────┬──────┘
                                                     │
                                              BridgeProcessor (AudioWorklet)
                                                     │
                                                     ▼
                                              GainNode ──► Compressor ──► MediaStreamDestination
                                                                                │
                                                                                ▼
                                                                          WebRTC (to caller)
```

Three complementary strategies work together:

1. **Volume ducking** — the server lowers the TV to 5 when a call goes active and puts the earlier level back when it ends. This removes most echo by reducing speaker output.

2. **Speex AEC + preprocessor** — NLMS adaptive filter on the main thread subtracts echo using the remote audio as reference. The Speex preprocessor applies spectral subtraction for residual echo. It needs time to converge with a 500 ms filter, which can be longer than a short call.

3. **Echo suppression gate** — Energy-tracking gate that attenuates mic output when reference signal is active. Works immediately with no convergence time. The gate tracks reference signal energy with fast attack / slow release and applies -14 dB when the caller is speaking through the TV speakers. This is the primary echo suppression mechanism for short calls.

---

## Configuration

### devices.yml

In `household/hardware/devices.yml`, AEC and video resolution are configured per-device under `input`:

```yaml
devices:
  livingroom-tv:
    type: shield-tv
    input:
      video_resolution:
        width: 1920
        height: 1080
      audio_bridge:
        url: ws://localhost:8765
        gain: 2              # static gain after AEC and AGC
        aec:
          enabled: true
          filter_length: 24000  # 500ms at 48kHz — covers Shield TV audio pipeline delay
          frame_size: 480      # 10ms frames
          ref_delay_ms: 0      # where the echo window starts
          agc: true            # lift far-field voices
          agc_max_gain_db: 18
```

| Field | Default | Description |
|-------|---------|-------------|
| `video_resolution.width` | 1280 | Target video width. Must match a supported camera resolution. |
| `video_resolution.height` | 720 | Target video height. |
| `audio_bridge.gain` | `2` | Static gain on the microphone, after AEC and AGC. A limiter follows it. |
| `audio_bridge.max_buffer_ms` | `150` | Buffered audio beyond this is dropped, back to `target_buffer_ms`. |
| `audio_bridge.target_buffer_ms` | `50` | What stays buffered after a drop; never more than `max_buffer_ms`. |
| `aec.enabled` | `true` | Enable/disable AEC. When `false`, mic audio passes through unprocessed, the AGC is off too (it runs in the AEC path), and only volume ducking is left. |
| `aec.filter_length` | `24000` | Adaptive filter length in samples. 24000 = 500ms at 48kHz. Must cover the full echo path: Chrome audio rendering → Android AudioTrack buffering → DAC → speaker → room → mic → AudioBridge. Shield TV measured at 400-500ms total, and up to about 650 ms in one call: see `ref_delay_ms`. |
| `aec.frame_size` | `480` | Processing frame size in samples. 480 = 10ms at 48kHz. Must match the APK's frame size. |
| `aec.ref_delay_ms` | `0` | Where the echo window starts. The window covers `ref_delay_ms` to `ref_delay_ms + filter_length`. See [The echo window](#the-echo-window). |
| `aec.agc` | `true` | Automatic gain for far-field voices. |
| `aec.agc_max_gain_db` | `18` | The most the AGC may add. |
| `aec.agc_target` | `0.158 / gain` | Voice RMS before `gain`; the default lands voice near -16 dBFS after it. |

**Video resolution notes:** The Angetube camera supports 3840x2160, 1920x1080, 1280x720, and 640x480. However, Chrome WebView's Tegra X1 hardware encoder cannot encode 4K in real-time (fps=0 in production). Use 1920x1080 maximum. Config changes require Docker container restart.

### Volume ducking

The server does this, in `__capabilities/calling/server/application/CallVolumeHold.mjs`. The call page does not touch the volume, so a page that dies mid-call cannot leave the TV at 5.

- When a call goes active the server reads the TV's level, keeps it, and sets the TV to 5.
- It puts that level back when the call ends, or when the TV page has sent no heartbeat for 60 s, and confirms it with a read. It uses 50 only when the first read failed.
- The held level is also saved to disk, so a backend restart during a call restores it at the next start.
- A held level is put back only within 10 minutes of the call last being alive. An older one is dropped and the TV is left as it is.

### Echo suppression gate parameters

Hardcoded in `useNativeAudioBridge.js`:

| Parameter | Value | Description |
|-----------|-------|-------------|
| `GATE_ATTACK` | 0.15 | Fast attack — suppress quickly when ref signal detected |
| `GATE_RELEASE` | 0.02 | Slower release — wait for echo to die before unmuting |
| `GATE_THRESHOLD` | 0.01 | Reference energy (mean square, -20 dBFS) that triggers suppression |
| `GATE_FLOOR` | 0.2 | -14 dB suppression when gate is active |

---

## Files

| File | Purpose |
|------|---------|
| `frontend/src/modules/Input/hooks/useNativeAudioBridge.js` | Hook + inline AudioWorklet. Main-thread AEC via Speex WASM, AGC, echo suppression gate; the worklet is a simple PCM output device. |
| `frontend/src/modules/Input/hooks/useWebcamStream.js` | Camera acquisition with resolution tier cascade, FPS monitoring, and resolution mismatch detection. |
| `__app_modules/household/homeline/browser/VideoCall.jsx` | TV-side call component. AEC reference signal tap, config gating. |
| `__capabilities/calling/server/application/CallVolumeHold.mjs` | Volume ducking and restore. |
| `frontend/src/lib/audio/speex_aec.js` | Speex DSP compiled to WASM via Emscripten (~90KB). Base64-embedded binary (`SINGLE_FILE=1`). |
| `frontend/src/lib/audio/SpeexAEC.js` | Standalone JS wrapper for Speex WASM (available for other contexts). |
| `frontend/src/lib/audio/build-speex-aec.sh` | Emscripten build script. Requires `~/emsdk`. |
| `vendor/speexdsp/` beside the build script | Speex DSP C sources (gitignored). Cloned from upstream for builds. |

---

## How It Works

### Why main-thread AEC (not AudioWorklet)

Chrome WebView 120+ (Android 11, Shield TV) cannot compile WASM inside AudioWorklet scope. The Emscripten-generated `SpeexModule()` call hangs forever — `WebAssembly.instantiate()` never resolves or rejects. The worklet runs and mic audio passes through, but AEC never initializes.

So all Speex DSP runs on the main thread where WASM compilation works normally. The worklet is a simple PCM output device — it receives either raw mic Int16 (passthrough) or clean Float32 (AEC-processed) and plays it into the audio graph.

### Reference signal tap (VideoCall.jsx)

When a call connects and the bridge is active, `VideoCall` creates a separate `AudioContext` with a `ref-tap` AudioWorklet to extract PCM frames from `peer.remoteStream`. These frames are fed to the main-thread AEC via `bridge.feedReference(Float32Array)`.

The tap must not be a `ScriptProcessorNode`. The mic and reference rings are consumed in lockstep, so alignment is by sample count, not time: every reference sample the tap fails to deliver shifts the pair by that much for the rest of the call. A `ScriptProcessorNode` callback runs on the main thread, and Chrome drops it 512 samples at a time under load. A worklet runs on the audio thread and its port messages queue. Gaps on the audio thread are filled with zeros and logged as `aec-ref-gap`.

The tap is muted (gain 0) and connected to `ctx.destination` only because a worklet must be connected to be run. The AudioContext must be explicitly resumed (`ctx.resume()`) — Android WebView starts it suspended.

### Main-thread AEC processing (useNativeAudioBridge)

The hook maintains two ring buffers on the main thread (96,000 samples each ≈ 2 seconds at 48kHz):

| Buffer | Source | Purpose |
|--------|--------|---------|
| `micRing` | WebSocket PCM (Int16 → Float32) | Raw microphone input from the AudioBridge APK |
| `refRing` | `feedReference()` (Float32) | Far-end reference signal (what the remote caller sent) |

When binary mic data arrives from the WebSocket:

1. If AEC is ready AND ref has been received: feed mic to ring buffer → process aligned 480-sample frames through `speex_echo_cancellation()` → run `speex_preprocess_run()` for residual echo suppression → apply the AGC → apply the echo suppression gate → send clean Float32 PCM to worklet via `postMessage({ cleanPcm })`
2. If no AEC or no ref yet: send raw Int16 PCM to worklet via `postMessage({ pcm })` (passthrough)

### The echo window

Speex subtracts an echo only if it arrives between 0 and `filter_length` after its reference sample. The living-room path (Shield → HDMI → TV speakers → room → USB mic → bridge) is long: in one measured call (2026-11-19) almost nothing was removed (ERLE 1-3 dB) and the best-correlated lags were 573-648 ms, past the 500 ms window. `ref_delay_ms` pre-fills the reference ring with silence, which moves the window to `ref_delay_ms` .. `ref_delay_ms + filter_length`.

Set it from `lagMs` readings in `bridge-aec-diag` whose `peakCorr` is above about 0.3, leaving about 100 ms of margin below the lowest. `bridge-aec-status` reports the value in force.

### Echo suppression gate

The gate reduces echo while the filter is still converging, and is the only echo control that works when the window is wrong:

- Tracks reference signal energy per frame with a fast attack and slower release, and holds the mic at the gate floor while it is over the threshold (values above)
- Works frame-by-frame with no convergence time
- Runs after Speex AEC, the preprocessor and the AGC

It is half-duplex: the room sounds faint while the caller is talking. Once ERLE is healthy it can be relaxed.

### Automatic gain (AGC)

Someone across the room reaches the mic at -35 to -45 dBFS. The AGC lifts voice toward the target, by at most `agc_max_gain_db`, rising 6 dB/s and falling 30 dB/s. It adapts only on frames 12 dB above the noise floor and freezes while the far end is audible, so it neither pumps hiss nor learns the echo. Speex's own AGC is not used: on recorded speech at -45 dBFS it added about 1 dB in ten seconds.

### Residual echo suppression (preprocessor)

The Speex adaptive filter alone leaves residual echo — the filter can't perfectly model the echo path, especially during convergence. The Speex preprocessor (`speex_preprocess_run`) applies spectral subtraction using the echo state to suppress residual echo that the adaptive filter misses. The preprocessor is linked to the echo state via `SPEEX_PREPROCESS_SET_ECHO_STATE` and runs on every output frame after echo cancellation.

**Critical API note:** The Speex C API is inconsistent with pointer semantics:
- `speex_echo_ctl(state, SPEEX_ECHO_SET_SAMPLING_RATE, ptr)` — **dereferences** ptr: `*(spx_int32_t*)ptr`
- `speex_preprocess_ctl(pp, SPEEX_PREPROCESS_SET_ECHO_STATE, ptr)` — **uses** ptr directly: `(SpeexEchoState*)ptr`

Pass the echo state pointer directly to `SET_ECHO_STATE`, NOT a pointer-to-pointer. Getting this wrong causes "memory access out of bounds" or "In-place FFT not supported" crashes.

### Worklet (BridgeProcessor)

The worklet is a thin PCM output device with a single ring buffer:

- Accepts `{ pcm }` (Int16, passthrough) or `{ cleanPcm }` (Float32, AEC-processed)
- Writes to ring buffer, reads 128-sample chunks in `process()` for the audio graph
- Caps latency: past `max_buffer_ms` (150) buffered it drops the oldest audio back to `target_buffer_ms` (50) and logs `bridge-latency-trim`. Audio arrives and drains at the same rate, so a backlog left by a main-thread stall never shrinks by itself
- Reports RMS volume and buffer levels via `postMessage`
- No WASM, no AEC logic — just buffering and output

### WASM initialization

On the main thread during `setupAudioPipeline()`, the Speex WASM is loaded via dynamic `import()` from a Blob URL (with `new Function()` fallback). The module compiles WASM normally in the main thread context where `self.location`, `WebAssembly.compile`, and `fetch` all work. The Speex echo state, preprocessor, sample rate, and WASM heap buffers are initialized once and reused for the duration of the bridge connection.

### Camera acquisition (useWebcamStream)

The microphone and the camera are opened separately (`useScreenMedia`), and each joins the call when it is ready. A camera that does not answer costs only the picture; after 12 s the people in the call are told.

Camera resolution is managed by a tier cascade system:

1. Config specifies target resolution (`video_resolution` in devices.yml)
2. `useWebcamStream` finds the matching tier (4K, 1080p, 720p) and starts there
3. Uses `ideal` constraints (not `min`/`exact`) — Chrome WebView rejects strict constraints
4. After acquisition, checks if actual resolution matches requested (within 50%)
5. If mismatch detected (e.g., got 640x480 when asking for 1920x1080), skips to next tier
6. FPS monitor runs every 5s (after 8s initial delay) as a secondary fallback

**Config gating:** The `ready` option prevents camera acquisition before device config loads. Without this, the useEffect fires twice in rapid succession (once with default 720p, once with config resolution), causing the USB camera driver to return 640x480 for both.

### Data type conversion

Web Audio API uses Float32 [-1.0, 1.0]. Speex uses Int16 [-32768, 32767]. Conversion happens in the main-thread AEC processing:

```
Float32 → Int16:  Math.max(-32768, Math.min(32767, sample * 32768))
Int16 → Float32:  sample / 32768
```

---

## Performance

AEC + preprocessor + AGC + gate runs on the main thread (not the AudioWorklet). Speex echo cancellation is fast (~1-3ms per 480-sample frame on Cortex-A57 with 500ms filter), the preprocessor adds ~0.5ms, and the gate is negligible. Well under the 10ms frame interval. The main thread on Shield TV is lightly loaded during video calls (just displaying video), so AEC processing doesn't cause jank.

### Memory

| Component | Size |
|-----------|------|
| Speex AEC state (filter_length=24000) | ~500 KB |
| Speex preprocessor state | ~50 KB |
| WASM module (4MB heap) | ~4 MB |
| Ring buffers (2 x 96000 x 4 bytes, main thread) | ~768 KB |
| Worklet ring buffer (48000 x 4 bytes) | ~192 KB |
| **Total** | **~5.5 MB** |

---

## Troubleshooting

### Quick triage checklist

When debugging call quality issues, check these log events in order:

```bash
# Get recent call logs from Shield TV
ssh {env.prod_host} 'docker logs --tail 3000 {env.docker_container} 2>&1' \
  | grep "SHIELD" \
  | grep -E "stream-|homeline.volume|bridge-aec|bridge-connected|aec-ref|peer-|mounted|unmounted" \
  | python3 -c "
import sys, json
for line in sys.stdin:
    try:
        d = json.loads(line.strip())
        print(f'{d[\"ts\"]} {d[\"event\"]}: {json.dumps(d[\"data\"], default=str)}')
    except: pass
" | tail -40
```

### Triage decision tree

```
1. Is bridge-aec-status: ready?
   NO → WASM failed to load. Check for Speex init errors. Rebuild WASM.
   YES ↓

2. Is aec-ref-tap-started present?
   NO → Reference signal not tapped. Check peer.remoteStream has audio tracks.
   YES ↓

3. Is bridge-aec-active: { mode: 'aec' } present?
   NO → AEC initialized but not processing. Check if ref data is being received.
   YES ↓

4. Is homeline.volume.held present (a backend event)?
   NO → Look for homeline.volume.read_failed or homeline.volume.duck_failed.
   YES ↓

5. Check stream-acquired videoSettings:
   - w/h show 640x480? → Camera gave wrong resolution. See "Camera resolution" below.
   - aspectRatio is 1.333? → Same issue — 4:3 instead of 16:9.
   - w/h show 1920x1080? → Camera is correct.

6. Echo still present with all above OK?
   → Read bridge-aec-diag. erleDb near 0 with lagMs outside the window:
     set ref_delay_ms (see "The echo window"). Negative lagMs: the reference
     has fallen behind; look for aec-ref-gap.
   → Gate parameters may need tuning. Check if gate is suppressing during speech.
   → Try lowering GATE_THRESHOLD or GATE_FLOOR in useNativeAudioBridge.js.
```

### Camera resolution issues

| Symptom | Cause | Fix |
|---------|-------|-----|
| All tiers report 640x480 | Double-open race: config loads after first getUserMedia, causing two rapid acquisitions | Ensure `ready` stays false until the config is loaded (`VideoCall` passes `configLoaded && devicesReady`). Check that config API responds before camera opens. |
| 4K tier acquires but fps=0 | Chrome WebView's Tegra X1 encoder can't handle 4K real-time | Set `video_resolution` to 1920x1080 in devices.yml. Restart Docker container. |
| `stream-tier-failed` with empty error | Chrome WebView rejects constraints silently | Ensure constraints use `ideal` not `min`/`exact`. Check `buildVideoConstraint()`. |
| Resolution mismatch log then bare fallback | All tiers gave wrong resolution, cascade exhausted | Camera may be in bad USB state. Replug the USB camera. Check with `adb shell dumpsys media.camera`. |
| FPS downgrade fires but too late | `getVideoPlaybackQuality()` not available on Chrome WebView | Resolution mismatch check (immediate) should catch this before FPS monitor (delayed). |

### Verifying camera state via ADB

```bash
# Check camera is present and not stuck open
adb shell dumpsys media.camera | head -20

# Check supported resolutions
adb shell dumpsys media.camera | grep -A 40 "availableStreamConfigurations"

# Expected output for Angetube camera:
#   [33 3840 2160 OUTPUT]   ← 4K (don't use — encoder can't handle it)
#   [33 1920 1080 OUTPUT]   ← 1080p (recommended)
#   [33 1280 720  OUTPUT]   ← 720p
#   [33 640  480  OUTPUT]   ← VGA (fallback)
```

### AEC-specific issues

| Symptom | Cause | Fix |
|---------|-------|-----|
| Echo persists during calls | AEC disabled in config | Check `devices.yml` → `aec.enabled: true` |
| Echo persists, AEC reports `ready` | Reference signal not reaching AEC | Check browser console for `aec-ref-tap-started` log. Verify `peer.remoteStream` has audio tracks. |
| `bridge-aec-status` (failed) in logs | WASM module failed to load on main thread | Check browser console for Speex initialization errors. Rebuild with `build-speex-aec.sh`. |
| "memory access out of bounds" crash | Preprocessor pointer bug — SET_ECHO_STATE passed ptr-to-ptr instead of ptr directly | Pass echo state pointer directly: `speexMod._speex_preprocess_ctl(ppState, 24, state)` |
| "In-place FFT not supported" crash | Same root cause as above — preprocessor following garbage pointer | Same fix as above. |
| Echo in first few seconds of call | Normal — adaptive filter convergence + gate ramp-up | Gate should suppress within 1-2 frames. If not, check GATE_THRESHOLD. |
| Volume doesn't duck during calls | The device has no volume control, or it did not answer | Check `homeline.volume.unsupported`, `homeline.volume.read_failed` and `homeline.volume.duck_failed`. |
| Volume stays low after hangup | The restore did not land | Check `homeline.volume.restore_failed`, then set the level by hand. |

### Verifying AEC is active

In browser console, set `window.DAYSIDE_LOG_LEVEL = 'debug'` and look for:

1. `bridge-aec-status` with `status: 'ready'` — WASM loaded on main thread, Speex initialized
2. `bridge-connected` with `aec: 'ready'` — Bridge pipeline ready with AEC
3. `aec-ref-tap-started` — Reference signal tap attached to remote audio
4. `bridge-aec-active` with `mode: 'aec'` — AEC processing mic frames

During an active call, mic data in logs should show `cleanPcm` being sent to the worklet (not raw `pcm`).

---

## Logging

### AEC lifecycle events

| Event | Level | Meaning |
|-------|-------|---------|
| `bridge-aec-status` (ready) | info | WASM loaded on main thread, Speex echo state + preprocessor created |
| `bridge-aec-status` (disabled) | info | AEC disabled via config |
| `bridge-aec-status` (failed) | warn | WASM initialization failed on main thread |
| `bridge-aec-active` | info | The first reference has arrived and AEC is processing frames (`mode: 'aec'`) |
| `bridge-aec-diag` | info | Every 5 s while the far end is audible, at least every 15 s: `erleDb` (dB removed; healthy Speex is 15-25, about 0 = never converged), `lagMs` (positive = the reference leads the echo, cancellable inside the window; negative = it has fallen behind), `peakCorr`, `refEnergy`, `gateGain`, `agcGainDb`, `voiceDbfs` |
| `bridge-latency-trim` | sampled | The worklet dropped old audio to cap latency |
| `aec-ref-tap-started` | info | The `ref-tap` worklet is tapping remote audio |
| `aec-ref-tap-failed` | error | The tap could not start; no reference, so no AEC |
| `aec-ref-gap` | warn | The audio thread skipped; the gap was filled with zeros |
| `aec-ref-tap-stopped` | info | Reference tap torn down (call ended) |

### Volume ducking events

| Event | Level | Meaning |
|-------|-------|---------|
| `homeline.volume.held` | info | The level was read and the TV lowered |
| `homeline.volume.restored` | info | The earlier level is back |
| `homeline.volume.read_failed` | warn | The level could not be read; 50 will be restored |
| `homeline.volume.duck_failed` | warn | The TV could not be lowered |
| `homeline.volume.restore_failed` | warn | The level could not be put back |

These are backend events; the others on this page come from the browser.

### Camera resolution events

| Event | Level | Meaning |
|-------|-------|---------|
| `stream-attempt` | info | Attempting getUserMedia at tier (4K/1080p/720p) |
| `stream-acquired` | info | Stream acquired — check `videoSettings` for actual resolution |
| `stream-tier-failed` | warn | getUserMedia failed for tier — cascading to next |
| `stream-resolution-mismatch` | warn | Actual resolution far below requested — skipping tier |
| `stream-fallback-bare` | warn | All tiers failed — trying bare getUserMedia (no resolution constraint) |
| `stream-fps-downgrade` | warn | FPS below threshold — re-acquiring at lower tier |

### Debug telemetry (every 500 worklet frames)

| Field | Meaning |
|-------|---------|
| `buffered`, `bufferedMs` | Samples in the worklet's output ring buffer, and the same in ms |

---

## Building the WASM Module

The Speex DSP WASM binary is pre-built and checked into `frontend/src/lib/audio/speex_aec.js`. To rebuild after modifying build flags or upgrading Speex:

```bash
# Prerequisites: Emscripten SDK at ~/emsdk
cd frontend/src/lib/audio
bash build-speex-aec.sh
```

The build script:
1. Sources `~/emsdk/emsdk_env.sh` if `emcc` is not on PATH
2. Generates `speexdsp_config_types.h` for the vendor sources
3. Compiles with: `-O2`, `SINGLE_FILE=1`, `MODULARIZE=1`, `ENVIRONMENT='worker'`, `INITIAL_MEMORY=4MB`, `ALLOW_MEMORY_GROWTH=0`
4. Exports: echo cancellation (`speex_echo_*`), preprocessor (`speex_preprocess_*`), and memory (`malloc`, `free`)
5. Outputs `speex_aec.js` (~90KB with embedded WASM)

Key build choices:
- **`SINGLE_FILE=1`**: Embeds WASM as base64 in JS — the hook loads the module from source text, with no external file to fetch
- **`ALLOW_MEMORY_GROWTH=0`**: Prevents pauses while memory grows
- **`INITIAL_MEMORY=4MB`**: Sufficient for echo canceller (500ms filter) + preprocessor state
- **`FLOATING_POINT`** + **`USE_KISS_FFT`**: Speex DSP config flags for float processing with built-in FFT

---

## Known Issues

### Never open the camera twice in quick succession

A rapid open→stop→open sequence confuses the USB camera driver on Shield TV: every acquisition after it returns 640x480 regardless of constraints. That is why `VideoCall` passes `ready: configLoaded && devicesReady` to `useWebcamStream` and opens the camera once, at the configured tier.

### 4K encoding failure on Tegra X1

The Angetube camera supports 3840x2160 at the HAL level (`adb shell dumpsys media.camera` confirms it). Chrome WebView acquires the stream without error, but the hardware encoder produces 0 frames — `stream-fps-downgrade` reports `fps: 0`. This is a Chrome WebView limitation on Tegra X1 (Cortex-A57), not a camera issue.

**Fix:** Configure `video_resolution` to 1920x1080 in devices.yml. Do not use 4K.

### FPS monitor unreliable on Chrome WebView

`HTMLVideoElement.getVideoPlaybackQuality()` is not available for MediaStream-sourced `<video>` elements on Chrome WebView (Shield TV). The FPS monitor falls back to `videoTrack.getSettings().frameRate`, which reports the nominal rate (30) not actual frames rendered. The resolution mismatch check (comparing actual vs requested width) provides a more reliable immediate fallback.
